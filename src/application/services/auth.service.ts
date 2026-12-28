import type {
  Business,
  BusinessMember,
  BusinessSettings,
  RoleCode,
  User,
} from '@/domain/entities/types';
import { AuthError, ValidationError } from '@/domain/errors/domain-errors';
import type { AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  loginSchema,
  parseOrThrow,
  pinSchema,
  registerSchema,
  totpCodeSchema,
  updateEmailSchema,
} from '@/domain/schemas/validation';
import { hashSecret, verifySecret } from '@/infrastructure/crypto/crypto.service';
import {
  buildOtpAuthUri,
  formatTotpSecretForDisplay,
  generateOfflineQrSvgDataUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCodes,
  matchRecoveryCodeIndex,
  verifyTotpCode,
} from '@/infrastructure/crypto/totp.service';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { AuditService } from './audit.service';
import type { SeedService } from './seed.service';

const SESSION_SETTING_KEY = 'active_local_session';

export interface ActiveSession {
  userId: string;
  businessId: string;
  memberId: string;
  role: RoleCode;
  actorName: string;
  username: string;
  pinLocked: boolean;
  loggedInAt: string;
}

export interface AccountSecurityStatus {
  userId: string;
  username: string;
  fullName: string;
  email: string;
  emailVerifiedAt: string | null;
  emailNotificationsEnabled: boolean;
  totpEnabled: boolean;
  totpProviderLabel: string | null;
  totpEnrolledAt: string | null;
  remainingRecoveryCodes: number;
  pinEnabled: boolean;
  needsSecurityAttention: boolean;
}

export interface TotpEnrollmentDraft {
  secretBase32: string;
  secretFormatted: string;
  otpAuthUri: string;
  qrSvgDataUrl: string;
  recoveryCodes: string[];
  providerLabel: string;
  accountLabel: string;
}

export interface AccountRecoveryLookup {
  found: boolean;
  username: string;
  maskedEmail: string;
  emailForOtp: string;
  hasEmail: boolean;
  emailVerified: boolean;
  totpEnabled: boolean;
  totpProviderLabel: string | null;
  remainingRecoveryCodes: number;
  pinEnabled: boolean;
}

