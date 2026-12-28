import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@/app/container';
import { AuthError, DomainError, ValidationError } from '@/domain/errors/domain-errors';
import {
  encodeBase32,
  generateTotpCode,
  verifyTotpCode,
} from '@/infrastructure/crypto/totp.service';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import type {
  CloudSyncTransport,
  SupabaseEndpointConfig,
} from '@/infrastructure/sync/supabase-sync.client';
import { generateUuid } from '@/presentation/lib/utils';

class InMemorySupabaseAuthTransport implements CloudSyncTransport {
  public readonly sentOtps = new Map<string, string>();
  public readonly magicTokens = new Map<string, string>();

  public async callRpc<TResult>(): Promise<TResult> {
    return { ok: true } as TResult;
  }

  public async sendEmailOtp(_config: SupabaseEndpointConfig, email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    this.sentOtps.set(clean, '482916');
    this.magicTokens.set(`magic_tok_${clean}`, clean);
  }

  public async verifyEmailOtp(
    _config: SupabaseEndpointConfig,
    email: string,
    token: string,
  ): Promise<{ email: string; accessToken?: string }> {
    const clean = email.trim().toLowerCase();
    const expected = this.sentOtps.get(clean);
    if (!expected || expected !== token.trim()) {
      throw new Error('Kode OTP email tidak valid.');
    }
    this.sentOtps.delete(clean);
    return { email: clean, accessToken: `session_tok_${clean}` };
  }

  public async verifyAccessTokenEmail(
    _config: SupabaseEndpointConfig,
    accessToken: string,
  ): Promise<{ email: string }> {
    const email = this.magicTokens.get(accessToken.trim());
    if (!email) {
      throw new Error('Tautan verifikasi tidak valid atau kedaluwarsa.');
    }
    return { email };
  }
}

