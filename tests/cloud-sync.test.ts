import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@/app/container';
import {
  decodeTeamInviteToken,
  roleCanWriteSyncedTable,
} from '@/application/services/cloud-sync.service';
import type { RoleCode, TableName } from '@/domain/entities/types';
import { AuthError, IntegrityError, PermissionDeniedError } from '@/domain/errors/domain-errors';
import { sha256Hex } from '@/infrastructure/crypto/crypto.service';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import {
  validateSupabaseEndpointConfig,
  type CloudSyncTransport,
  type SupabaseEndpointConfig,
} from '@/infrastructure/sync/supabase-sync.client';
import { generateUuid } from '@/presentation/lib/utils';

/**
 * In-memory faithful mirror of supabase/schema.sql PostgreSQL SECURITY DEFINER RPCs
 * to test two-device sync, RBAC write enforcement, role updates, and Owner remote revocation deterministically.
 */
class InMemorySupabaseRpcServer implements CloudSyncTransport {
  private seq = 0;
  private workspaces = new Map<
    string,
    {
      business_id: string;
      business_name: string;
      owner_user_id: string;
      owner_member_id: string;
      owner_name: string;
      timezone: string;
      currency: string;
    }
  >();
  private members = new Map<
    string,
    {
      business_id: string;
      member_id: string;
      user_id: string;
      full_name: string;
      username: string;
      email: string;
      email_verified_at: string | null;
      email_notifications_enabled: boolean;
      totp_enabled: boolean;
      phone: string;
      job_title: string;
      role_code: RoleCode;
      is_active: boolean;
    }
  >();
  public readonly queuedNotifications: Array<{
    business_id: string;
    source_key: string;
    target_member_id: string | null;
    title: string;
    body: string;
    route: string;
    send_email: boolean;
    scheduled_for: string;
  }> = [];
  private readonly sentOtps = new Map<string, string>();
  private devices = new Map<
    string,
    {
      business_id: string;
      device_id: string;
      device_name: string;
      platform: string;
      user_id: string;
      member_id: string;
      role_code: RoleCode;
      session_token_hash: string;
      is_revoked: boolean;
      last_sync_at: string;
      created_at: string;
    }
  >();
  private invites = new Map<
    string,
    {
      invite_code: string;
      business_id: string;
      target_user_id: string;
      target_member_id: string;
      target_name: string;
      target_username: string;
      target_email: string;
      target_phone: string;
      target_job_title: string;
      target_role: RoleCode;
      verification_pin_hash: string | null;
      failed_attempts: number;
      max_failed_attempts: number;
      locked_at: string | null;
      expires_at: string;
      max_uses: number;
      used_count: number;
      is_revoked: boolean;
      created_at: string;
    }
  >();
  private records = new Map<
    string,
    {
      business_id: string;
      table_name: TableName;
      record_id: string;
      payload: Record<string, unknown>;
      version: number;
      updated_at: string;
      deleted_at: string | null;
      sync_seq: number;
    }
  >();

  public async sendEmailOtp(_config: SupabaseEndpointConfig, email: string): Promise<void> {
    this.sentOtps.set(email.trim().toLowerCase(), '654321');
  }

  public async verifyEmailOtp(
    _config: SupabaseEndpointConfig,
    email: string,
    token: string,
  ): Promise<{ email: string; accessToken?: string }> {
    const clean = email.trim().toLowerCase();
    if (this.sentOtps.get(clean) !== token.trim()) {
      throw new Error('Kode OTP email tidak valid.');
    }
    this.sentOtps.delete(clean);
    return { email: clean, accessToken: `tok_${clean}` };
  }