export function maskEmailAddress(email: string): string {
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

export class AuthService {
  private readonly storage: StorageAdapter;
  private readonly userRepo: GlobalRepository<'users'>;
  private readonly businessRepo: GlobalRepository<'businesses'>;
  private readonly appSettingRepo: GlobalRepository<'app_settings'>;
  private readonly seedService: SeedService;
  private readonly auditService: AuditService;

  constructor(storage: StorageAdapter, seedService: SeedService, auditService: AuditService) {
    this.storage = storage;
    this.userRepo = new GlobalRepository(storage, 'users');
    this.businessRepo = new GlobalRepository(storage, 'businesses');
    this.appSettingRepo = new GlobalRepository(storage, 'app_settings');
    this.seedService = seedService;
    this.auditService = auditService;
  }

  public async hasAnyUsers(): Promise<boolean> {
    const users = await this.userRepo.getAll();
    return users.length > 0;
  }

  private async findUserByIdentifier(identifier: string): Promise<User | null> {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return null;
    const users = await this.userRepo.getAll();
    return (
      users.find(
        (u) =>
          u.username.toLowerCase() === normalized ||
          (u.email && u.email.trim().toLowerCase() === normalized),
      ) ?? null
    );
  }

  private async verifyUserTotpOrRecovery(
    user: User,
    totpCode?: string,
    recoveryCode?: string,
  ): Promise<{ ok: boolean; method: 'totp' | 'recovery' | null }> {
    const cleanTotp = (totpCode ?? '').replace(/[\s-]+/g, '');
    if (cleanTotp && /^\d{6}$/.test(cleanTotp) && user.totp_secret) {
      const validTotp = await verifyTotpCode(user.totp_secret, cleanTotp);
      if (validTotp) {
        return { ok: true, method: 'totp' };
      }
    }

    const candidateRecovery = (recoveryCode ?? totpCode ?? '').trim();
    const hashes = user.totp_recovery_hashes ?? [];
    if (candidateRecovery && hashes.length > 0) {
      const matchedIdx = await matchRecoveryCodeIndex(candidateRecovery, hashes);
      if (matchedIdx >= 0) {
        const remaining = hashes.filter((_, idx) => idx !== matchedIdx);
        await this.userRepo.update(user.id, {
          totp_recovery_hashes: remaining,
        });
        return { ok: true, method: 'recovery' };
      }
    }

    return { ok: false, method: null };
  }

  private async recordUserSecurityAudit(
    user: User,
    action: string,
    summary: string,
  ): Promise<void> {
    const allMembers = await this.storage.getAll('business_members');
    const membership = allMembers.find((m) => m.user_id === user.id && m.is_active);
    if (!membership) return;
    await this.auditService.record(
      {
        userId: user.id,
        memberId: membership.id,
        actorName: user.full_name,
        businessId: membership.business_id,
        role: membership.role_code,
      },
      {
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
        action,
        summary,
      },
    );
  }

  public async registerOwnerAndBusiness(input: unknown): Promise<{
    user: User;
    business: Business;
    member: BusinessMember;
    session: ActiveSession;
  }> {
    const data = parseOrThrow(registerSchema, input);
    await this.seedService.ensureSystemMetadata();

    const existingUsers = await this.userRepo.getAll({ includeDeleted: true });
    const normalizedUsername = data.username.toLowerCase();
    const normalizedEmail = data.email.toLowerCase();

    if (existingUsers.some((u) => u.username.toLowerCase() === normalizedUsername)) {
      throw new ValidationError('Username sudah digunakan. Silakan pilih username lain.');
    }
    if (
      existingUsers.some(
        (u) => !u.deleted_at && u.email && u.email.trim().toLowerCase() === normalizedEmail,
      )
    ) {
      throw new ValidationError(
        'Email ini sudah terdaftar pada akun lain. Gunakan menu Masuk atau Pemulihan Akun jika lupa password.',
      );
    }

    const { hashHex, saltHex } = await hashSecret(data.password);
    const userId = generateUuid();
    const businessId = generateUuid();
    const memberId = generateUuid();
    const memberRepo = new TenantRepository(this.storage, 'business_members');

    let createdUser!: User;
    let createdBusiness!: Business;
    let createdMember!: BusinessMember;

    await this.storage.transaction(['users', 'businesses', 'business_members'], async () => {
      createdUser = await this.userRepo.create({
        id: userId,
        username: normalizedUsername,
        email: normalizedEmail,
        email_verified_at: null,
        full_name: data.fullName,
        phone: data.phone,
        password_hash: hashHex,
        password_salt: saltHex,
        pin_hash: null,
        pin_salt: null,
        pin_enabled: false,
        totp_enabled: false,
        totp_secret: null,
        totp_provider_label: null,
        totp_recovery_hashes: [],
        totp_enrolled_at: null,
        is_active: true,
        last_login_at: nowIso(),
        created_by: userId,
      });

      createdBusiness = await this.businessRepo.create({
        id: businessId,
        name: data.businessName,
        category: data.businessCategory,
        phone: data.phone,
        email: normalizedEmail,
        address: '',
        tax_id: '',
        currency: 'IDR',
        timezone: data.timezone || 'Asia/Makassar',
        logo_data_url: null,
        is_active: true,
        created_by: userId,
      });

      createdMember = await memberRepo.create(businessId, userId, {
        id: memberId,
        user_id: userId,
        role_code: 'owner',
        full_name: data.fullName,
        email: normalizedEmail,
        phone: data.phone,
        job_title: 'Pemilik Usaha',
        is_active: true,
        joined_at: nowIso(),
      });
    });

    await this.seedService.seedBusinessDefaults({
      businessId,
      ownerUserId: userId,
      ownerMemberId: memberId,
      timezone: data.timezone || 'Asia/Makassar',
      includeStarterOperationalData: true,
    });

    const session: ActiveSession = {
      userId,
      businessId,
      memberId,
      role: 'owner',
      actorName: data.fullName,
      username: normalizedUsername,
      pinLocked: false,
      loggedInAt: nowIso(),
    };
    await this.persistSession(session);

    await this.auditService.record(this.toAuthContext(session), {
      module: 'auth',
      entityType: 'business',
      entityId: businessId,
      action: 'registered',
      summary: `Akun pemilik "${normalizedEmail}" (${normalizedUsername}) dan usaha "${data.businessName}" berhasil dibuat.`,
    });

    return { user: createdUser, business: createdBusiness, member: createdMember, session };
  }

  public async login(input: unknown): Promise<ActiveSession> {
    const data = parseOrThrow(loginSchema, input);
    const user = await this.findUserByIdentifier(data.username);
    if (!user || !user.is_active) {
      throw new AuthError('Email/username atau password salah.');
    }

    const ok = await verifySecret(data.password, user.password_hash, user.password_salt);
    if (!ok) {
      throw new AuthError('Email/username atau password salah.');
    }

    // Enforce TOTP 2FA (2FAS Auth / standard authenticator) when active on this account
    if (user.totp_enabled && user.totp_secret) {
      if (!data.totpCode?.trim() && !data.recoveryCode?.trim()) {
        throw new AuthError(
          `Masukkan kode 6 digit dari ${user.totp_provider_label || '2FAS Auth / Authenticator'} untuk melanjutkan masuk.`,
          {
            requires2fa: true,
            providerLabel: user.totp_provider_label || '2FAS Auth / Authenticator',
            maskedEmail: maskEmailAddress(user.email),
          },
        );
      }

      const verified = await this.verifyUserTotpOrRecovery(user, data.totpCode, data.recoveryCode);
      if (!verified.ok) {
        throw new AuthError(
          'Kode 2FA (2FAS Auth / Authenticator) atau kode pemulihan tidak valid. Pastikan jam perangkat akurat lalu coba lagi.',
          {
            requires2fa: true,
            providerLabel: user.totp_provider_label || '2FAS Auth / Authenticator',
            maskedEmail: maskEmailAddress(user.email),
          },
        );
      }
    }

    const allMembers = await this.storage.getAll('business_members');
    const memberships = allMembers.filter((m) => m.user_id === user.id && m.is_active);
    if (memberships.length === 0) {
      throw new AuthError('Akun ini belum terhubung ke usaha aktif manapun.');
    }

    const primary = memberships[0];
    await this.userRepo.update(user.id, { last_login_at: nowIso() });

    const session: ActiveSession = {
      userId: user.id,
      businessId: primary.business_id,
      memberId: primary.id,
      role: primary.role_code,
      actorName: user.full_name,
      username: user.username,
      pinLocked: false,
      loggedInAt: nowIso(),
    };
    await this.persistSession(session);

    await this.auditService.record(this.toAuthContext(session), {
      module: 'auth',
      entityType: 'user',
      entityId: user.id,
      action: 'login',
      summary: `${user.full_name} masuk ke TaskFlow UMKM${user.totp_enabled ? ' (terverifikasi 2FA)' : ''}.`,
    });

    return session;
  }

  public async getCurrentSession(): Promise<ActiveSession | null> {
    const all = await this.appSettingRepo.getAll();
    const setting = all.find((s) => s.key === SESSION_SETTING_KEY);
    if (!setting) return null;
    try {
      const parsed = JSON.parse(setting.value_json) as ActiveSession;
      const user = await this.userRepo.getById(parsed.userId);
      if (!user || !user.is_active) return null;
      const members = await this.storage.queryByBusiness('business_members', parsed.businessId);
      const membership = members.find((m) => m.user_id === user.id && m.is_active);
      if (!membership) return null;
      return {
        ...parsed,
        memberId: membership.id,
        role: membership.role_code,
        actorName: user.full_name,
        username: user.username,
      };
    } catch {
      return null;
    }
  }

  public async persistSession(session: ActiveSession): Promise<void> {
    const all = await this.appSettingRepo.getAll({ includeDeleted: true });
    const existing = all.find((s) => s.key === SESSION_SETTING_KEY);
    const json = JSON.stringify(session);
    if (existing) {
      await this.storage.put('app_settings', {
        ...existing,
        value_json: json,
        deleted_at: null,
        updated_at: nowIso(),
        version: existing.version + 1,
      });
    } else {
      await this.appSettingRepo.create({
        key: SESSION_SETTING_KEY,
        value_json: json,
        created_by: session.userId,
      });
    }
  }

  public async logout(): Promise<void> {
    const all = await this.appSettingRepo.getAll({ includeDeleted: true });
    const existing = all.find((s) => s.key === SESSION_SETTING_KEY);
    if (existing) {
      await this.storage.deleteHard('app_settings', existing.id);
    }
  }

  public async getAccountSecurityStatus(
    userId: string,
    businessId?: string,
  ): Promise<AccountSecurityStatus> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Akun pengguna tidak ditemukan.');
    const allMembers = await this.storage.getAll('business_members');
    const membership =
      (businessId
        ? allMembers.find((m) => m.user_id === userId && m.business_id === businessId)
        : null) ?? allMembers.find((m) => m.user_id === userId && m.is_active);
    const email = (user.email ?? membership?.email ?? '').trim().toLowerCase();
    const emailVerifiedAt = user.email_verified_at ?? membership?.email_verified_at ?? null;
    const emailNotificationsEnabled = membership?.email_notifications_enabled ?? true;
    const totpEnabled = Boolean(user.totp_enabled && user.totp_secret);
    return {
      userId: user.id,
      username: user.username,
      fullName: user.full_name,
      email,
      emailVerifiedAt,
      emailNotificationsEnabled,
      totpEnabled,
      totpProviderLabel: user.totp_provider_label ?? null,
      totpEnrolledAt: user.totp_enrolled_at ?? null,
      remainingRecoveryCodes: (user.totp_recovery_hashes ?? []).length,
      pinEnabled: Boolean(user.pin_enabled),
      needsSecurityAttention: !email || !totpEnabled,
    };
  }

  /**
   * Lets any user (Owner or non-Owner team member) toggle email notifications for their own account.
   */
  public async setEmailNotificationsEnabled(
    userId: string,
    businessId: string,
    enabled: boolean,
  ): Promise<AccountSecurityStatus> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');

    const members = await this.storage.queryByBusiness('business_members', businessId);
    const myMembership = members.find((m) => m.user_id === userId);
    if (myMembership) {
      await this.storage.put('business_members', {
        ...myMembership,
        email_notifications_enabled: enabled,
        updated_at: nowIso(),
        version: myMembership.version + 1,
      });
    }

    await this.recordUserSecurityAudit(
      user,
      'email_notifications_updated',
      `Notifikasi pesan/pengingat via email ${enabled ? 'diaktifkan' : 'dinonaktifkan'} untuk akun ${user.email || user.username}.`,
    );

    return await this.getAccountSecurityStatus(userId, businessId);
  }

  /**
   * Lets existing users/owners/team members add or update their account email.
   */
  public async updateAccountEmail(
    userId: string,
    rawEmail: string,
    currentPassword: string,
  ): Promise<AccountSecurityStatus> {
    const normalizedEmail = parseOrThrow(updateEmailSchema, rawEmail);
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');

    const passOk = await verifySecret(currentPassword, user.password_hash, user.password_salt);
    if (!passOk) {
      throw new AuthError('Password saat ini tidak sesuai. Konfirmasi password diperlukan untuk mengubah email.');
    }

    const allUsers = await this.userRepo.getAll();
    if (
      allUsers.some(
        (u) => u.id !== userId && u.email && u.email.trim().toLowerCase() === normalizedEmail,
      )
    ) {
      throw new ValidationError('Email ini sudah digunakan oleh akun lain di perangkat ini.');
    }

    const previousEmail = (user.email ?? '').trim().toLowerCase();
    const isUnchanged = previousEmail === normalizedEmail;
    const nextVerifiedAt = isUnchanged ? (user.email_verified_at ?? null) : null;

    await this.userRepo.update(userId, {
      email: normalizedEmail,
      email_verified_at: nextVerifiedAt,
    });

    // Sync updated email & verification state to user's memberships and owner's businesses
    const allMembers = await this.storage.getAll('business_members');
    const myMemberships = allMembers.filter((m) => m.user_id === userId);
    for (const mem of myMemberships) {
      await this.storage.put('business_members', {
        ...mem,
        email: normalizedEmail,
        email_verified_at: nextVerifiedAt,
        updated_at: nowIso(),
        version: mem.version + 1,
      });
      if (mem.role_code === 'owner') {
        const biz = await this.businessRepo.getById(mem.business_id);
        if (biz && (!biz.email || biz.email.trim().toLowerCase() === previousEmail)) {
          await this.businessRepo.update(biz.id, { email: normalizedEmail });
        }
      }
    }

    const updatedUser = (await this.userRepo.getById(userId)) ?? user;
    await this.recordUserSecurityAudit(
      updatedUser,
      'email_updated',
      `Email akun diperbarui menjadi ${normalizedEmail}.`,
    );

    return await this.getAccountSecurityStatus(userId);
  }

  /**
   * Marks an account email as verified after cryptographic proof from Supabase Email OTP / Magic Link.
   * Updates both local `users` and `business_members` records (identical for Owner & non-Owner members).
   */
  public async markEmailVerified(
    userId: string,
    verifiedEmail: string,
  ): Promise<AccountSecurityStatus> {
    const cleanVerified = parseOrThrow(updateEmailSchema, verifiedEmail);
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');

    const existingEmail = (user.email ?? '').trim().toLowerCase();
    if (existingEmail && existingEmail !== cleanVerified) {
      throw new ValidationError(
        `Email yang diverifikasi (${cleanVerified}) tidak cocok dengan email akun terdaftar (${existingEmail}).`,
      );
    }

    const verifiedAt = nowIso();
    await this.userRepo.update(userId, {
      email: cleanVerified,
      email_verified_at: verifiedAt,
    });

    const allMembers = await this.storage.getAll('business_members');
    const myMemberships = allMembers.filter((m) => m.user_id === userId);
    for (const mem of myMemberships) {
      await this.storage.put('business_members', {
        ...mem,
        email: cleanVerified,
        email_verified_at: verifiedAt,
        updated_at: verifiedAt,
        version: mem.version + 1,
      });
    }

    const updatedUser = (await this.userRepo.getById(userId)) ?? user;
    await this.recordUserSecurityAudit(
      updatedUser,
      'email_verified',
      `Email akun ${cleanVerified} berhasil diverifikasi melalui OTP/Magic Link Supabase.`,
    );

    return await this.getAccountSecurityStatus(userId);
  }

  /**
   * Step 1 of TOTP 2FA setup: generates 160-bit secret, standard otpauth:// URI,
   * offline SVG QR code, and 8 emergency recovery codes. Does not activate until confirmed.
   */
  public async beginTotpEnrollment(
    userId: string,
    providerLabel: string = '2FAS Auth',
  ): Promise<TotpEnrollmentDraft> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');

    const accountLabel = (user.email && user.email.trim()) || user.username;
    const secretBase32 = generateTotpSecret(20);
    const otpAuthUri = buildOtpAuthUri({
      secretBase32,
      accountLabel,
    });
    const qrSvgDataUrl = await generateOfflineQrSvgDataUrl(otpAuthUri);
    const recoveryCodes = generateRecoveryCodes(8);

    return {
      secretBase32,
      secretFormatted: formatTotpSecretForDisplay(secretBase32),
      otpAuthUri,
      qrSvgDataUrl,
      recoveryCodes,
      providerLabel: providerLabel.trim() || '2FAS Auth',
      accountLabel,
    };
  }

  /**
   * Step 2 of TOTP 2FA setup: confirms user scanned QR / added secret into 2FAS Auth (or compatible app)
   * by verifying a live 6-digit TOTP code before storing hashed recovery codes and activating 2FA.
   */
  public async confirmTotpEnrollment(
    userId: string,
    params: {
      secretBase32: string;
      verificationCode: string;
      recoveryCodes: readonly string[];
      providerLabel?: string;
    },
  ): Promise<AccountSecurityStatus> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');

    const cleanCode = parseOrThrow(totpCodeSchema, params.verificationCode);
    const valid = await verifyTotpCode(params.secretBase32, cleanCode);
    if (!valid) {
      throw new AuthError(
        'Kode 6 digit dari aplikasi authenticator tidak cocok. Pastikan QR Code sudah dipindai dengan benar dan jam perangkat akurat.',
      );
    }

    const hashedRecovery = await hashRecoveryCodes(params.recoveryCodes);
    const providerLabel = (params.providerLabel ?? '2FAS Auth').trim() || '2FAS Auth';

    await this.userRepo.update(userId, {
      totp_enabled: true,
      totp_secret: params.secretBase32.toUpperCase().replace(/[\s=-]+/g, ''),
      totp_provider_label: providerLabel,
      totp_recovery_hashes: hashedRecovery,
      totp_enrolled_at: nowIso(),
    });

    const updatedUser = (await this.userRepo.getById(userId)) ?? user;
    await this.recordUserSecurityAudit(
      updatedUser,
      'totp_enabled',
      `Autentikasi 2 Faktor (${providerLabel}) berhasil diaktifkan.`,
    );

    return await this.getAccountSecurityStatus(userId);
  }

  /**
   * Disables TOTP 2FA after verifying BOTH current password AND a live 6-digit TOTP or recovery code.
   */
  public async disableTotp(
    userId: string,
    currentPassword: string,
    codeOrRecovery: string,
  ): Promise<AccountSecurityStatus> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');
    if (!user.totp_enabled || !user.totp_secret) {
      throw new ValidationError('Autentikasi 2 Faktor belum aktif pada akun ini.');
    }

    const passOk = await verifySecret(currentPassword, user.password_hash, user.password_salt);
    if (!passOk) {
      throw new AuthError('Password saat ini tidak sesuai.');
    }

    const codeCheck = await this.verifyUserTotpOrRecovery(user, codeOrRecovery, codeOrRecovery);
    if (!codeCheck.ok) {
      throw new AuthError('Kode 6 digit 2FA atau kode pemulihan tidak valid.');
    }

    await this.userRepo.update(userId, {
      totp_enabled: false,
      totp_secret: null,
      totp_provider_label: null,
      totp_recovery_hashes: [],
      totp_enrolled_at: null,
    });

    const updatedUser = (await this.userRepo.getById(userId)) ?? user;
    await this.recordUserSecurityAudit(
      updatedUser,
      'totp_disabled',
      'Autentikasi 2 Faktor (TOTP) dinonaktifkan oleh pemilik akun.',
    );

    return await this.getAccountSecurityStatus(userId);
  }

  /**
   * Rotates all 8 emergency recovery codes after confirming password + live 6-digit TOTP code.
   */
  public async regenerateRecoveryCodes(
    userId: string,
    currentPassword: string,
    totpCode: string,
  ): Promise<string[]> {
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');
    if (!user.totp_enabled || !user.totp_secret) {
      throw new ValidationError('Aktifkan 2FA (2FAS Auth / Authenticator) terlebih dahulu.');
    }

    const passOk = await verifySecret(currentPassword, user.password_hash, user.password_salt);
    if (!passOk) {
      throw new AuthError('Password saat ini tidak sesuai.');
    }

    const cleanCode = parseOrThrow(totpCodeSchema, totpCode);
    const valid = await verifyTotpCode(user.totp_secret, cleanCode);
    if (!valid) {
      throw new AuthError('Kode 6 digit dari aplikasi authenticator tidak valid.');
    }

    const freshCodes = generateRecoveryCodes(8);
    const hashed = await hashRecoveryCodes(freshCodes);
    await this.userRepo.update(userId, { totp_recovery_hashes: hashed });

    await this.recordUserSecurityAudit(
      user,
      'recovery_codes_rotated',
      '8 kode pemulihan darurat 2FA dibuat ulang.',
    );

    return freshCodes;
  }

  /**
   * Inspects which recovery mechanisms are available on this device for an account (never leaks secrets).
   */
  public async lookupAccountForRecovery(identifier: string): Promise<AccountRecoveryLookup> {
    const user = await this.findUserByIdentifier(identifier);
    if (!user || !user.is_active) {
      return {
        found: false,
        username: '',
        maskedEmail: '',
        emailForOtp: '',
        hasEmail: false,
        emailVerified: false,
        totpEnabled: false,
        totpProviderLabel: null,
        remainingRecoveryCodes: 0,
        pinEnabled: false,
      };
    }

    const cleanEmail = (user.email ?? '').trim().toLowerCase();
    return {
      found: true,
      username: user.username,
      maskedEmail: maskEmailAddress(cleanEmail),
      emailForOtp: cleanEmail,
      hasEmail: Boolean(cleanEmail),
      emailVerified: Boolean(user.email_verified_at),
      totpEnabled: Boolean(user.totp_enabled && user.totp_secret),
      totpProviderLabel: user.totp_provider_label ?? null,
      remainingRecoveryCodes: (user.totp_recovery_hashes ?? []).length,
      pinEnabled: Boolean(user.pin_enabled && user.pin_hash && user.pin_salt),
    };
  }

  /**
   * 100% Offline & Online password reset using live 6-digit TOTP (2FAS Auth / compatible)
   * or a single-use backup recovery code.
   */
  public async resetPasswordWithTotp(params: {
    identifier: string;
    codeOrRecovery: string;
    newPassword: string;
  }): Promise<{ username: string; email: string; method: 'totp' | 'recovery' }> {
    if (!params.newPassword || params.newPassword.length < 6) {
      throw new ValidationError('Password baru minimal 6 karakter.');
    }
    const user = await this.findUserByIdentifier(params.identifier);
    if (!user || !user.is_active) {
      throw new AuthError('Akun dengan email atau username tersebut tidak ditemukan di perangkat ini.');
    }
    if (!user.totp_enabled || !user.totp_secret) {
      throw new ValidationError(
        'Autentikasi 2FA (2FAS Auth / Authenticator) belum diaktifkan pada akun ini. Gunakan verifikasi Email OTP atau metode pemulihan lain.',
      );
    }

    const check = await this.verifyUserTotpOrRecovery(
      user,
      params.codeOrRecovery,
      params.codeOrRecovery,
    );
    if (!check.ok || !check.method) {
      throw new AuthError(
        'Kode 6 digit 2FAS Auth / Authenticator atau kode pemulihan tidak valid.',
      );
    }

    const { hashHex, saltHex } = await hashSecret(params.newPassword);
    await this.userRepo.update(user.id, {
      password_hash: hashHex,
      password_salt: saltHex,
    });

    await this.recordUserSecurityAudit(
      user,
      'password_reset_totp',
      `Password akun dipulihkan menggunakan ${check.method === 'totp' ? (user.totp_provider_label || '2FAS Auth / TOTP') : 'kode pemulihan darurat 1x pakai'}.`,
    );

    return { username: user.username, email: user.email, method: check.method };
  }

  /**
   * Online password reset after cryptographic email verification via Supabase Auth OTP / Magic Link.
   */
  public async resetPasswordWithVerifiedEmail(params: {
    identifier: string;
    verifiedEmail: string;
    newPassword: string;
  }): Promise<{ username: string; email: string }> {
    if (!params.newPassword || params.newPassword.length < 6) {
      throw new ValidationError('Password baru minimal 6 karakter.');
    }
    const cleanVerified = parseOrThrow(updateEmailSchema, params.verifiedEmail);
    const user = await this.findUserByIdentifier(params.identifier || cleanVerified);
    if (!user || !user.is_active) {
      throw new AuthError('Akun dengan email tersebut tidak ditemukan di perangkat ini.');
    }

    const registeredEmail = (user.email ?? '').trim().toLowerCase();
    if (!registeredEmail) {
      throw new ValidationError(
        'Akun lama ini belum memiliki email terdaftar. Gunakan 2FAS Auth atau pemulihan PIN Lokal untuk melengkapi email terlebih dahulu.',
      );
    }
    if (registeredEmail !== cleanVerified) {
      throw new AuthError(
        'Email yang diverifikasi tidak cocok dengan email yang terdaftar pada akun ini.',
      );
    }

    const { hashHex, saltHex } = await hashSecret(params.newPassword);
    await this.userRepo.update(user.id, {
      password_hash: hashHex,
      password_salt: saltHex,
      email_verified_at: nowIso(),
    });

    await this.recordUserSecurityAudit(
      user,
      'password_reset_email',
      `Password akun dipulihkan melalui verifikasi email Supabase (${cleanVerified}).`,
    );

    return { username: user.username, email: registeredEmail };
  }

  /**
   * Safe recovery bridge for pre-update legacy accounts that have NO email and NO 2FA yet,
   * verified via their PBKDF2-hashed local PIN, while binding a mandatory email at the same time.
   */
  public async resetPasswordLegacyWithPin(params: {
    identifier: string;
    pin: string;
    email: string;
    newPassword: string;
  }): Promise<{ username: string; email: string }> {
    if (!params.newPassword || params.newPassword.length < 6) {
      throw new ValidationError('Password baru minimal 6 karakter.');
    }
    const validPin = parseOrThrow(pinSchema, params.pin);
    const normalizedEmail = parseOrThrow(updateEmailSchema, params.email);

    const user = await this.findUserByIdentifier(params.identifier);
    if (!user || !user.is_active) {
      throw new AuthError('Akun tidak ditemukan di perangkat ini.');
    }
    if (!user.pin_enabled || !user.pin_hash || !user.pin_salt) {
      throw new AuthError('Akun ini tidak memiliki PIN Lokal aktif.');
    }
    if (user.totp_enabled && user.totp_secret) {
      throw new ValidationError(
        'Akun ini sudah dilindungi 2FA. Gunakan kode 2FAS Auth / Authenticator atau Verifikasi Email.',
      );
    }

    const pinOk = await verifySecret(validPin, user.pin_hash, user.pin_salt);
    if (!pinOk) {
      throw new AuthError('PIN Lokal salah.');
    }

    const allUsers = await this.userRepo.getAll();
    if (
      allUsers.some(
        (u) => u.id !== user.id && u.email && u.email.trim().toLowerCase() === normalizedEmail,
      )
    ) {
      throw new ValidationError('Email ini sudah digunakan oleh akun lain.');
    }

    const { hashHex, saltHex } = await hashSecret(params.newPassword);
    await this.userRepo.update(user.id, {
      email: user.email?.trim() ? user.email.trim().toLowerCase() : normalizedEmail,
      password_hash: hashHex,
      password_salt: saltHex,
    });

    const finalEmail = user.email?.trim() ? user.email.trim().toLowerCase() : normalizedEmail;
    await this.recordUserSecurityAudit(
      user,
      'password_reset_legacy_pin',
      `Password akun lama dipulihkan melalui PIN Lokal dan dikaitkan dengan email ${finalEmail}.`,
    );

    return { username: user.username, email: finalEmail };
  }

  public async setPin(userId: string, pin: string): Promise<void> {
    const validPin = parseOrThrow(pinSchema, pin);
    const { hashHex, saltHex } = await hashSecret(validPin);
    await this.userRepo.update(userId, {
      pin_hash: hashHex,
      pin_salt: saltHex,
      pin_enabled: true,
    });
  }

  public async disablePin(userId: string): Promise<void> {
    await this.userRepo.update(userId, {
      pin_hash: null,
      pin_salt: null,
      pin_enabled: false,
    });
  }

  public async lockWithPin(): Promise<ActiveSession | null> {
    const session = await this.getCurrentSession();
    if (!session) return null;
    const user = await this.userRepo.getById(session.userId);
    if (!user?.pin_enabled) {
      throw new ValidationError('Aktifkan PIN terlebih dahulu di menu Pengaturan.');
    }
    const locked: ActiveSession = { ...session, pinLocked: true };
    await this.persistSession(locked);
    return locked;
  }

  public async unlockWithPin(pin: string): Promise<ActiveSession> {
    const session = await this.getCurrentSession();
    if (!session) throw new AuthError('Sesi lokal tidak ditemukan.');
    const user = await this.userRepo.getById(session.userId);
    if (!user || !user.pin_enabled || !user.pin_hash || !user.pin_salt) {
      throw new AuthError('PIN tidak aktif pada akun ini.');
    }
    const ok = await verifySecret(pin, user.pin_hash, user.pin_salt);
    if (!ok) {
      throw new AuthError('PIN salah. Silakan coba lagi.');
    }
    const unlocked: ActiveSession = { ...session, pinLocked: false };
    await this.persistSession(unlocked);
    return unlocked;
  }

  public async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (newPassword.length < 6) {
      throw new ValidationError('Password baru minimal 6 karakter.');
    }
    const user = await this.userRepo.getById(userId);
    if (!user) throw new AuthError('Pengguna tidak ditemukan.');
    const ok = await verifySecret(currentPassword, user.password_hash, user.password_salt);
    if (!ok) throw new AuthError('Password saat ini tidak sesuai.');
    const { hashHex, saltHex } = await hashSecret(newPassword);
    await this.userRepo.update(userId, {
      password_hash: hashHex,
      password_salt: saltHex,
    });
  }

  public async getUserById(userId: string): Promise<User | null> {
    return await this.userRepo.getById(userId);
  }

  public async getBusinessSettings(businessId: string): Promise<BusinessSettings | null> {
    const repo = new TenantRepository(this.storage, 'business_settings');
    const list = await repo.list(businessId);
    return list[0] ?? null;
  }

  public toAuthContext(session: ActiveSession): AuthContext {
    return {
      userId: session.userId,
      memberId: session.memberId,
      actorName: session.actorName,
      businessId: session.businessId,
      role: session.role,
    };
  }
}
