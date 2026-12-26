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
      phone: string;
      job_title: string;
      role_code: RoleCode;
      is_active: boolean;
    }
  >();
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
        email: String(params.p_owner_email || ''),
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
      const code = String(params.p_invite_code).toUpperCase();
      const expiresAt = new Date(
        Date.now() + Number(params.p_expires_hours || 72) * 3_600_000,
      ).toISOString();
      this.members.set(`${bizId}:${String(params.p_target_member_id)}`, {
        business_id: bizId,
        member_id: String(params.p_target_member_id),
        user_id: String(params.p_target_user_id),
        full_name: String(params.p_target_name),
        username: String(params.p_target_username || ''),
        email: String(params.p_target_email || ''),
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
        target_email: String(params.p_target_email || ''),
        target_phone: String(params.p_target_phone || ''),
        target_job_title: String(params.p_target_job_title || 'Anggota'),
        target_role: params.p_target_role as RoleCode,
        expires_at: expiresAt,
        max_uses: Number(params.p_max_uses || 1),
        used_count: 0,
        is_revoked: false,
        created_at: new Date().toISOString(),
      });
      return { ok: true, invite_code: code, expires_at: expiresAt } as TResult;
    }

    if (rpcName === 'tf_redeem_invite') {
      const code = String(params.p_invite_code).trim().toUpperCase();
      const inv = this.invites.get(code);
      if (!inv || inv.is_revoked || inv.used_count >= inv.max_uses) {
        throw new Error('Kode undangan tidak valid, sudah terpakai, atau dibatalkan Owner.');
      }
      const ws = this.workspaces.get(inv.business_id);
      if (!ws) throw new Error('Workspace tidak ditemukan.');
      const mem = this.members.get(`${inv.business_id}:${inv.target_member_id}`);
      if (mem && !mem.is_active) throw new Error('Anggota dinonaktifkan oleh Owner.');
      const effectiveRole = mem?.role_code ?? inv.target_role;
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
          email: mem?.email ?? inv.target_email,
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
      const invites = Array.from(this.invites.values()).filter((i) => i.business_id === bizId);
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

    // Owner generates a role-bound invite token (TFJOIN:...) for Siti Kasir
    const invite = await ownerApp.cloudSync.createTeamInvite(ownerCtx, staffMember.id, {
      appOrigin: 'https://taskflow-umkm.vercel.app',
    });
    expect(invite.inviteToken.startsWith('TFJOIN:')).toBe(true);
    expect(invite.joinUrl).toContain('https://taskflow-umkm.vercel.app/?join=TFJOIN');
    const decodedInv = decodeTeamInviteToken(invite.whatsappMessage);
    expect(decodedInv?.role).toBe('staff');
    expect(decodedInv?.business_name).toBe('Kopi Losari Pusat');

    // 2. STAFF DEVICE (Completely separate phone / fresh IndexedDB!)
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const staffApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_sync_staff_${generateUuid()}`),
      syncTransport: mockSupabase,
    });
    const joined = await staffApp.cloudSync.joinTeamWithInvite({
      inviteInput: invite.inviteToken,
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
});