  private maskEmail(raw: string): string {
    const clean = raw.trim().toLowerCase();
    const at = clean.indexOf('@');
    if (at <= 0) return '';
    const local = clean.slice(0, at);
    const domain = clean.slice(at + 1);
    return local.length <= 2
      ? `${local[0]}***@${domain}`
      : `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
  }

  private findDeviceByToken(businessId: string, tokenHash: string) {
    for (const d of this.devices.values()) {
      if (d.business_id === businessId && d.session_token_hash === tokenHash) {
        return d;
      }
    }
    return null;
  }

  public async callRpc<TResult>(
    config: SupabaseEndpointConfig,
    rpcName: string,
    params: Record<string, unknown> = {},
  ): Promise<TResult> {
    validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);

    if (rpcName === 'tf_ping') {
      return {
        ok: true,
        service: 'TaskFlow UMKM Cloud Sync',
        schema_version: 1,
        server_time: new Date().toISOString(),
      } as TResult;
    }

    if (rpcName === 'tf_register_workspace') {
      const bizId = String(params.p_business_id);
      const tokenHash = await sha256Hex(String(params.p_session_token));
      const existingWs = this.workspaces.get(bizId);
      if (existingWs) {
        const existingHash = await sha256Hex(
          String(params.p_existing_session_token ?? params.p_session_token),
        );
        const dev = this.findDeviceByToken(bizId, existingHash);
        if (!dev || dev.role_code !== 'owner' || dev.is_revoked) {
          throw new Error('Ruang kerja usaha ini sudah terdaftar oleh Owner lain.');
        }
      }
      this.workspaces.set(bizId, {
        business_id: bizId,
        business_name: String(params.p_business_name),
        owner_user_id: String(params.p_owner_user_id),
        owner_member_id: String(params.p_owner_member_id),
        owner_name: String(params.p_owner_name),
        timezone: String(params.p_timezone || 'Asia/Makassar'),
        currency: 'IDR',
      });
      const memKey = `${bizId}:${String(params.p_owner_member_id)}`;
      this.members.set(memKey, {
        business_id: bizId,
        member_id: String(params.p_owner_member_id),
        user_id: String(params.p_owner_user_id),
        full_name: String(params.p_owner_name),
        username: String(params.p_owner_username || ''),
        email: String(params.p_owner_email || '').trim().toLowerCase(),
        email_verified_at: null,
        email_notifications_enabled: true,
        totp_enabled: false,
        phone: '',
        job_title: 'Pemilik Usaha',
        role_code: 'owner',
        is_active: true,
      });
      const devKey = `${bizId}:${String(params.p_device_id)}`;
      const now = new Date().toISOString();
      this.devices.set(devKey, {
        business_id: bizId,
        device_id: String(params.p_device_id),
        device_name: String(params.p_device_name || 'Owner Device'),
        platform: String(params.p_platform || 'web'),
        user_id: String(params.p_owner_user_id),
        member_id: String(params.p_owner_member_id),
        role_code: 'owner',
        session_token_hash: tokenHash,
        is_revoked: false,
        last_sync_at: now,
        created_at: now,
      });
      return { ok: true, business_id: bizId, role_code: 'owner' } as TResult;
    }

    if (rpcName === 'tf_create_invite') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked || !['owner', 'administrator'].includes(caller.role_code)) {
        throw new Error('Hanya Owner atau Administrator yang dapat membuat undangan.');
      }
      const code = String(params.p_invite_code).trim().toUpperCase();
      const cleanPin = String(params.p_verification_pin ?? '').replace(/\s+/g, '');
      const pinHash = cleanPin ? await sha256Hex(`${code}:${cleanPin}`) : null;
      const expiresAt = new Date(
        Date.now() + Number(params.p_expires_hours || 24) * 3_600_000,
      ).toISOString();
      const existingMem = this.members.get(`${bizId}:${String(params.p_target_member_id)}`);
      const targetEmail = String(params.p_target_email || '').trim().toLowerCase();
      this.members.set(`${bizId}:${String(params.p_target_member_id)}`, {
        business_id: bizId,
        member_id: String(params.p_target_member_id),
        user_id: String(params.p_target_user_id),
        full_name: String(params.p_target_name),
        username: String(params.p_target_username || ''),
        email: targetEmail,
        email_verified_at: existingMem?.email === targetEmail ? existingMem.email_verified_at : null,
        email_notifications_enabled: existingMem?.email_notifications_enabled ?? true,
        totp_enabled: existingMem?.totp_enabled ?? false,
        phone: String(params.p_target_phone || ''),
        job_title: String(params.p_target_job_title || 'Anggota'),
        role_code: params.p_target_role as RoleCode,
        is_active: true,
      });
      this.invites.set(code, {
        invite_code: code,
        business_id: bizId,
        target_user_id: String(params.p_target_user_id),
        target_member_id: String(params.p_target_member_id),
        target_name: String(params.p_target_name),
        target_username: String(params.p_target_username || ''),
        target_email: targetEmail,
        target_phone: String(params.p_target_phone || ''),
        target_job_title: String(params.p_target_job_title || 'Anggota'),
        target_role: params.p_target_role as RoleCode,
        verification_pin_hash: pinHash,
        failed_attempts: 0,
        max_failed_attempts: 5,
        locked_at: null,
        expires_at: expiresAt,
        max_uses: Number(params.p_max_uses || 1),
        used_count: 0,
        is_revoked: false,
        created_at: new Date().toISOString(),
      });
      return {
        ok: true,
        invite_code: code,
        requires_pin: Boolean(pinHash),
        expires_at: expiresAt,
      } as TResult;
    }

    if (rpcName === 'tf_preview_invite') {
      const code = String(params.p_invite_code ?? '').trim().toUpperCase();
      const inv = this.invites.get(code);
      if (!inv) {
        return {
          ok: false,
          error_code: 'NOT_FOUND',
          message: 'Kode undangan tidak ditemukan. Periksa kembali penulisan kode.',
        } as TResult;
      }
      if (inv.locked_at) {
        return {
          ok: false,
          error_code: 'INVITE_LOCKED',
          message:
            'Kode undangan ini dikunci otomatis karena terlalu banyak percobaan PIN salah. Minta kode baru kepada Owner.',
        } as TResult;
      }
      if (inv.is_revoked) {
        return {
          ok: false,
          error_code: 'REVOKED',
          message: 'Kode undangan ini sudah dibatalkan oleh Owner.',
        } as TResult;
      }
      if (new Date(inv.expires_at).getTime() < Date.now()) {
        return {
          ok: false,
          error_code: 'EXPIRED',
          message: 'Kode undangan sudah kedaluwarsa. Minta kode baru kepada Owner.',
        } as TResult;
      }
      if (inv.used_count >= inv.max_uses) {
        return {
          ok: false,
          error_code: 'EXHAUSTED',
          message: 'Kode undangan ini sudah pernah digunakan. Minta kode baru kepada Owner.',
        } as TResult;
      }
      const ws = this.workspaces.get(inv.business_id);
      if (!ws) {
        return {
          ok: false,
          error_code: 'WORKSPACE_MISSING',
          message: 'Ruang kerja usaha tidak ditemukan.',
        } as TResult;
      }
      const mem = this.members.get(`${inv.business_id}:${inv.target_member_id}`);
      if (mem && !mem.is_active) {
        return {
          ok: false,
          error_code: 'MEMBER_INACTIVE',
          message: 'Akun anggota ini sedang dinonaktifkan oleh Owner.',
        } as TResult;
      }
      const rawEmail = (mem?.email || inv.target_email || '').trim().toLowerCase();
      return {
        ok: true,
        invite_code: inv.invite_code,
        business_name: ws.business_name,
        target_name: mem?.full_name ?? inv.target_name,
        target_username: mem?.username || inv.target_username,
        target_role: mem?.role_code ?? inv.target_role,
        has_email: rawEmail.length > 0,
        target_email_masked: this.maskEmail(rawEmail),
        requires_pin: Boolean(inv.verification_pin_hash),
        expires_at: inv.expires_at,
        remaining_attempts: Math.max(0, inv.max_failed_attempts - inv.failed_attempts),
      } as TResult;
    }

    if (rpcName === 'tf_redeem_invite') {
      const code = String(params.p_invite_code ?? '').trim().toUpperCase();
      const inv = this.invites.get(code);
      if (!inv) {
        return {
          ok: false,
          error_code: 'NOT_FOUND',
          message: 'Kode undangan tidak ditemukan. Periksa kembali penulisan kode.',
        } as TResult;
      }
      if (inv.locked_at) {
        return {
          ok: false,
          error_code: 'INVITE_LOCKED',
          remaining_attempts: 0,
          message:
            'Kode undangan ini telah dikunci permanen karena 5x percobaan PIN salah. Minta Owner menerbitkan kode baru.',
        } as TResult;
      }
      if (inv.is_revoked) {
        return {
          ok: false,
          error_code: 'REVOKED',
          message: 'Kode undangan ini sudah dibatalkan oleh Owner.',
        } as TResult;
      }
      if (new Date(inv.expires_at).getTime() < Date.now()) {
        return {
          ok: false,
          error_code: 'EXPIRED',
          message: 'Kode undangan sudah kedaluwarsa. Minta kode baru kepada Owner.',
        } as TResult;
      }
      if (inv.used_count >= inv.max_uses) {
        return {
          ok: false,
          error_code: 'EXHAUSTED',
          message: 'Kode undangan ini sudah pernah digunakan. Minta kode baru kepada Owner.',
        } as TResult;
      }
      if (inv.verification_pin_hash) {
        const cleanPin = String(params.p_verification_pin ?? '').replace(/\s+/g, '');
        const candidateHash = cleanPin ? await sha256Hex(`${inv.invite_code}:${cleanPin}`) : '';
        if (!cleanPin || candidateHash !== inv.verification_pin_hash) {
          inv.failed_attempts += 1;
          if (inv.failed_attempts >= inv.max_failed_attempts) {
            inv.is_revoked = true;
            inv.locked_at = new Date().toISOString();
            return {
              ok: false,
              error_code: 'INVITE_LOCKED',
              remaining_attempts: 0,
              message:
                'PIN verifikasi salah terlalu banyak (5x). Demi keamanan data usaha, kode undangan ini langsung dikunci permanen — minta Owner membuat kode baru.',
            } as TResult;
          }
          const remaining = inv.max_failed_attempts - inv.failed_attempts;
          return {
            ok: false,
            error_code: 'INVALID_PIN',
            remaining_attempts: remaining,
            message: `PIN verifikasi 6 angka salah. Sisa percobaan: ${remaining} kali sebelum kode dikunci otomatis.`,
          } as TResult;
        }
      }
      const ws = this.workspaces.get(inv.business_id);
      if (!ws) {
        return {
          ok: false,
          error_code: 'WORKSPACE_MISSING',
          message: 'Ruang kerja usaha tidak ditemukan di server.',
        } as TResult;
      }
      const mem = this.members.get(`${inv.business_id}:${inv.target_member_id}`);
      if (mem && !mem.is_active) {
        return {
          ok: false,
          error_code: 'MEMBER_INACTIVE',
          message: 'Akun anggota ini sedang dinonaktifkan oleh Owner.',
        } as TResult;
      }
      const effectiveRole = mem?.role_code ?? inv.target_role;
      const finalEmail = (
        mem?.email ||
        inv.target_email ||
        String(params.p_member_email || '')
      )
        .trim()
        .toLowerCase();
      if (mem && !mem.email && finalEmail) {
        mem.email = finalEmail;
      }
      const now = new Date().toISOString();
      this.devices.set(`${inv.business_id}:${String(params.p_device_id)}`, {
        business_id: inv.business_id,
        device_id: String(params.p_device_id),
        device_name: String(params.p_device_name || 'Staff Device'),
        platform: String(params.p_platform || 'web'),
        user_id: inv.target_user_id,
        member_id: inv.target_member_id,
        role_code: effectiveRole,
        session_token_hash: await sha256Hex(String(params.p_new_session_token)),
        is_revoked: false,
        last_sync_at: now,
        created_at: now,
      });
      inv.used_count += 1;
      return {
        ok: true,
        workspace: ws,
        member: {
          user_id: inv.target_user_id,
          member_id: inv.target_member_id,
          full_name: mem?.full_name ?? inv.target_name,
          username: mem?.username || inv.target_username,
          email: finalEmail,
          email_verified_at: mem?.email_verified_at ?? null,
          email_notifications_enabled: mem?.email_notifications_enabled ?? true,
          phone: mem?.phone ?? inv.target_phone,
          job_title: mem?.job_title ?? inv.target_job_title,
          role_code: effectiveRole,
        },
      } as TResult;
    }

    if (rpcName === 'tf_push_changes') {
      const bizId = String(params.p_business_id);
      const dev = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!dev) throw new Error('Sesi sinkronisasi tidak ditemukan.');
      const mem = this.members.get(`${bizId}:${dev.member_id}`);
      const effectiveRole = mem?.role_code ?? dev.role_code;
      if (dev.is_revoked || (mem && !mem.is_active)) {
        return {
          ok: false,
          is_revoked: true,
          server_role: effectiveRole,
          accepted: 0,
          rejected: [],
          latest_seq: this.seq,
        } as TResult;
      }

      const changes = (params.p_changes as Array<{
        table_name: TableName;
        record_id: string;
        payload: Record<string, unknown>;
        version: number;
        updated_at: string;
        deleted_at: string | null;
      }>) ?? [];
      let accepted = 0;
      const rejected: Array<{ table_name: string; record_id: string; reason: string }> = [];

      for (const c of changes) {
        if (c.table_name === 'businesses' ? c.record_id !== bizId : c.payload.business_id !== bizId) {
          rejected.push({ table_name: c.table_name, record_id: c.record_id, reason: 'tenant_isolation' });
          continue;
        }
        if (!roleCanWriteSyncedTable(effectiveRole, c.table_name)) {
          rejected.push({ table_name: c.table_name, record_id: c.record_id, reason: 'role_denied' });
          continue;
        }
        this.seq += 1;
        this.records.set(`${bizId}:${c.table_name}:${c.record_id}`, {
          business_id: bizId,
          table_name: c.table_name,
          record_id: c.record_id,
          payload: c.payload,
          version: c.version,
          updated_at: c.updated_at,
          deleted_at: c.deleted_at,
          sync_seq: this.seq,
        });
        accepted += 1;
      }

      return {
        ok: true,
        is_revoked: false,
        server_role: effectiveRole,
        accepted,
        rejected,
        latest_seq: this.seq,
      } as TResult;
    }

    if (rpcName === 'tf_pull_changes') {
      const bizId = String(params.p_business_id);
      const dev = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!dev) throw new Error('Sesi sinkronisasi tidak ditemukan.');
      const mem = this.members.get(`${bizId}:${dev.member_id}`);
      const effectiveRole = mem?.role_code ?? dev.role_code;
      const sinceSeq = Number(params.p_since_seq || 0);
      if (dev.is_revoked || (mem && !mem.is_active)) {
        return {
          ok: false,
          is_revoked: true,
          server_role: effectiveRole,
          records: [],
          latest_seq: sinceSeq,
          has_more: false,
        } as TResult;
      }

      const matching = Array.from(this.records.values())
        .filter((r) => r.business_id === bizId && r.sync_seq > sinceSeq)
        .sort((a, b) => a.sync_seq - b.sync_seq);
      const latestSeq = matching.length > 0 ? matching[matching.length - 1].sync_seq : sinceSeq;

      return {
        ok: true,
        is_revoked: false,
        server_role: effectiveRole,
        workspace: this.workspaces.get(bizId),
        records: matching,
        latest_seq: latestSeq,
        has_more: false,
      } as TResult;
    }

    if (rpcName === 'tf_owner_overview') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked || !['owner', 'administrator'].includes(caller.role_code)) {
        throw new Error('Hanya Owner atau Administrator.');
      }
      const devices = Array.from(this.devices.values())
        .filter((d) => d.business_id === bizId)
        .map((d) => {
          const m = this.members.get(`${bizId}:${d.member_id}`);
          return {
            ...d,
            member_name: m?.full_name ?? d.device_name,
            role_code: m?.role_code ?? d.role_code,
          };
        });
      const invites = Array.from(this.invites.values())
        .filter((i) => i.business_id === bizId)
        .map((i) => ({
          ...i,
          requires_pin: Boolean(i.verification_pin_hash),
        }));
      return { ok: true, devices, invites } as TResult;
    }

    if (rpcName === 'tf_owner_revoke_device') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked || caller.role_code !== 'owner') {
        throw new Error('Hanya Owner yang berhak mencabut perangkat.');
      }
      const target = this.devices.get(`${bizId}:${String(params.p_target_device_id)}`);
      if (target) target.is_revoked = true;
      return { ok: true } as TResult;
    }

    if (rpcName === 'tf_owner_update_member_access') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked || caller.role_code !== 'owner') {
        throw new Error('Hanya Owner yang dapat mengubah akses anggota.');
      }
      const memberId = String(params.p_target_member_id);
      const m = this.members.get(`${bizId}:${memberId}`);
      if (m) {
        m.role_code = params.p_new_role as RoleCode;
        m.is_active = Boolean(params.p_is_active);
      }
      for (const d of this.devices.values()) {
        if (d.business_id === bizId && d.member_id === memberId) {
          d.role_code = params.p_new_role as RoleCode;
          if (!params.p_is_active) d.is_revoked = true;
        }
      }
      return { ok: true } as TResult;
    }

    if (rpcName === 'tf_owner_revoke_invite') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked || !['owner', 'administrator'].includes(caller.role_code)) {
        throw new Error('Akses ditolak.');
      }
      const inv = this.invites.get(String(params.p_invite_code).toUpperCase());
      if (inv && inv.business_id === bizId) inv.is_revoked = true;
      return { ok: true } as TResult;
    }

    if (rpcName === 'tf_update_my_email_prefs') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked) {
        throw new Error('Sesi sinkronisasi tidak valid.');
      }
      const mem = this.members.get(`${bizId}:${caller.member_id}`);
      if (!mem || !mem.is_active) {
        throw new Error('Anggota nonaktif.');
      }
      const cleanEmail = String(params.p_email ?? '').trim().toLowerCase();
      if (cleanEmail) {
        const changed = mem.email !== cleanEmail;
        mem.email = cleanEmail;
        mem.email_verified_at = changed
          ? (params.p_email_verified_at ? String(params.p_email_verified_at) : null)
          : (params.p_email_verified_at ? String(params.p_email_verified_at) : mem.email_verified_at);
      } else if (params.p_email_verified_at) {
        mem.email_verified_at = String(params.p_email_verified_at);
      }
      if (params.p_email_notifications_enabled !== null && params.p_email_notifications_enabled !== undefined) {
        mem.email_notifications_enabled = Boolean(params.p_email_notifications_enabled);
      }
      if (params.p_totp_enabled !== null && params.p_totp_enabled !== undefined) {
        mem.totp_enabled = Boolean(params.p_totp_enabled);
      }
      // Mirror safe fields ONLY (never role_code!) to business_members sync record
      const recKey = `${bizId}:business_members:${caller.member_id}`;
      const existingRec = this.records.get(recKey);
      if (existingRec) {
        this.seq += 1;
        const now = new Date().toISOString();
        this.records.set(recKey, {
          ...existingRec,
          payload: {
            ...existingRec.payload,
            email: mem.email,
            email_verified_at: mem.email_verified_at,
            email_notifications_enabled: mem.email_notifications_enabled,
            updated_at: now,
            version: existingRec.version + 1,
          },
          version: existingRec.version + 1,
          updated_at: now,
          sync_seq: this.seq,
        });
      }
      return {
        ok: true,
        member_id: caller.member_id,
        email: mem.email,
        email_verified_at: mem.email_verified_at,
        email_notifications_enabled: mem.email_notifications_enabled,
        totp_enabled: mem.totp_enabled,
      } as TResult;
    }

    if (rpcName === 'tf_enqueue_push_reminder') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked) {
        throw new Error('Sesi sinkronisasi tidak valid.');
      }
      const mem = this.members.get(`${bizId}:${caller.member_id}`);
      const effectiveRole = mem?.role_code ?? caller.role_code;
      const sourceKey = String(params.p_source_key ?? '').trim();
      const targetMemberId = params.p_target_member_id ? String(params.p_target_member_id) : null;
      const isSelfTest = sourceKey.startsWith('email_test:') && targetMemberId === caller.member_id;
      if (effectiveRole === 'viewer' && !isSelfTest) {
        throw new Error('Peran Viewer hanya memiliki akses baca.');
      }
      this.queuedNotifications.push({
        business_id: bizId,
        source_key: sourceKey,
        target_member_id: targetMemberId,
        title: String(params.p_title ?? ''),
        body: String(params.p_body ?? ''),
        route: String(params.p_route ?? 'calendar'),
        send_email: params.p_send_email !== false,
        scheduled_for: String(params.p_scheduled_for ?? new Date().toISOString()),
      });
      return { ok: true, source_key: sourceKey } as TResult;
    }

    if (rpcName === 'tf_cancel_push_reminder') {
      return { ok: true, source_key: String(params.p_source_key ?? '') } as TResult;
    }

    if (rpcName === 'tf_list_push_status') {
      const bizId = String(params.p_business_id);
      const caller = this.findDeviceByToken(bizId, await sha256Hex(String(params.p_session_token)));
      if (!caller || caller.is_revoked) {
        throw new Error('Sesi sinkronisasi tidak valid.');
      }
      const mem = this.members.get(`${bizId}:${caller.member_id}`);
      const pending = this.queuedNotifications.filter((q) => q.business_id === bizId).length;
      return {
        ok: true,
        active_subscriptions: 0,
        pending_pushes: pending,
        member_email: mem?.email ?? '',
        email_verified: Boolean(mem?.email_verified_at),
        email_notifications_enabled: mem?.email_notifications_enabled ?? true,
      } as TResult;
    }

    throw new Error(`Unknown RPC: ${rpcName}`);
  }
}

describe('Online Multi-Device Team Sync via Supabase (Hybrid Offline-First + Owner Full Control)', () => {
  it('blocks sb_secret_* and legacy service_role JWT keys from being configured in client browser', () => {
    expect(() =>
      validateSupabaseEndpointConfig(
        'https://demo.supabase.co',
        'sb_secret_super_dangerous_server_key_1234567890',
      ),
    ).toThrow(IntegrityError);

    // Fake JWT whose payload is {"role":"service_role"}
    const fakeServiceJwt = `eyJhbGciOiJIUzI1NiJ9.${btoa('{"role":"service_role"}')}.signature1234567890`;
    expect(() =>
      validateSupabaseEndpointConfig('https://demo.supabase.co', fakeServiceJwt),
    ).toThrow(IntegrityError);

    // Modern publishable key succeeds
    const valid = validateSupabaseEndpointConfig(
      'https://demo.supabase.co/',
      'sb_publishable_safe_public_key_1234567890',
    );
    expect(valid.supabaseUrl).toBe('https://demo.supabase.co');
  });

  it('connects Owner & Staff on separate devices, syncs tasks two-way, enforces server RBAC, propagates role changes, and enforces Owner remote kill-switch', async () => {
    const mockSupabase = new InMemorySupabaseRpcServer();
    const SUPA_URL = 'https://taskflow-umkm.supabase.co';
    const SUPA_KEY = 'sb_publishable_demo_public_key_abcdef1234567890';

    // 1. OWNER DEVICE (Laptop Owner)
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const ownerApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_sync_owner_${generateUuid()}`),
      syncTransport: mockSupabase,
    });
    const regOwner = await ownerApp.auth.registerOwnerAndBusiness({
      fullName: 'Pak Budi Owner',
      username: 'budi.owner',
      email: 'budi@kopilosari.id',
      phone: '081234',
      password: 'Password123',
      businessName: 'Kopi Losari Pusat',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });
    const ownerCtx = ownerApp.auth.toAuthContext(regOwner.session);

    // Owner configures Supabase, tests ping, and activates online workspace sync
    await ownerApp.cloudSync.saveConfig(ownerCtx, {
      supabaseUrl: SUPA_URL,
      supabaseKey: SUPA_KEY,
    });
    const ping = await ownerApp.cloudSync.testConnection();
    expect(ping.ok).toBe(true);

    // Owner creates a task & adds a Staff member
    const ownerTask = await ownerApp.tasks.createTask(ownerCtx, {
      title: 'Cek stok biji kopi Arabika pagi',
      priority: 'high',
      status: 'todo',
    });
    const staffMember = await ownerApp.team.addMember(ownerCtx, {
      full_name: 'Siti Kasir',
      job_title: 'Kasir Shift Pagi',
      phone: '08222',
      email: 'siti@kopilosari.id',
      role_code: 'staff',
      username: 'siti.kasir',
    });

    const enabled = await ownerApp.cloudSync.enableWorkspaceSync(ownerCtx);
    expect(enabled.binding.role).toBe('owner');
    expect(enabled.syncResult.pushedCount).toBeGreaterThan(5);

    // Owner generates a short verification code (XXXX-XXXX) + separate 6-digit PIN for Siti Kasir
    const invite = await ownerApp.cloudSync.createTeamInvite(ownerCtx, staffMember.id, {
      appOrigin: 'https://taskflow-umkm.vercel.app',
    });
    expect(invite.inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(invite.verificationPin).toMatch(/^\d{6}$/);
    expect(invite.verificationPinFormatted).toMatch(/^\d{3} \d{3}$/);
    expect(invite.expiresHours).toBe(24);
    expect(invite.inviteToken.startsWith('TFJOIN:')).toBe(true);
    // PIN must NEVER be embedded in URL, TFJOIN token, or default safe WhatsApp message!
    expect(invite.joinUrl).not.toContain(invite.verificationPin);
    expect(invite.inviteToken).not.toContain(invite.verificationPin);
    expect(invite.whatsappMessage).not.toContain(invite.verificationPin);
    expect(invite.whatsappMessageWithPin).toContain(invite.verificationPinFormatted);
    const decodedInv = decodeTeamInviteToken(invite.inviteToken);
    expect(decodedInv?.role).toBe('staff');
    expect(decodedInv?.business_name).toBe('Kopi Losari Pusat');
    expect(decodedInv?.requires_pin).toBe(true);

    // 2. STAFF DEVICE (Completely separate phone / fresh IndexedDB!)
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const staffApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_sync_staff_${generateUuid()}`),
      syncTransport: mockSupabase,
    });

    // Safe server preview confirms business name & role before joining
    const preview = await staffApp.cloudSync.previewTeamInvite(invite.inviteToken);
    expect(preview.inviteCode).toBe(invite.inviteCode);
    expect(preview.businessName).toBe('Kopi Losari Pusat');
    expect(preview.memberName).toBe('Siti Kasir');
    expect(preview.role).toBe('staff');
    expect(preview.requiresPin).toBe(true);
    expect(preview.remainingAttempts).toBe(5);

    const joined = await staffApp.cloudSync.joinTeamWithInvite({
      inviteInput: invite.inviteToken,
      verificationPin: invite.verificationPinFormatted, // accepts spaced "123 456"
      username: 'siti.kasir',
      password: 'PasswordSiti123',
    });
    expect(joined.role).toBe('staff');
    expect(joined.businessName).toBe('Kopi Losari Pusat');
    expect(joined.pulledCount).toBeGreaterThan(5);

    const staffCtx = staffApp.auth.toAuthContext(joined.session);

    // Staff IMMEDIATELY sees Owner's task locally (even offline!)
    const staffTasks = await staffApp.tasks.listTasks(staffCtx);
    expect(staffTasks.some((t) => t.id === ownerTask.id && t.title === ownerTask.title)).toBe(true);

    // Staff CANNOT enable workspace ownership or revoke devices (Owner-only!)
    await expect(staffApp.cloudSync.enableWorkspaceSync(staffCtx)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(staffApp.cloudSync.revokeDevice(staffCtx, enabled.binding.deviceId)).rejects.toThrow(
      PermissionDeniedError,
    );

    // Staff creates an operational task on their phone and syncs to Supabase
    const staffTask = await staffApp.tasks.createTask(staffCtx, {
      title: 'Siapkan pesanan 15 cup Kopi Susu',
      priority: 'urgent',
      status: 'in_progress',
    });
    const staffPush = await staffApp.cloudSync.syncNow(staffCtx);
    expect(staffPush.pushedCount).toBeGreaterThanOrEqual(1);

    // Even if a malicious client tried calling tf_push_changes directly as Staff to overwrite `businesses`, PostgreSQL RPC rejects it!
    const staffBinding = await staffApp.cloudSync.getWorkspaceBinding(staffCtx.businessId);
    const maliciousPush = await mockSupabase.callRpc<{
      accepted: number;
      rejected: Array<{ table_name: string; reason: string }>;
    }>({ supabaseUrl: SUPA_URL, supabaseKey: SUPA_KEY }, 'tf_push_changes', {
      p_business_id: staffCtx.businessId,
      p_session_token: staffBinding!.sessionToken,
      p_changes: [
        {
          table_name: 'businesses',
          record_id: staffCtx.businessId,
          payload: { id: staffCtx.businessId, name: 'DIHACK STAFF' },
          version: 99,
          updated_at: new Date().toISOString(),
          deleted_at: null,
        },
      ],
    });
    expect(maliciousPush.accepted).toBe(0);
    expect(maliciousPush.rejected[0]?.reason).toBe('role_denied');

    // 3. OWNER pulls on Laptop -> sees Staff's task automatically!
    const ownerPull = await ownerApp.cloudSync.syncNow(ownerCtx);
    expect(ownerPull.pulledCount).toBeGreaterThanOrEqual(1);
    const ownerTasksAfter = await ownerApp.tasks.listTasks(ownerCtx);
    expect(ownerTasksAfter.some((t) => t.id === staffTask.id && t.title === staffTask.title)).toBe(
      true,
    );

    // 4. OWNER inspects connected devices -> sees BOTH Owner & Staff devices
    const overview = await ownerApp.cloudSync.getOwnerOverview(ownerCtx);
    expect(overview.devices.length).toBe(2);
    const staffDeviceEntry = overview.devices.find((d) => d.member_id === staffMember.id);
    expect(staffDeviceEntry).toBeDefined();
    expect(staffDeviceEntry?.role_code).toBe('staff');

    // 5. OWNER downgrades Staff to `viewer` remotely -> Staff device receives live role downgrade!
    await ownerApp.cloudSync.syncMemberAccessChange(ownerCtx, staffMember.id, 'viewer', true);
    const staffAfterDowngrade = await staffApp.cloudSync.syncNow(staffCtx);
    expect(staffAfterDowngrade.serverRole).toBe('viewer');
    expect(staffAfterDowngrade.roleChanged).toBe(true);
    const updatedStaffSession = await staffApp.auth.getCurrentSession();
    expect(updatedStaffSession?.role).toBe('viewer');

    // 6. OWNER hits Remote Kill-Switch (Revoke Device) -> Staff device is locked out on next sync!
    await ownerApp.cloudSync.revokeDevice(ownerCtx, staffDeviceEntry!.device_id);
    await expect(
      staffApp.cloudSync.syncNow({ ...staffCtx, role: 'viewer' }),
    ).rejects.toThrow(AuthError);
    expect(await staffApp.auth.getCurrentSession()).toBeNull();

    await ownerApp.storage.close();
    await staffApp.storage.close();
  });

  it('enforces 6-digit PIN verification on short XXXX-XXXX code and permanently locks invite after 5 failed attempts', async () => {
    const mockSupabase = new InMemorySupabaseRpcServer();
    const SUPA_URL = 'https://taskflow-security.supabase.co';
    const SUPA_KEY = 'sb_publishable_demo_security_key_1234567890';

    if (typeof localStorage !== 'undefined') localStorage.clear();
    const ownerApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_pin_owner_${generateUuid()}`),
      syncTransport: mockSupabase,
    });
    const regOwner = await ownerApp.auth.registerOwnerAndBusiness({
      fullName: 'Bu Rina Owner',
      username: 'rina.owner',
      email: 'rina@bakulnusantara.id',
      phone: '081111',
      password: 'Password123',
      businessName: 'Bakul Nusantara',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ownerCtx = ownerApp.auth.toAuthContext(regOwner.session);
    await ownerApp.cloudSync.saveConfig(ownerCtx, {
      supabaseUrl: SUPA_URL,
      supabaseKey: SUPA_KEY,
    });
    const supMember = await ownerApp.team.addMember(ownerCtx, {
      full_name: 'Doni Supervisor',
      job_title: 'Supervisor Toko',
      phone: '083333',
      email: 'doni@bakulnusantara.id',
      role_code: 'supervisor',
      username: 'doni.spv',
    });
    await ownerApp.cloudSync.enableWorkspaceSync(ownerCtx);

    // Owner generates short verification code + 6-digit PIN (strict 1-hour expiry)
    const invite = await ownerApp.cloudSync.createTeamInvite(ownerCtx, supMember.id, {
      expiresHours: 1,
      appOrigin: 'https://taskflow-umkm.vercel.app',
    });
    expect(invite.expiresHours).toBe(1);
    expect(invite.inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    // Attacker on another device guesses wrong PINs using lowercase code without hyphen
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const attackerApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_pin_attacker_${generateUuid()}`),
      syncTransport: mockSupabase,
    });

    const wrongPin = invite.verificationPin === '000000' ? '999999' : '000000';
    const compactLowerCode = invite.inviteCode.replace('-', '').toLowerCase();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      let caught: unknown;
      try {
        await attackerApp.cloudSync.joinTeamWithInvite({
          inviteInput: compactLowerCode,
          verificationPin: attempt === 1 ? '' : wrongPin,
          username: 'doni.spv',
          password: 'PasswordDoni123',
          overrideSupabaseUrl: SUPA_URL,
          overrideSupabaseKey: SUPA_KEY,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AuthError);
      const authErr = caught as AuthError;
      expect(authErr.details?.errorCode).toBe('INVALID_PIN');
      expect(authErr.details?.remainingAttempts).toBe(5 - attempt);
    }

    // Preview accurately reports 1 attempt left before permanent lock
    const previewBeforeLock = await attackerApp.cloudSync.previewTeamInvite(compactLowerCode, {
      overrideSupabaseUrl: SUPA_URL,
      overrideSupabaseKey: SUPA_KEY,
    });
    expect(previewBeforeLock.remainingAttempts).toBe(1);

    // 5th wrong PIN permanently locks the invite on the server!
    let fifthErr: unknown;
    try {
      await attackerApp.cloudSync.joinTeamWithInvite({
        inviteInput: invite.inviteCode,
        verificationPin: wrongPin,
        username: 'doni.spv',
        password: 'PasswordDoni123',
        overrideSupabaseUrl: SUPA_URL,
        overrideSupabaseKey: SUPA_KEY,
      });
    } catch (err) {
      fifthErr = err;
    }
    expect(fifthErr).toBeInstanceOf(AuthError);
    expect((fifthErr as AuthError).details?.errorCode).toBe('INVITE_LOCKED');

    // Even supplying the CORRECT PIN on the 6th try MUST fail because the code is permanently locked!
    let sixthErr: unknown;
    try {
      await attackerApp.cloudSync.joinTeamWithInvite({
        inviteInput: invite.inviteCode,
        verificationPin: invite.verificationPin,
        username: 'doni.spv',
        password: 'PasswordDoni123',
        overrideSupabaseUrl: SUPA_URL,
        overrideSupabaseKey: SUPA_KEY,
      });
    } catch (err) {
      sixthErr = err;
    }
    expect(sixthErr).toBeInstanceOf(AuthError);
    expect((sixthErr as AuthError).details?.errorCode).toBe('INVITE_LOCKED');

    // Owner immediately sees locked brute-force status in Overview
    const overviewAfterLock = await ownerApp.cloudSync.getOwnerOverview(ownerCtx);
    const lockedInvite = overviewAfterLock.invites.find((i) => i.invite_code === invite.inviteCode);
    expect(lockedInvite?.failed_attempts).toBe(5);
    expect(lockedInvite?.locked_at).toBeTruthy();
    expect(lockedInvite?.is_revoked).toBe(true);

    // Owner issues a fresh code; legitimate Supervisor joins cleanly using short XXXX-XXXX code + PIN
    const freshInvite = await ownerApp.cloudSync.createTeamInvite(ownerCtx, supMember.id, {
      expiresHours: 24,
    });
    expect(freshInvite.inviteCode).not.toBe(invite.inviteCode);

    if (typeof localStorage !== 'undefined') localStorage.clear();
    const legitApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_pin_legit_${generateUuid()}`),
      syncTransport: mockSupabase,
    });
    const joined = await legitApp.cloudSync.joinTeamWithInvite({
      inviteInput: freshInvite.inviteCode,
      verificationPin: freshInvite.verificationPin,
      username: 'doni.spv',
      password: 'PasswordDoni123',
      overrideSupabaseUrl: SUPA_URL,
      overrideSupabaseKey: SUPA_KEY,
    });
    expect(joined.role).toBe('supervisor');
    expect(joined.businessName).toBe('Bakul Nusantara');

    // Single-use protection: reusing the exact same code + PIN on another device is rejected!
    await expect(
      attackerApp.cloudSync.joinTeamWithInvite({
        inviteInput: freshInvite.inviteCode,
        verificationPin: freshInvite.verificationPin,
        username: 'doni.spv',
        password: 'PasswordDoni123',
        overrideSupabaseUrl: SUPA_URL,
        overrideSupabaseKey: SUPA_KEY,
      }),
    ).rejects.toThrow(AuthError);

    await ownerApp.storage.close();
    await attackerApp.storage.close();
    await legitApp.storage.close();
  });

  it('syncs non-owner email verification to Owner via tf_update_my_email_prefs and queues free ($0) email notifications on task assignment, comments, and self-test', async () => {
    const mockSupabase = new InMemorySupabaseRpcServer();
    const SUPA_URL = 'https://taskflow-free-email.supabase.co';
    const SUPA_KEY = 'sb_publishable_free_email_demo_key_1234567890';

    if (typeof localStorage !== 'undefined') localStorage.clear();
    const ownerApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_email_owner_${generateUuid()}`),
      syncTransport: mockSupabase,
    });
    const regOwner = await ownerApp.auth.registerOwnerAndBusiness({
      fullName: 'Pak Jaya Owner',
      username: 'jaya.owner',
      email: 'jaya@tokojaya.id',
      phone: '0812000',
      password: 'Password123!',
      businessName: 'Toko Jaya Makmur',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ownerCtx = ownerApp.auth.toAuthContext(regOwner.session);
    await ownerApp.cloudSync.saveConfig(ownerCtx, {
      supabaseUrl: SUPA_URL,
      supabaseKey: SUPA_KEY,
    });

    const staffMember = await ownerApp.team.addMember(ownerCtx, {
      full_name: 'Ani Admin',
      job_title: 'Admin Penjualan',
      phone: '0823000',
      email: 'ani.admin@tokojaya.id',
      role_code: 'staff',
      username: 'ani.admin',
    });
    await ownerApp.cloudSync.enableWorkspaceSync(ownerCtx);

    // Invite exposes safe 1-click free mailtoUrl (NEVER contains PIN!)
    const invite = await ownerApp.cloudSync.createTeamInvite(ownerCtx, staffMember.id, {
      appOrigin: 'https://taskflow-umkm.vercel.app',
    });
    expect(invite.memberEmail).toBe('ani.admin@tokojaya.id');
    expect(invite.mailtoUrl).toContain('mailto:ani.admin%40tokojaya.id');
    expect(invite.mailtoUrl).not.toContain(invite.verificationPin);

    // Staff previews & joins on separate device
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const staffApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_email_staff_${generateUuid()}`),
      syncTransport: mockSupabase,
    });

    const preview = await staffApp.cloudSync.previewTeamInvite(invite.inviteCode, {
      overrideSupabaseUrl: SUPA_URL,
      overrideSupabaseKey: SUPA_KEY,
    });
    expect(preview.hasEmail).toBe(true);
    expect(preview.maskedEmail).toBe('an***n@tokojaya.id');

    const joined = await staffApp.cloudSync.joinTeamWithInvite({
      inviteInput: invite.inviteCode,
      verificationPin: invite.verificationPin,
      username: 'ani.admin',
      password: 'AniPassword123!',
      overrideSupabaseUrl: SUPA_URL,
      overrideSupabaseKey: SUPA_KEY,
    });
    expect(joined.email).toBe('ani.admin@tokojaya.id');
    const staffCtx = staffApp.auth.toAuthContext(joined.session);

    // Before verification, queueing test email is safely blocked with clear guidance
    await expect(staffApp.notifications.queueTestEmailNotification(staffCtx)).rejects.toThrow(
      /belum diverifikasi/i,
    );

    // Staff verifies email via Supabase Auth Email OTP (identical to Owner!)
    await staffApp.cloudSync.sendEmailVerificationOtp('ani.admin@tokojaya.id');
    await staffApp.cloudSync.verifyEmailVerificationOtp({
      email: 'ani.admin@tokojaya.id',
      otpCode: '654321',
      userId: staffCtx.userId,
      ctx: staffCtx,
    });

    // Staff queues free ($0) test email notification successfully after verification
    const testMail = await staffApp.notifications.queueTestEmailNotification(staffCtx);
    expect(testMail.queued).toBe(true);
    expect(testMail.recipientEmail).toBe('ani.admin@tokojaya.id');
    expect(
      mockSupabase.queuedNotifications.some(
        (n) =>
          n.source_key.startsWith('email_test:') &&
          n.target_member_id === staffMember.id &&
          n.send_email === true,
      ),
    ).toBe(true);

    // Owner pulls -> immediately sees Staff's verified email badge on TeamPage!
    await ownerApp.cloudSync.syncNow(ownerCtx);
    const ownerSummaries = await ownerApp.team.getWorkloadSummaries(ownerCtx);
    const aniSummary = ownerSummaries.find((s) => s.member.id === staffMember.id);
    expect(aniSummary?.emailVerifiedAt).not.toBeNull();
    expect(aniSummary?.member.role_code).toBe('staff'); // Role untouched (no privilege escalation)

    // Owner assigns a task & leaves a message comment -> both queue free email notifications for Ani!
    const assignedTask = await ownerApp.tasks.createTask(ownerCtx, {
      title: 'Kirim invoice pelanggan VIP',
      priority: 'high',
      status: 'todo',
      assignee_member_id: staffMember.id,
    });
    await ownerApp.tasks.addComment(ownerCtx, assignedTask.id, 'Tolong kirim sebelum jam 15.00 WITA.');

    expect(
      mockSupabase.queuedNotifications.some(
        (n) =>
          n.source_key.startsWith(`task_assign:${assignedTask.id}:`) &&
          n.target_member_id === staffMember.id &&
          n.send_email === true,
      ),
    ).toBe(true);
    expect(
      mockSupabase.queuedNotifications.some(
        (n) =>
          n.source_key.startsWith('task_comment:') &&
          n.target_member_id === staffMember.id &&
          n.body.includes('Tolong kirim sebelum jam 15.00 WITA.') &&
          n.send_email === true,
      ),
    ).toBe(true);

    await ownerApp.storage.close();
    await staffApp.storage.close();
  });
});