describe('Owner Mandatory Email, 2FAS Auth / TOTP (RFC 6238), Supabase Email OTP & Legacy Recovery', () => {
  it('matches official RFC 6238 SHA-1 TOTP test vectors (compatible with 2FAS Auth, Aegis & Google Authenticator)', async () => {
    // Official RFC 6238 ASCII test secret: "12345678901234567890" (20 bytes)
    const secretBytes = new TextEncoder().encode('12345678901234567890');
    const secretBase32 = encodeBase32(secretBytes);
    expect(secretBase32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');

    // RFC 6238 Appendix B 8-digit vectors truncated mod 10^6 for 6-digit TOTP:
    // t = 59s -> 94287082 -> 287082
    expect(await generateTotpCode(secretBase32, 59_000)).toBe('287082');
    // t = 1111111109s -> 07081804 -> 081804
    expect(await generateTotpCode(secretBase32, 1_111_111_109_000)).toBe('081804');
    // t = 1234567890s -> 89005924 -> 005924
    expect(await generateTotpCode(secretBase32, 1_234_567_890_000)).toBe('005924');

    // Accepts ±30s clock drift window, rejects wrong code or far-away window
    expect(await verifyTotpCode(secretBase32, '287082', 59_000 + 25_000, 1)).toBe(true);
    expect(await verifyTotpCode(secretBase32, '287082', 59_000 + 120_000, 1)).toBe(false);
    expect(await verifyTotpCode(secretBase32, '000000', 59_000, 1)).toBe(false);
  });

  it('enforces mandatory Owner email, supports email login, 2FAS Auth QR enrollment, 2FA login challenge, single-use recovery codes, and offline password reset', async () => {
    const storage = new DexieStorageAdapter(`tf_2fa_${generateUuid()}`);
    const transport = new InMemorySupabaseAuthTransport();
    const app = await createAppContainer({ storage, syncTransport: transport });

    // 1. Rejects Owner registration without valid email
    await expect(
      app.auth.registerOwnerAndBusiness({
        fullName: 'Rizal Pemilik',
        username: 'rizal.owner',
        email: '',
        phone: '08123456789',
        password: 'PasswordAwal123!',
        businessName: 'Kedai Kopi Rizal',
        businessCategory: 'kuliner',
        timezone: 'Asia/Makassar',
      }),
    ).rejects.toThrow(ValidationError);

    // 2. Registers Owner with valid email (normalized lowercase)
    const reg = await app.auth.registerOwnerAndBusiness({
      fullName: 'Rizal Pemilik',
      username: 'rizal.owner',
      email: 'Rizal.Owner@UMKM.ID',
      phone: '08123456789',
      password: 'PasswordAwal123!',
      businessName: 'Kedai Kopi Rizal',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });
    expect(reg.user.email).toBe('rizal.owner@umkm.id');
    expect(reg.business.email).toBe('rizal.owner@umkm.id');

    // 3. Supports login directly via Email (case-insensitive)
    await app.auth.logout();
    const emailLogin = await app.auth.login({
      username: 'RIZAL.OWNER@umkm.id',
      password: 'PasswordAwal123!',
    });
    expect(emailLogin.userId).toBe(reg.user.id);

    // 4. Enroll 2FAS Auth (TOTP RFC 6238) with 100% offline QR SVG
    const draft = await app.auth.beginTotpEnrollment(reg.user.id, '2FAS Auth');
    expect(draft.otpAuthUri).toMatch(/^otpauth:\/\/totp\/TaskFlow%20UMKM:rizal\.owner%40umkm\.id\?/);
    expect(draft.qrSvgDataUrl).toMatch(/^data:image\/svg\+xml/);
    expect(draft.recoveryCodes).toHaveLength(8);

    // Rejects wrong 6-digit verification code during enrollment
    await expect(
      app.auth.confirmTotpEnrollment(reg.user.id, {
        secretBase32: draft.secretBase32,
        verificationCode: '000000',
        recoveryCodes: draft.recoveryCodes,
        providerLabel: '2FAS Auth',
      }),
    ).rejects.toThrow(AuthError);

    // Confirm with real live 6-digit code
    const liveCode = await generateTotpCode(draft.secretBase32);
    const secStatus = await app.auth.confirmTotpEnrollment(reg.user.id, {
      secretBase32: draft.secretBase32,
      verificationCode: liveCode,
      recoveryCodes: draft.recoveryCodes,
      providerLabel: '2FAS Auth',
    });
    expect(secStatus.totpEnabled).toBe(true);
    expect(secStatus.totpProviderLabel).toBe('2FAS Auth');
    expect(secStatus.remainingRecoveryCodes).toBe(8);

    // Recovery codes must NEVER be stored in plaintext in DB
    const storedUser = await app.auth.getUserById(reg.user.id);
    expect(storedUser?.totp_recovery_hashes?.length).toBe(8);
    expect(JSON.stringify(storedUser?.totp_recovery_hashes)).not.toContain(draft.recoveryCodes[0]);

    // 5. Login now requires 2FA challenge
    await app.auth.logout();
    let challengeErr: unknown = null;
    try {
      await app.auth.login({ username: 'rizal.owner@umkm.id', password: 'PasswordAwal123!' });
    } catch (err) {
      challengeErr = err;
    }
    expect(challengeErr).toBeInstanceOf(DomainError);
    expect((challengeErr as DomainError).details?.requires2fa).toBe(true);

    // Login succeeds with live 6-digit 2FAS Auth code
    const code2 = await generateTotpCode(draft.secretBase32);
    const session2fa = await app.auth.login({
      username: 'rizal.owner@umkm.id',
      password: 'PasswordAwal123!',
      totpCode: code2,
    });
    expect(session2fa.userId).toBe(reg.user.id);

    // Login also succeeds with 1x Recovery Code, and burns it so replay is rejected!
    await app.auth.logout();
    const firstRecovery = draft.recoveryCodes[0];
    const sessionRec = await app.auth.login({
      username: 'rizal.owner@umkm.id',
      password: 'PasswordAwal123!',
      recoveryCode: firstRecovery,
    });
    expect(sessionRec.userId).toBe(reg.user.id);

    await app.auth.logout();
    await expect(
      app.auth.login({
        username: 'rizal.owner@umkm.id',
        password: 'PasswordAwal123!',
        recoveryCode: firstRecovery,
      }),
    ).rejects.toThrow(AuthError);

    // 6. 100% OFFLINE Password Reset using 2FAS Auth code
    const lookup = await app.auth.lookupAccountForRecovery('rizal.owner@umkm.id');
    expect(lookup.found).toBe(true);
    expect(lookup.totpEnabled).toBe(true);
    expect(lookup.remainingRecoveryCodes).toBe(7);

    const resetCode = await generateTotpCode(draft.secretBase32);
    const resetRes = await app.auth.resetPasswordWithTotp({
      identifier: 'rizal.owner@umkm.id',
      codeOrRecovery: resetCode,
      newPassword: 'PasswordBaru456!',
    });
    expect(resetRes.method).toBe('totp');

    // Old password rejected; new password + 2FA succeeds
    await expect(
      app.auth.login({
        username: 'rizal.owner@umkm.id',
        password: 'PasswordAwal123!',
        totpCode: resetCode,
      }),
    ).rejects.toThrow(AuthError);

    const relogin = await app.auth.login({
      username: 'rizal.owner@umkm.id',
      password: 'PasswordBaru456!',
      totpCode: await generateTotpCode(draft.secretBase32),
    });
    expect(relogin.userId).toBe(reg.user.id);

    await storage.close();
  });

  it('supports Supabase Email OTP & Magic Link verification/recovery AND legacy pre-update account migration (missing email + PIN recovery)', async () => {
    const storage = new DexieStorageAdapter(`tf_email_rec_${generateUuid()}`);
    const transport = new InMemorySupabaseAuthTransport();
    const app = await createAppContainer({ storage, syncTransport: transport });

    // Simulate a LEGACY pre-update Owner account created earlier with empty email + Local PIN
    const reg = await app.auth.registerOwnerAndBusiness({
      fullName: 'Ibu Sari Legacy',
      username: 'sari.legacy',
      email: 'temp@legacy.local',
      phone: '08111222333',
      password: 'OldPassword123!',
      businessName: 'Warung Sari Lama',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });

    // Configure Supabase endpoint (publishable key) as Owner
    await app.cloudSync.saveConfig(app.auth.toAuthContext(reg.session), {
      supabaseUrl: 'https://umkm-demo.supabase.co',
      supabaseKey: 'sb_publishable_demo_public_key_123456',
      autoSyncEnabled: true,
    });
    // Strip email directly in storage to simulate pre-v3 legacy user created before email was mandatory
    const rawUser = await storage.getById('users', reg.user.id);
    expect(rawUser).not.toBeNull();
    await storage.put('users', { ...rawUser!, email: '', email_verified_at: null });
    await app.auth.setPin(reg.user.id, '4321');

    // Legacy user status flags needsSecurityAttention
    const legacySec = await app.auth.getAccountSecurityStatus(reg.user.id);
    expect(legacySec.email).toBe('');
    expect(legacySec.needsSecurityAttention).toBe(true);

    // 1. Legacy Owner forgot password before setting email -> recovers safely via Local PIN + binds mandatory Email!
    await app.auth.logout();
    const legacyLookup = await app.auth.lookupAccountForRecovery('sari.legacy');
    expect(legacyLookup.found).toBe(true);
    expect(legacyLookup.hasEmail).toBe(false);
    expect(legacyLookup.pinEnabled).toBe(true);

    // Wrong PIN is rejected
    await expect(
      app.auth.resetPasswordLegacyWithPin({
        identifier: 'sari.legacy',
        pin: '9999',
        email: 'sari.owner@warungsari.id',
        newPassword: 'MigratedPass123!',
      }),
    ).rejects.toThrow(AuthError);

    const legacyReset = await app.auth.resetPasswordLegacyWithPin({
      identifier: 'sari.legacy',
      pin: '4321',
      email: 'sari.owner@warungsari.id',
      newPassword: 'MigratedPass123!',
    });
    expect(legacyReset.email).toBe('sari.owner@warungsari.id');

    // 2. Verify email via Supabase Auth Email OTP
    await app.cloudSync.sendEmailVerificationOtp('sari.owner@warungsari.id');
    await app.cloudSync.verifyEmailVerificationOtp({
      email: 'sari.owner@warungsari.id',
      otpCode: '482916',
      userId: reg.user.id,
    });
    const afterVerify = await app.auth.getAccountSecurityStatus(reg.user.id);
    expect(afterVerify.emailVerifiedAt).not.toBeNull();

    // 3. Online password reset via Supabase Auth Email OTP
    await app.cloudSync.sendEmailVerificationOtp('sari.owner@warungsari.id');
    await expect(
      app.cloudSync.recoverPasswordViaSupabaseEmailOtp({
        identifier: 'sari.owner@warungsari.id',
        email: 'sari.owner@warungsari.id',
        otpCode: '000000',
        newPassword: 'EmailRecovered789!',
      }),
    ).rejects.toThrow(/tidak valid/i);

    const emailRecovered = await app.cloudSync.recoverPasswordViaSupabaseEmailOtp({
      identifier: 'sari.owner@warungsari.id',
      email: 'sari.owner@warungsari.id',
      otpCode: '482916',
      newPassword: 'EmailRecovered789!',
    });
    expect(emailRecovered.email).toBe('sari.owner@warungsari.id');

    const loggedIn = await app.auth.login({
      username: 'sari.owner@warungsari.id',
      password: 'EmailRecovered789!',
    });
    expect(loggedIn.userId).toBe(reg.user.id);

    // 4. Online password reset via Supabase Magic Link (#access_token=...)
    await app.auth.logout();
    await app.cloudSync.sendEmailVerificationOtp('sari.owner@warungsari.id');
    await app.cloudSync.recoverPasswordViaSupabaseMagicLink({
      identifier: 'sari.owner@warungsari.id',
      accessToken: 'magic_tok_sari.owner@warungsari.id',
      newPassword: 'MagicLinkPass999!',
    });
    const loggedInMagic = await app.auth.login({
      username: 'sari.owner@warungsari.id',
      password: 'MagicLinkPass999!',
    });
    expect(loggedInMagic.userId).toBe(reg.user.id);

    await storage.close();
  });

  it('enforces mandatory unique email for non-owner team members and supports identical Email OTP + 2FAS Auth verification & email notification toggle like Owner', async () => {
    const storage = new DexieStorageAdapter(`tf_member_email_${generateUuid()}`);
    const transport = new InMemorySupabaseAuthTransport();
    const app = await createAppContainer({ storage, syncTransport: transport });

    const reg = await app.auth.registerOwnerAndBusiness({
      fullName: 'Pak Hendra Owner',
      username: 'hendra.owner',
      email: 'hendra@warungmaju.id',
      phone: '081111111',
      password: 'OwnerPass123!',
      businessName: 'Warung Maju Jaya',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });
    const ownerCtx = app.auth.toAuthContext(reg.session);

    await app.cloudSync.saveConfig(ownerCtx, {
      supabaseUrl: 'https://demo-team-verify.supabase.co',
      supabaseKey: 'sb_publishable_demo_public_key_1234567890',
    });

    // 1. Adding a non-owner team member without email or with invalid/duplicate email MUST be rejected
    await expect(
      app.team.addMember(ownerCtx, {
        full_name: 'Tanpa Email',
        job_title: 'Kasir',
        role_code: 'staff',
        email: '',
        phone: '08222',
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      app.team.addMember(ownerCtx, {
        full_name: 'Duplikat Owner',
        job_title: 'Kasir',
        role_code: 'staff',
        email: 'HENDRA@warungmaju.id',
        phone: '08223',
      }),
    ).rejects.toThrow(ValidationError);

    // 2. Adding a non-owner Staff member with valid email succeeds (normalized + email notifications enabled by default)
    const staff = await app.team.addMember(ownerCtx, {
      full_name: 'Dina Kasir',
      job_title: 'Kasir Shift Pagi',
      role_code: 'staff',
      email: 'Dina.Kasir@WarungMaju.ID',
      phone: '0822444',
      password: 'StaffPassword123!',
    });
    expect(staff.email).toBe('dina.kasir@warungmaju.id');
    expect(staff.email_verified_at).toBeNull();
    expect(staff.email_notifications_enabled).toBe(true);

    // 3. Staff logs in using EMAIL (just like Owner!)
    await app.auth.logout();
    const staffSession = await app.auth.login({
      username: 'DINA.KASIR@warungmaju.id',
      password: 'StaffPassword123!',
    });
    expect(staffSession.role).toBe('staff');
    expect(staffSession.userId).toBe(staff.user_id);

    // 4. Staff verifies email via Supabase Auth Email OTP (identical to Owner!)
    await app.cloudSync.sendEmailVerificationOtp('dina.kasir@warungmaju.id');
    await app.cloudSync.verifyEmailVerificationOtp({
      email: 'dina.kasir@warungmaju.id',
      otpCode: '482916',
      userId: staffSession.userId,
    });
    const staffSec = await app.auth.getAccountSecurityStatus(
      staffSession.userId,
      staffSession.businessId,
    );
    expect(staffSec.email).toBe('dina.kasir@warungmaju.id');
    expect(staffSec.emailVerifiedAt).not.toBeNull();
    expect(staffSec.emailNotificationsEnabled).toBe(true);

    // 5. Staff enrolls 2FAS Auth (TOTP RFC 6238) just like Owner & logs in with 2FA
    const staffDraft = await app.auth.beginTotpEnrollment(staffSession.userId, '2FAS Auth');
    expect(staffDraft.otpAuthUri).toContain('dina.kasir%40warungmaju.id');
    const liveStaffTotp = await generateTotpCode(staffDraft.secretBase32);
    const afterTotp = await app.auth.confirmTotpEnrollment(staffSession.userId, {
      secretBase32: staffDraft.secretBase32,
      verificationCode: liveStaffTotp,
      recoveryCodes: staffDraft.recoveryCodes,
      providerLabel: '2FAS Auth',
    });
    expect(afterTotp.totpEnabled).toBe(true);

    // 6. Staff toggles own email notification preference without needing settings:write
    const toggledOff = await app.auth.setEmailNotificationsEnabled(
      staffSession.userId,
      staffSession.businessId,
      false,
    );
    expect(toggledOff.emailNotificationsEnabled).toBe(false);

    // 7. Owner immediately sees Staff's verified email badge & notification status in workload summaries
    const summaries = await app.team.getWorkloadSummaries(ownerCtx);
    const dinaSummary = summaries.find((s) => s.member.id === staff.id);
    expect(dinaSummary?.emailVerifiedAt).not.toBeNull();
    expect(dinaSummary?.emailNotificationsEnabled).toBe(false);

    await storage.close();
  });
});

