import type {
  BaseEntity,
  Business,
  BusinessMember,
  RoleCode,
  TableName,
  TableRecordMap,
} from '@/domain/entities/types';
import {
  AuthError,
  IntegrityError,
  PermissionDeniedError,
  ValidationError,
} from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hashSecret,
  randomBytes,
} from '@/infrastructure/crypto/crypto.service';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import {
  SupabaseRpcTransport,
  validateSupabaseEndpointConfig,
  type CloudSyncTransport,
  type SupabaseEndpointConfig,
} from '@/infrastructure/sync/supabase-sync.client';
import { nowIso } from '@/presentation/lib/utils';
import type { ActiveSession, AuthService } from './auth.service';
import type { LicenseService } from './license.service';
import type { SeedService } from './seed.service';

const CLOUD_SYNC_CONFIG_KEY = 'cloud_sync_config_v1';
const CLOUD_SYNC_BINDINGS_KEY = 'cloud_sync_bindings_v1';

/**
 * All business-scoped tables synchronized across team devices.
 * Note: local credentials (`users` password/PIN hashes), `app_settings`, `backup_history`,
 * `import_history`, `schema_migrations`, and local device activations stay strictly local per device.
 */
export const SYNCABLE_BUSINESS_TABLES: readonly TableName[] = [
  'businesses',
  'business_settings',
  'business_members',
  'tasks',
  'task_checklists',
  'task_comments',
  'task_attachments',
  'task_labels',
  'projects',
  'project_members',
  'calendars',
  'events',
  'reminders',
  'recurring_schedules',
  'notes',
  'sop_documents',
  'sop_steps',
  'automation_rules',
  'automation_triggers',
  'automation_conditions',
  'automation_actions',
  'automation_logs',
  'customers',
  'customer_interactions',
  'follow_ups',
  'sales_orders',
  'sales_order_items',
  'sales_activities',
  'products',
  'product_categories',
  'stock_movements',
  'stock_alerts',
  'suppliers',
  'purchase_requests',
  'purchase_orders',
  'goods_receipts',
  'cash_accounts',
  'financial_transactions',
  'expense_categories',
  'budgets',
  'audit_logs',
] as const;

const STAFF_WRITABLE_TABLES = new Set<TableName>([
  'tasks',
  'task_checklists',
  'task_comments',
  'task_attachments',
  'task_labels',
  'events',
  'reminders',
  'notes',
  'customers',
  'customer_interactions',
  'follow_ups',
  'sales_orders',
  'sales_order_items',
  'sales_activities',
  'stock_movements',
  'stock_alerts',
  'goods_receipts',
  'audit_logs',
]);

/**
 * Mirrors server-side PostgreSQL `tf_role_can_write_table(role, table)`.
 */
export function roleCanWriteSyncedTable(role: RoleCode, table: TableName): boolean {
  if (!SYNCABLE_BUSINESS_TABLES.includes(table)) return false;
  if (role === 'owner') return true;
  if (role === 'administrator') return table !== 'businesses';
  if (role === 'supervisor') {
    return table !== 'businesses' && table !== 'business_settings' && table !== 'business_members';
  }
  if (role === 'staff') return STAFF_WRITABLE_TABLES.has(table);
  return false; // viewer = read-only
}

export interface CloudSyncConfig {
  supabaseUrl: string;
  supabaseKey: string;
  autoSyncEnabled: boolean;
  source: 'vercel_env' | 'custom_settings' | 'unconfigured';
}

export interface WorkspaceSyncBinding {
  businessId: string;
  businessName: string;
  role: RoleCode;
  memberId: string;
  userId: string;
  deviceId: string;
  sessionToken: string;
  lastPulledSeq: number;
  lastSyncedAt: string | null;
  syncedVersions: Record<string, string>; // key: `${table}:${id}` -> `${version}:${updated_at}`
  isRevoked: boolean;
}

export interface TeamInviteTokenPayload {
  v: 1;
  code: string;
  business_name: string;
  member_name: string;
  role: RoleCode;
  username?: string;
  requires_pin?: boolean;
  expires_at: string;
  /** Optional BYO Supabase endpoint so invited staff connects with 1 click even without Vercel env vars */
  supabase_url?: string;
  supabase_key?: string;
}

export interface CreatedTeamInvite {
  inviteCode: string; // Ringkas: XXXX-XXXX
  verificationPin: string; // 6 angka rahasia (TIDAK pernah ditaruh di URL)
  verificationPinFormatted: string; // e.g. "482 916"
  inviteToken: string; // TFJOIN:... (kompatibilitas & mode BYO)
  joinUrl: string;
  mailtoUrl: string; // Tautan email gratis 1-klik (mailto:, TANPA PIN)
  whatsappMessage: string; // Pesan WA aman (Kode + Link, PIN kirim terpisah)
  whatsappMessageWithPin: string; // Pesan WA lengkap (Kode + PIN + Link)
  expiresAt: string;
  expiresHours: number;
  memberId: string;
  memberName: string;
  memberEmail: string;
  role: RoleCode;
}

export interface TeamInvitePreview {
  inviteCode: string;
  businessName: string;
  memberName: string;
  username: string;
  role: RoleCode;
  hasEmail: boolean;
  maskedEmail: string;
  requiresPin: boolean;
  expiresAt: string;
  remainingAttempts: number;
}

export interface CloudConnectedDevice {
  device_id: string;
  device_name: string;
  platform: string;
  user_id: string;
  member_id: string;
  member_name: string;
  role_code: RoleCode;
  is_revoked: boolean;
  last_sync_at: string | null;
  created_at: string;
}

export interface CloudTeamInviteRecord {
  invite_code: string;
  target_member_id: string;
  target_name: string;
  target_role: RoleCode;
  expires_at: string;
  max_uses: number;
  used_count: number;
  is_revoked: boolean;
  requires_pin?: boolean;
  failed_attempts?: number;
  max_failed_attempts?: number;
  locked_at?: string | null;
  created_at: string;
}

export interface SyncRunResult {
  pulledCount: number;
  pushedCount: number;
  rejectedCount: number;
  latestSeq: number;
  serverRole: RoleCode;
  roleChanged: boolean;
  syncedAt: string;
}

interface RemoteSyncRecord {
  table_name: TableName;
  record_id: string;
  payload: Record<string, unknown>;
  version: number;
  updated_at: string;
  deleted_at: string | null;
  sync_seq: number;
}

function getEnvSupabaseConfig(): { supabaseUrl: string; supabaseKey: string } | null {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    const url = (env.VITE_SUPABASE_URL ?? '').trim();
    const key = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? '').trim();
    if (url && key) {
      return { supabaseUrl: url.replace(/\/+$/, ''), supabaseKey: key };
    }
  } catch {
    // Ignore when import.meta.env unavailable
  }
  return null;
}

export function encodeTeamInviteToken(payload: TeamInviteTokenPayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return `TFJOIN:${bytesToBase64(bytes)}`;
}

export function decodeTeamInviteToken(raw: string): TeamInviteTokenPayload | null {
  try {
    const match = raw.trim().match(/TFJOIN:([A-Za-z0-9+/=_-]+)/);
    if (!match) return null;
    const bytes = base64ToBytes(match[1]);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as TeamInviteTokenPayload;
    if (!parsed || typeof parsed.code !== 'string' || !parsed.code.trim()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Extracts and normalizes a team invite code from:
 *  - Short 8-char code: "K7M4-9P2X" or "k7m49p2x" -> "K7M4-9P2X"
 *  - Legacy code: "INV-XXXX-XXXX-XXXX"
 *  - Token string: "TFJOIN:..."
 *  - Pasted WhatsApp message containing either format
 */
export function normalizeInviteCodeInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const decoded = decodeTeamInviteToken(trimmed);
  if (decoded?.code) {
    return decoded.code.trim().toUpperCase();
  }
  const legacyMatch = trimmed.toUpperCase().match(/INV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/);
  if (legacyMatch) return legacyMatch[0];

  const shortDashMatch = trimmed.toUpperCase().match(/\b([A-Z2-9]{4})-([A-Z2-9]{4})\b/);
  if (shortDashMatch) return `${shortDashMatch[1]}-${shortDashMatch[2]}`;

  const compact = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length === 8) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 8)}`;
  }
  return trimmed.toUpperCase();
}

export function formatVerificationPin(pin: string): string {
  const digits = pin.replace(/\D/g, '').slice(0, 6);
  if (digits.length === 6) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)}`;
  }
  return digits;
}

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (5 bits/char, no 0/O/1/I)

/**
 * Generates an easy-to-type 8-character cryptographic invite code (e.g. "K7M4-9P2X", 40-bit entropy).
 */
function generateInviteCode(): string {
  const rnd = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += INVITE_CODE_ALPHABET[rnd[i] & 31];
  }
  return `${out.slice(0, 4)}-${out.slice(4, 8)}`;
}

/**
 * Generates an unbiased cryptographic 6-digit verification PIN (000000-999999).
 */
function generateVerificationPin(): string {
  // Rejection sampling over 32-bit unsigned int for uniform distribution mod 1_000_000
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  for (;;) {
    const b = randomBytes(4);
    const val = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    if (val < limit) {
      return String(val % 1_000_000).padStart(6, '0');
    }
  }
}

function generateSessionToken(): string {
  return `tfsess_${bytesToHex(randomBytes(24))}`;
}

export class CloudSyncService {
  private readonly storage: StorageAdapter;
  private readonly auth: AuthService;
  private readonly license: LicenseService;
  private readonly seed: SeedService;
  private readonly transport: CloudSyncTransport;
  private readonly appSettingRepo: GlobalRepository<'app_settings'>;
  private readonly userRepo: GlobalRepository<'users'>;
  private readonly businessRepo: GlobalRepository<'businesses'>;
  private readonly memberRepo: TenantRepository<'business_members'>;

  constructor(
    storage: StorageAdapter,
    auth: AuthService,
    license: LicenseService,
    seed: SeedService,
    transport: CloudSyncTransport = new SupabaseRpcTransport(),
  ) {
    this.storage = storage;
    this.auth = auth;
    this.license = license;
    this.seed = seed;
    this.transport = transport;
    this.appSettingRepo = new GlobalRepository(storage, 'app_settings');
    this.userRepo = new GlobalRepository(storage, 'users');
    this.businessRepo = new GlobalRepository(storage, 'businesses');
    this.memberRepo = new TenantRepository(storage, 'business_members');
  }

  private async upsertAppSetting(key: string, value: unknown, actorUserId: string | null): Promise<void> {
    const all = await this.appSettingRepo.getAll({ includeDeleted: true });
    const existing = all.find((s) => s.key === key);
    const json = JSON.stringify(value);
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
        key,
        value_json: json,
        created_by: actorUserId,
      });
    }
  }

  public async getConfig(): Promise<CloudSyncConfig> {
    const all = await this.appSettingRepo.getAll();
    const saved = all.find((s) => s.key === CLOUD_SYNC_CONFIG_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved.value_json) as {
          supabaseUrl?: string;
          supabaseKey?: string;
          autoSyncEnabled?: boolean;
        };
        if (parsed.supabaseUrl && parsed.supabaseKey) {
          return {
            supabaseUrl: parsed.supabaseUrl,
            supabaseKey: parsed.supabaseKey,
            autoSyncEnabled: parsed.autoSyncEnabled ?? true,
            source: 'custom_settings',
          };
        }
      } catch {
        // Fallback to env below
      }
    }

    const envCfg = getEnvSupabaseConfig();
    if (envCfg) {
      return {
        supabaseUrl: envCfg.supabaseUrl,
        supabaseKey: envCfg.supabaseKey,
        autoSyncEnabled: true,
        source: 'vercel_env',
      };
    }

    return {
      supabaseUrl: '',
      supabaseKey: '',
      autoSyncEnabled: true,
      source: 'unconfigured',
    };
  }

  public async saveConfig(
    ctx: AuthContext | null,
    input: { supabaseUrl: string; supabaseKey: string; autoSyncEnabled?: boolean },
  ): Promise<CloudSyncConfig> {
    if (ctx) {
      assertPermission(ctx, 'settings:write');
    }
    const validated = validateSupabaseEndpointConfig(input.supabaseUrl, input.supabaseKey);
    const cfg: CloudSyncConfig = {
      supabaseUrl: validated.supabaseUrl,
      supabaseKey: validated.supabaseKey,
      autoSyncEnabled: input.autoSyncEnabled ?? true,
      source: 'custom_settings',
    };
    await this.upsertAppSetting(CLOUD_SYNC_CONFIG_KEY, cfg, ctx?.userId ?? null);
    return cfg;
  }

  public async clearCustomConfig(ctx: AuthContext): Promise<CloudSyncConfig> {
    assertPermission(ctx, 'settings:write');
    const all = await this.appSettingRepo.getAll({ includeDeleted: true });
    const existing = all.find((s) => s.key === CLOUD_SYNC_CONFIG_KEY);
    if (existing) {
      await this.storage.deleteHard('app_settings', existing.id);
    }
    return this.getConfig();
  }

  public async testConnection(override?: SupabaseEndpointConfig): Promise<{
    ok: boolean;
    service: string;
    schemaVersion: number;
    serverTime: string;
  }> {
    const cfg = override
      ? validateSupabaseEndpointConfig(override.supabaseUrl, override.supabaseKey)
      : await this.requireEndpointConfig();
    const res = await this.transport.callRpc<{
      ok: boolean;
      service: string;
      schema_version: number;
      server_time: string;
    }>(cfg, 'tf_ping', {});
    return {
      ok: Boolean(res?.ok),
      service: res?.service ?? 'TaskFlow UMKM Cloud Sync',
      schemaVersion: res?.schema_version ?? 1,
      serverTime: res?.server_time ?? nowIso(),
    };
  }

  private async requireEndpointConfig(): Promise<SupabaseEndpointConfig> {
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) {
      throw new ValidationError(
        'Koneksi Supabase belum dikonfigurasi. Isi URL Proyek & Publishable Key di Pengaturan → Sinkronisasi Online (atau lewat Environment Variable Vercel).',
      );
    }
    return validateSupabaseEndpointConfig(cfg.supabaseUrl, cfg.supabaseKey);
  }

  private async readBindingsMap(): Promise<Record<string, WorkspaceSyncBinding>> {
    const all = await this.appSettingRepo.getAll();
    const saved = all.find((s) => s.key === CLOUD_SYNC_BINDINGS_KEY);
    if (!saved) return {};
    try {
      return JSON.parse(saved.value_json) as Record<string, WorkspaceSyncBinding>;
    } catch {
      return {};
    }
  }

  private async saveBinding(binding: WorkspaceSyncBinding): Promise<void> {
    const map = await this.readBindingsMap();
    map[binding.businessId] = binding;
    await this.upsertAppSetting(CLOUD_SYNC_BINDINGS_KEY, map, binding.userId);
  }

  public async getWorkspaceBinding(businessId: string): Promise<WorkspaceSyncBinding | null> {
    const map = await this.readBindingsMap();
    return map[businessId] ?? null;
  }

  public async disconnectWorkspace(businessId: string): Promise<void> {
    const map = await this.readBindingsMap();
    if (map[businessId]) {
      delete map[businessId];
      await this.upsertAppSetting(CLOUD_SYNC_BINDINGS_KEY, map, null);
    }
  }

  /**
   * Owner activates online multi-device sync for the current business on Supabase
   * and uploads the initial full snapshot of that business.
   */
  public async enableWorkspaceSync(ctx: AuthContext): Promise<{
    binding: WorkspaceSyncBinding;
    syncResult: SyncRunResult;
  }> {
    if (ctx.role !== 'owner') {
      throw new PermissionDeniedError(
        'Hanya Owner (Pemilik Usaha) yang dapat mengaktifkan dan mengendalikan ruang kerja online usaha ini.',
      );
    }
    const endpoint = await this.requireEndpointConfig();
    const [business, ownerUser, identity, existingBinding] = await Promise.all([
      this.businessRepo.getById(ctx.businessId),
      this.userRepo.getById(ctx.userId),
      this.license.getDeviceIdentity(),
      this.getWorkspaceBinding(ctx.businessId),
    ]);
    if (!business) {
      throw new ValidationError('Profil usaha aktif tidak ditemukan.');
    }

    const newSessionToken = existingBinding?.sessionToken || generateSessionToken();

    await this.transport.callRpc<{ ok: boolean }>(endpoint, 'tf_register_workspace', {
      p_business_id: business.id,
      p_business_name: business.name,
      p_owner_user_id: ctx.userId,
      p_owner_member_id: ctx.memberId,
      p_owner_name: ownerUser?.full_name ?? ctx.actorName,
      p_owner_username: ownerUser?.username ?? '',
      p_owner_email: ownerUser?.email ?? business.email ?? '',
      p_timezone: business.timezone || 'Asia/Makassar',
      p_device_id: identity.deviceId,
      p_device_name: identity.deviceName,
      p_platform: identity.platform,
      p_session_token: newSessionToken,
      p_existing_session_token: existingBinding?.sessionToken ?? null,
    });

    const binding: WorkspaceSyncBinding = {
      businessId: business.id,
      businessName: business.name,
      role: 'owner',
      memberId: ctx.memberId,
      userId: ctx.userId,
      deviceId: identity.deviceId,
      sessionToken: newSessionToken,
      lastPulledSeq: existingBinding?.lastPulledSeq ?? 0,
      lastSyncedAt: existingBinding?.lastSyncedAt ?? null,
      syncedVersions: existingBinding?.syncedVersions ?? {},
      isRevoked: false,
    };
    await this.saveBinding(binding);

    const syncResult = await this.syncNow(ctx);
    const updatedBinding = (await this.getWorkspaceBinding(ctx.businessId)) ?? binding;
    return { binding: updatedBinding, syncResult };
  }

  /**
   * Owner (or Administrator for non-owner roles) generates a role-bound invite code & link
   * so another team member can connect their phone/laptop to this business.
   */
  public async createTeamInvite(
    ctx: AuthContext,
    memberId: string,
    options?: { expiresHours?: number; maxUses?: number; appOrigin?: string },
  ): Promise<CreatedTeamInvite> {
    assertPermission(ctx, 'team:manage');
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) {
      throw new ValidationError(
        'Aktifkan "Sinkronisasi Online (Supabase)" terlebih dahulu di menu Pengaturan sebelum mengundang perangkat tim.',
      );
    }

    const member = await this.memberRepo.getById(ctx.businessId, memberId);
    if (!member || !member.is_active) {
      throw new ValidationError('Anggota tim tidak ditemukan atau sedang nonaktif.');
    }
    if (ctx.role !== 'owner' && member.role_code === 'owner') {
      throw new PermissionDeniedError('Hanya Owner yang dapat menerbitkan undangan dengan peran Owner.');
    }

    // Ensure latest member & business data are pushed first so the invited device immediately gets full context
    await this.syncNow(ctx);

    const userRecord = await this.userRepo.getById(member.user_id);
    const business = await this.businessRepo.getById(ctx.businessId);
    const inviteCode = generateInviteCode();
    const verificationPin = generateVerificationPin();
    const verificationPinFormatted = formatVerificationPin(verificationPin);
    const expiresHours = options?.expiresHours ?? 24;
    const maxUses = options?.maxUses ?? 1;

    const res = await this.transport.callRpc<{
      ok: boolean;
      invite_code: string;
      requires_pin?: boolean;
      expires_at: string;
    }>(endpoint, 'tf_create_invite', {
      p_business_id: ctx.businessId,
      p_session_token: binding.sessionToken,
      p_invite_code: inviteCode,
      p_target_user_id: member.user_id,
      p_target_member_id: member.id,
      p_target_name: member.full_name,
      p_target_username: userRecord?.username ?? '',
      p_target_email: member.email ?? '',
      p_target_phone: member.phone ?? '',
      p_target_job_title: member.job_title ?? 'Anggota',
      p_target_role: member.role_code,
      p_expires_hours: expiresHours,
      p_max_uses: maxUses,
      p_verification_pin: verificationPin,
    });

    const cfg = await this.getConfig();
    const finalCode = res.invite_code || inviteCode;
    const tokenPayload: TeamInviteTokenPayload = {
      v: 1,
      code: finalCode,
      business_name: business?.name ?? binding.businessName,
      member_name: member.full_name,
      role: member.role_code,
      username: userRecord?.username,
      requires_pin: true,
      expires_at: res.expires_at,
      // Include endpoint in BYO mode so staff doesn't have to configure Supabase manually (PIN is NEVER embedded!)
      ...(cfg.source === 'custom_settings'
        ? { supabase_url: cfg.supabaseUrl, supabase_key: cfg.supabaseKey }
        : {}),
    };
    const inviteToken = encodeTeamInviteToken(tokenPayload);
    const origin =
      options?.appOrigin ??
      (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
    // Short clean URL when Vercel env is configured; BYO mode embeds public endpoint token (never PIN!)
    const joinQueryParam = cfg.source === 'custom_settings' ? inviteToken : finalCode;
    const joinUrl = origin ? `${origin}/?join=${encodeURIComponent(joinQueryParam)}` : '';
    const memberEmail = (member.email || userRecord?.email || '').trim().toLowerCase();

    const whatsappMessage =
      `Halo ${member.full_name},\n\n` +
      `Anda diundang bergabung ke ruang kerja *${tokenPayload.business_name}* di *TaskFlow UMKM* sebagai *${member.role_code.toUpperCase()}*.\n\n` +
      `Kode Undangan: *${finalCode}*\n` +
      (joinUrl ? `Tautan Gabung: ${joinUrl}\n` : '') +
      `\nLangkah masuk:\n` +
      `1. Buka tautan di atas (atau buka TaskFlow → tab *Gabung Tim*).\n` +
      `2. Masukkan Kode Undangan *${finalCode}* dan *PIN Verifikasi 6 angka* (dikirim terpisah oleh Owner demi keamanan).\n` +
      `3. Username disarankan: *${userRecord?.username || '-'}*` +
      (memberEmail ? ` • Email terdaftar: *${memberEmail}*` : '') +
      `.\n\n` +
      `Kode berlaku ${expiresHours} jam (sekali pakai, otomatis terkunci jika salah PIN 5x).`;

    const whatsappMessageWithPin =
      `Halo ${member.full_name},\n\n` +
      `Anda diundang bergabung ke *${tokenPayload.business_name}* di *TaskFlow UMKM* sebagai *${member.role_code.toUpperCase()}*.\n\n` +
      `Kode Undangan: *${finalCode}*\n` +
      `PIN Verifikasi: *${verificationPinFormatted}*\n` +
      (joinUrl ? `Tautan Gabung: ${joinUrl}\n` : '') +
      `Username disarankan: *${userRecord?.username || '-'}*` +
      (memberEmail ? ` • Email: *${memberEmail}*` : '') +
      `\n\nBuka tab *Gabung Tim*, masukkan Kode & PIN Verifikasi di atas, buat password lokal, lalu verifikasi email Anda seperti Owner. Berlaku ${expiresHours} jam (sekali pakai).`;

    // Safe 1-click free email draft (mailto:) — PIN is NEVER embedded in mailto URL!
    const emailSubject = `Undangan Tim ${tokenPayload.business_name} — TaskFlow UMKM`;
    const emailBody = whatsappMessage.replace(/\*/g, '');
    const mailtoUrl = memberEmail
      ? `mailto:${encodeURIComponent(memberEmail)}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
      : '';

    return {
      inviteCode: finalCode,
      verificationPin,
      verificationPinFormatted,
      inviteToken,
      joinUrl,
      mailtoUrl,
      whatsappMessage,
      whatsappMessageWithPin,
      expiresAt: res.expires_at,
      expiresHours,
      memberId: member.id,
      memberName: member.full_name,
      memberEmail,
      role: member.role_code,
    };
  }

  /**
   * Safe server-side preview for a short verification code (e.g. "K7M4-9P2X") before redeeming.
   * Never returns session tokens or business records.
   */
  public async previewTeamInvite(
    inviteInput: string,
    options?: {
      overrideSupabaseUrl?: string;
      overrideSupabaseKey?: string;
    },
  ): Promise<TeamInvitePreview> {
    const rawInvite = inviteInput.trim();
    if (!rawInvite) {
      throw new ValidationError('Masukkan Kode Undangan Tim (contoh: K7M4-9P2X) terlebih dahulu.');
    }

    const decoded = decodeTeamInviteToken(rawInvite);
    const inviteCode = normalizeInviteCodeInput(rawInvite);
    let endpoint: SupabaseEndpointConfig;
    if (options?.overrideSupabaseUrl?.trim() && options?.overrideSupabaseKey?.trim()) {
      endpoint = validateSupabaseEndpointConfig(
        options.overrideSupabaseUrl,
        options.overrideSupabaseKey,
      );
    } else if (decoded?.supabase_url && decoded?.supabase_key) {
      endpoint = validateSupabaseEndpointConfig(decoded.supabase_url, decoded.supabase_key);
    } else {
      endpoint = await this.requireEndpointConfig();
    }

    const res = await this.transport.callRpc<{
      ok: boolean;
      error_code?: string;
      message?: string;
      invite_code?: string;
      business_name?: string;
      target_name?: string;
      target_username?: string;
      target_role?: RoleCode;
      has_email?: boolean;
      target_email_masked?: string;
      requires_pin?: boolean;
      expires_at?: string;
      remaining_attempts?: number;
    }>(endpoint, 'tf_preview_invite', {
      p_invite_code: inviteCode,
    });

    if (!res?.ok) {
      throw new AuthError(res?.message || 'Kode undangan tidak valid atau sudah kedaluwarsa.', {
        errorCode: res?.error_code ?? 'INVALID_INVITE',
      });
    }

    return {
      inviteCode: res.invite_code || inviteCode,
      businessName: res.business_name || decoded?.business_name || 'Workspace UMKM',
      memberName: res.target_name || decoded?.member_name || '',
      username: res.target_username || decoded?.username || '',
      role: res.target_role || decoded?.role || 'staff',
      hasEmail: Boolean(res.has_email),
      maskedEmail: res.target_email_masked || '',
      requiresPin: res.requires_pin ?? true,
      expiresAt: res.expires_at || decoded?.expires_at || '',
      remainingAttempts: Number(res.remaining_attempts ?? 5),
    };
  }

  /**
   * Team member (Staff / Supervisor / Administrator / Viewer) joins an Owner's workspace
   * on a separate phone or laptop using a short verification code (XXXX-XXXX) + 6-digit PIN
   * (or backward-compatible TFJOIN token).
   */
  public async joinTeamWithInvite(input: {
    inviteInput: string;
    verificationPin?: string;
    username: string;
    password: string;
    email?: string;
    fullName?: string;
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<{
    session: ActiveSession;
    businessName: string;
    role: RoleCode;
    email: string;
    pulledCount: number;
  }> {
    const rawInvite = input.inviteInput.trim();
    if (!rawInvite) {
      throw new ValidationError('Masukkan Kode Undangan Tim (contoh: K7M4-9P2X) dari Owner terlebih dahulu.');
    }
    const cleanUsername = input.username.trim().toLowerCase();
    if (cleanUsername.length < 3) {
      throw new ValidationError('Username minimal 3 karakter.');
    }
    if (!input.password || input.password.length < 6) {
      throw new ValidationError('Password lokal minimal 6 karakter.');
    }
    const cleanInputEmail = (input.email ?? '').trim().toLowerCase();
    if (cleanInputEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanInputEmail)) {
      throw new ValidationError('Format email anggota tidak valid.');
    }

    const decoded = decodeTeamInviteToken(rawInvite);
    const inviteCode = normalizeInviteCodeInput(rawInvite);
    const cleanPin = (input.verificationPin ?? '').replace(/\D/g, '').trim();

    // Resolve Supabase endpoint (override -> embedded in TFJOIN -> configured/Vercel env)
    let endpoint: SupabaseEndpointConfig;
    if (input.overrideSupabaseUrl && input.overrideSupabaseKey) {
      endpoint = validateSupabaseEndpointConfig(input.overrideSupabaseUrl, input.overrideSupabaseKey);
      await this.upsertAppSetting(
        CLOUD_SYNC_CONFIG_KEY,
        { ...endpoint, autoSyncEnabled: true, source: 'custom_settings' },
        null,
      );
    } else if (decoded?.supabase_url && decoded?.supabase_key) {
      endpoint = validateSupabaseEndpointConfig(decoded.supabase_url, decoded.supabase_key);
      await this.upsertAppSetting(
        CLOUD_SYNC_CONFIG_KEY,
        { ...endpoint, autoSyncEnabled: true, source: 'custom_settings' },
        null,
      );
    } else {
      endpoint = await this.requireEndpointConfig();
    }

    await this.seed.ensureSystemMetadata();
    const identity = await this.license.getDeviceIdentity();
    const newSessionToken = generateSessionToken();

    const redeemed = await this.transport.callRpc<{
      ok: boolean;
      error_code?: string;
      message?: string;
      remaining_attempts?: number;
      workspace?: {
        business_id: string;
        business_name: string;
        timezone: string;
        currency: string;
        owner_name: string;
      };
      member?: {
        user_id: string;
        member_id: string;
        full_name: string;
        username: string;
        email: string;
        email_verified_at?: string | null;
        email_notifications_enabled?: boolean;
        phone: string;
        job_title: string;
        role_code: RoleCode;
      };
    }>(endpoint, 'tf_redeem_invite', {
      p_invite_code: inviteCode,
      p_device_id: identity.deviceId,
      p_device_name: identity.deviceName,
      p_platform: identity.platform,
      p_new_session_token: newSessionToken,
      p_verification_pin: cleanPin || null,
      p_member_email: cleanInputEmail || null,
    });

    if (!redeemed?.ok || !redeemed.workspace || !redeemed.member) {
      throw new AuthError(
        redeemed?.message ||
          'Kode undangan atau PIN verifikasi 6 angka tidak valid. Periksa kembali kode dari Owner.',
        {
          errorCode: redeemed?.error_code ?? 'INVALID_INVITE',
          remainingAttempts: redeemed?.remaining_attempts,
        },
      );
    }

    const ws = redeemed.workspace;
    const mem = redeemed.member;
    const finalEmail = (mem.email || cleanInputEmail || '').trim().toLowerCase();
    const finalEmailVerifiedAt = mem.email_verified_at ?? null;
    const finalEmailNotif = mem.email_notifications_enabled ?? true;
    const displayName = input.fullName?.trim() || mem.full_name || cleanUsername;
    const { hashHex, saltHex } = await hashSecret(input.password);
    const now = nowIso();

    // Provision local user, business shell, and membership atomically
    await this.storage.transaction(['users', 'businesses', 'business_members'], async () => {
      const existingUser = await this.userRepo.getById(mem.user_id);
      if (existingUser) {
        await this.storage.put('users', {
          ...existingUser,
          username: cleanUsername,
          full_name: displayName,
          email: finalEmail || existingUser.email,
          email_verified_at: finalEmailVerifiedAt ?? existingUser.email_verified_at ?? null,
          phone: mem.phone || existingUser.phone,
          password_hash: hashHex,
          password_salt: saltHex,
          is_active: true,
          last_login_at: now,
          deleted_at: null,
          updated_at: now,
          version: existingUser.version + 1,
        });
      } else {
        await this.userRepo.create({
          id: mem.user_id,
          username: cleanUsername,
          email: finalEmail,
          email_verified_at: finalEmailVerifiedAt,
          full_name: displayName,
          phone: mem.phone || '',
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
          last_login_at: now,
          created_by: mem.user_id,
        });
      }

      const existingBiz = await this.businessRepo.getById(ws.business_id);
      if (!existingBiz) {
        await this.businessRepo.create({
          id: ws.business_id,
          name: ws.business_name,
          category: 'lainnya',
          phone: '',
          email: '',
          address: '',
          tax_id: '',
          currency: 'IDR',
          timezone: ws.timezone || 'Asia/Makassar',
          logo_data_url: null,
          is_active: true,
          created_by: mem.user_id,
        });
      }

      const existingMember = await this.memberRepo.getById(ws.business_id, mem.member_id);
      if (existingMember) {
        await this.storage.put('business_members', {
          ...existingMember,
          user_id: mem.user_id,
          full_name: displayName,
          email: finalEmail || existingMember.email,
          email_verified_at: finalEmailVerifiedAt ?? existingMember.email_verified_at ?? null,
          email_notifications_enabled: finalEmailNotif,
          role_code: mem.role_code,
          is_active: true,
          deleted_at: null,
          updated_at: now,
          version: existingMember.version + 1,
        });
      } else {
        await this.memberRepo.create(ws.business_id, mem.user_id, {
          id: mem.member_id,
          user_id: mem.user_id,
          role_code: mem.role_code,
          full_name: displayName,
          email: finalEmail,
          email_verified_at: finalEmailVerifiedAt,
          email_notifications_enabled: finalEmailNotif,
          phone: mem.phone || '',
          job_title: mem.job_title || 'Anggota Tim',
          is_active: true,
          joined_at: now,
        });
      }
    });

    // Save cloud sync binding locally for this business
    const binding: WorkspaceSyncBinding = {
      businessId: ws.business_id,
      businessName: ws.business_name,
      role: mem.role_code,
      memberId: mem.member_id,
      userId: mem.user_id,
      deviceId: identity.deviceId,
      sessionToken: newSessionToken,
      lastPulledSeq: 0,
      lastSyncedAt: null,
      syncedVersions: {},
      isRevoked: false,
    };
    await this.saveBinding(binding);

    const session: ActiveSession = {
      userId: mem.user_id,
      businessId: ws.business_id,
      memberId: mem.member_id,
      role: mem.role_code,
      actorName: displayName,
      username: cleanUsername,
      pinLocked: false,
      loggedInAt: now,
    };
    await this.auth.persistSession(session);

    // Pull full initial workspace data from Supabase into local IndexedDB/SQLite
    const ctx = this.auth.toAuthContext(session);
    const syncRes = await this.syncNow(ctx);

    return {
      session: { ...session, role: syncRes.serverRole },
      businessName: ws.business_name,
      role: syncRes.serverRole,
      email: finalEmail,
      pulledCount: syncRes.pulledCount,
    };
  }

  /**
   * Two-way hybrid synchronization (Pull remote changes first -> enforce Owner role/revocation -> Push dirty local records).
   * Strictly isolated to `ctx.businessId`.
   */
  public async syncNow(ctx: AuthContext): Promise<SyncRunResult> {
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding) {
      throw new ValidationError('Usaha ini belum terhubung ke Sinkronisasi Online Supabase.');
    }
    if (binding.isRevoked) {
      throw new AuthError('Akses perangkat ini telah dicabut oleh Owner.');
    }

    let pulledCount = 0;
    let latestSeq = binding.lastPulledSeq;
    let serverRole: RoleCode = binding.role;
    const syncedVersions: Record<string, string> = { ...binding.syncedVersions };

    // 1. PULL remote changes in pages
    let hasMore = true;
    let safetyLoops = 0;
    while (hasMore && safetyLoops < 40) {
      safetyLoops += 1;
      const pullRes = await this.transport.callRpc<{
        ok: boolean;
        is_revoked: boolean;
        server_role: RoleCode;
        records: RemoteSyncRecord[];
        latest_seq: number;
        has_more: boolean;
      }>(endpoint, 'tf_pull_changes', {
        p_business_id: ctx.businessId,
        p_session_token: binding.sessionToken,
        p_since_seq: latestSeq,
        p_limit: 500,
      });

      if (pullRes.is_revoked) {
        await this.handleRemoteRevocation(binding);
        throw new AuthError(
          'Akses perangkat ini telah dicabut atau dinonaktifkan oleh Owner. Hubungi Owner usaha Anda.',
        );
      }

      serverRole = pullRes.server_role || serverRole;
      const remoteRecords = Array.isArray(pullRes.records) ? pullRes.records : [];

      for (const rec of remoteRecords) {
        if (!SYNCABLE_BUSINESS_TABLES.includes(rec.table_name)) continue;

        // Enforce strict tenant isolation on client side as defense-in-depth
        if (rec.table_name === 'businesses') {
          if (rec.record_id !== ctx.businessId) continue;
        } else if (rec.payload?.business_id !== ctx.businessId) {
          continue;
        }

        const local = (await this.storage.getById(rec.table_name, rec.record_id)) as
          | (BaseEntity & Record<string, unknown>)
          | null;

        const shouldApply =
          !local ||
          rec.version > local.version ||
          (rec.version === local.version && rec.updated_at >= local.updated_at);

        if (shouldApply) {
          const merged = {
            ...rec.payload,
            id: rec.record_id,
            version: rec.version,
            updated_at: rec.updated_at,
            deleted_at: rec.deleted_at ?? null,
          } as unknown as TableRecordMap[typeof rec.table_name];
          await this.storage.put(rec.table_name, merged);
          pulledCount += 1;
        }

        const stamped = (await this.storage.getById(rec.table_name, rec.record_id)) as
          | (BaseEntity & Record<string, unknown>)
          | null;
        if (stamped) {
          syncedVersions[`${rec.table_name}:${rec.record_id}`] =
            `${stamped.version}:${stamped.updated_at}`;
        }
      }

      latestSeq = Math.max(latestSeq, Number(pullRes.latest_seq || 0));
      hasMore = Boolean(pullRes.has_more) && remoteRecords.length > 0;
    }

    // Apply live Owner role updates immediately on this device
    let roleChanged = false;
    if (serverRole !== binding.role || serverRole !== ctx.role) {
      roleChanged = true;
      const localMember = await this.memberRepo.getById(ctx.businessId, binding.memberId);
      if (localMember && localMember.role_code !== serverRole) {
        await this.storage.put('business_members', {
          ...localMember,
          role_code: serverRole,
          updated_at: nowIso(),
        });
      }
      const curSession = await this.auth.getCurrentSession();
      if (curSession && curSession.businessId === ctx.businessId && curSession.role !== serverRole) {
        await this.auth.persistSession({ ...curSession, role: serverRole });
      }
    }

    // 2. PUSH dirty local records permitted for `serverRole`
    let pushedCount = 0;
    let rejectedCount = 0;

    if (serverRole !== 'viewer') {
      const dirtyChanges: Array<{
        table_name: TableName;
        record_id: string;
        payload: Record<string, unknown>;
        version: number;
        updated_at: string;
        deleted_at: string | null;
      }> = [];

      for (const table of SYNCABLE_BUSINESS_TABLES) {
        if (!roleCanWriteSyncedTable(serverRole, table)) continue;

        let rows: Array<BaseEntity & Record<string, unknown>> = [];
        if (table === 'businesses') {
          const biz = await this.businessRepo.getById(ctx.businessId);
          if (biz) rows = [biz as unknown as BaseEntity & Record<string, unknown>];
        } else {
          rows = (await this.storage.queryByBusiness(table, ctx.businessId, {
            includeDeleted: true,
          })) as unknown as Array<BaseEntity & Record<string, unknown>>;
        }

        for (const row of rows) {
          const key = `${table}:${row.id}`;
          const stamp = `${row.version}:${row.updated_at}`;
          if (syncedVersions[key] === stamp) continue;

          dirtyChanges.push({
            table_name: table,
            record_id: row.id,
            payload: row,
            version: row.version,
            updated_at: row.updated_at,
            deleted_at: row.deleted_at ?? null,
          });
        }
      }

      // Push in batches of 200 to stay super fast and safe on Supabase Free Tier
      for (let i = 0; i < dirtyChanges.length; i += 200) {
        const batch = dirtyChanges.slice(i, i + 200);
        const pushRes = await this.transport.callRpc<{
          ok: boolean;
          is_revoked: boolean;
          server_role: RoleCode;
          accepted: number;
          rejected: Array<{ table_name: string; record_id: string; reason: string }>;
          latest_seq: number;
        }>(endpoint, 'tf_push_changes', {
          p_business_id: ctx.businessId,
          p_session_token: binding.sessionToken,
          p_changes: batch,
        });

        if (pushRes.is_revoked) {
          await this.handleRemoteRevocation(binding);
          throw new AuthError(
            'Akses perangkat ini telah dicabut oleh Owner. Hubungi Owner usaha Anda.',
          );
        }

        const rejectedSet = new Set(
          (pushRes.rejected ?? []).map((r) => `${r.table_name}:${r.record_id}`),
        );
        for (const item of batch) {
          const key = `${item.table_name}:${item.record_id}`;
          if (!rejectedSet.has(key)) {
            syncedVersions[key] = `${item.version}:${item.updated_at}`;
          }
        }
        pushedCount += Number(pushRes.accepted || 0);
        rejectedCount += rejectedSet.size;
        latestSeq = Math.max(latestSeq, Number(pushRes.latest_seq || 0));
      }
    }

    const syncedAt = nowIso();
    await this.saveBinding({
      ...binding,
      role: serverRole,
      lastPulledSeq: latestSeq,
      lastSyncedAt: syncedAt,
      syncedVersions,
      isRevoked: false,
    });

    return {
      pulledCount,
      pushedCount,
      rejectedCount,
      latestSeq,
      serverRole,
      roleChanged,
      syncedAt,
    };
  }

  private async handleRemoteRevocation(binding: WorkspaceSyncBinding): Promise<void> {
    await this.saveBinding({ ...binding, isRevoked: true });
    const localMember = await this.memberRepo.getById(binding.businessId, binding.memberId);
    if (localMember) {
      await this.storage.put('business_members', {
        ...localMember,
        is_active: false,
        updated_at: nowIso(),
      });
    }
    await this.auth.logout();
  }

  /**
   * Owner/Admin views all connected team devices and pending invites in Supabase.
   */
  public async getOwnerOverview(ctx: AuthContext): Promise<{
    devices: CloudConnectedDevice[];
    invites: CloudTeamInviteRecord[];
  }> {
    assertPermission(ctx, 'team:manage');
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) {
      return { devices: [], invites: [] };
    }
    const res = await this.transport.callRpc<{
      ok: boolean;
      devices: CloudConnectedDevice[];
      invites: CloudTeamInviteRecord[];
    }>(endpoint, 'tf_owner_overview', {
      p_business_id: ctx.businessId,
      p_session_token: binding.sessionToken,
    });
    return {
      devices: Array.isArray(res.devices) ? res.devices : [],
      invites: Array.isArray(res.invites) ? res.invites : [],
    };
  }

  /**
   * Owner-only instant remote kill-switch to revoke a team member's device.
   */
  public async revokeDevice(ctx: AuthContext, targetDeviceId: string): Promise<void> {
    if (ctx.role !== 'owner') {
      throw new PermissionDeniedError('Hanya Owner yang berhak mencabut akses perangkat tim.');
    }
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding) {
      throw new ValidationError('Usaha ini belum terhubung ke Supabase.');
    }
    await this.transport.callRpc<{ ok: boolean }>(endpoint, 'tf_owner_revoke_device', {
      p_business_id: ctx.businessId,
      p_session_token: binding.sessionToken,
      p_target_device_id: targetDeviceId,
    });
  }

  /**
   * Propagates Owner's member role/active change immediately to Supabase so staff devices
   * update their role or lock out on next sync. Safe no-op if workspace is offline-only.
   */
  public async syncMemberAccessChange(
    ctx: AuthContext,
    memberId: string,
    newRole: RoleCode,
    isActive: boolean,
  ): Promise<void> {
    if (ctx.role !== 'owner') return;
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return;

    await this.transport.callRpc<{ ok: boolean }>(
      { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
      'tf_owner_update_member_access',
      {
        p_business_id: ctx.businessId,
        p_session_token: binding.sessionToken,
        p_target_member_id: memberId,
        p_new_role: newRole,
        p_is_active: isActive,
      },
    );
  }

  public async revokeInvite(ctx: AuthContext, inviteCode: string): Promise<void> {
    assertPermission(ctx, 'team:manage');
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding) return;
    await this.transport.callRpc<{ ok: boolean }>(endpoint, 'tf_owner_revoke_invite', {
      p_business_id: ctx.businessId,
      p_session_token: binding.sessionToken,
      p_invite_code: inviteCode,
    });
  }

  private async resolveEndpointForEmailAuth(options?: {
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<SupabaseEndpointConfig> {
    if (options?.overrideSupabaseUrl?.trim() && options?.overrideSupabaseKey?.trim()) {
      return validateSupabaseEndpointConfig(
        options.overrideSupabaseUrl,
        options.overrideSupabaseKey,
      );
    }
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) {
      throw new ValidationError(
        'Verifikasi Email Online memerlukan koneksi proyek Supabase (diisi lewat Vercel Env atau Pengaturan → Sinkronisasi Online). Untuk verifikasi 100% offline, gunakan 2FAS Auth (TOTP).',
      );
    }
    return validateSupabaseEndpointConfig(cfg.supabaseUrl, cfg.supabaseKey);
  }

  /**
   * Sends a real verification OTP / Magic Link email via Supabase Auth (`/auth/v1/otp`).
   */
  public async sendEmailVerificationOtp(
    email: string,
    options?: {
      overrideSupabaseUrl?: string;
      overrideSupabaseKey?: string;
      redirectTo?: string;
    },
  ): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new ValidationError('Format email tidak valid.');
    }
    if (!this.transport.sendEmailOtp) {
      throw new ValidationError('Transport verifikasi email tidak tersedia pada lingkungan ini.');
    }
    const endpoint = await this.resolveEndpointForEmailAuth(options);
    const redirectTo =
      options?.redirectTo ??
      (typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${window.location.pathname}`
        : undefined);
    await this.transport.sendEmailOtp(endpoint, cleanEmail, redirectTo);
  }

  /**
   * Verifies a 6-digit / 8-digit Email OTP code via Supabase Auth and optionally marks local user email verified.
   * When `ctx` is supplied, also mirrors verified status to Supabase `taskflow_sync_members` (for both Owner & non-Owner).
   */
  public async verifyEmailVerificationOtp(params: {
    email: string;
    otpCode: string;
    userId?: string;
    ctx?: AuthContext;
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<{ verifiedEmail: string }> {
    if (!this.transport.verifyEmailOtp) {
      throw new ValidationError('Transport verifikasi email tidak tersedia pada lingkungan ini.');
    }
    const endpoint = await this.resolveEndpointForEmailAuth(params);
    const res = await this.transport.verifyEmailOtp(endpoint, params.email, params.otpCode);
    let verifiedAt: string | null = null;
    if (params.userId) {
      const updated = await this.auth.markEmailVerified(params.userId, res.email);
      verifiedAt = updated.emailVerifiedAt;
    }
    if (params.ctx) {
      await this.syncMyEmailPreferences(params.ctx, {
        email: res.email,
        emailVerifiedAt: verifiedAt ?? nowIso(),
      }).catch(() => {});
    }
    return { verifiedEmail: res.email };
  }

  /**
   * Confirms email ownership from a Supabase Magic Link redirect (`#access_token=...`).
   */
  public async verifyEmailMagicLinkToken(params: {
    accessToken: string;
    userId?: string;
    ctx?: AuthContext;
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<{ verifiedEmail: string }> {
    if (!this.transport.verifyAccessTokenEmail) {
      throw new ValidationError('Transport verifikasi tautan email tidak tersedia.');
    }
    const endpoint = await this.resolveEndpointForEmailAuth(params);
    const res = await this.transport.verifyAccessTokenEmail(endpoint, params.accessToken);
    let verifiedAt: string | null = null;
    if (params.userId) {
      const updated = await this.auth.markEmailVerified(params.userId, res.email);
      verifiedAt = updated.emailVerifiedAt;
    }
    if (params.ctx) {
      await this.syncMyEmailPreferences(params.ctx, {
        email: res.email,
        emailVerifiedAt: verifiedAt ?? nowIso(),
      }).catch(() => {});
    }
    return { verifiedEmail: res.email };
  }

  /**
   * Mirrors ONLY the signed-in member's own email, verification timestamp, email notification preference,
   * and TOTP 2FA flag to Supabase via `tf_update_my_email_prefs` (strictly self-scoped for ALL roles including Staff & Viewer).
   */
  public async syncMyEmailPreferences(
    ctx: AuthContext,
    prefs: {
      email?: string;
      emailVerifiedAt?: string | null;
      emailNotificationsEnabled?: boolean;
      totpEnabled?: boolean;
    },
  ): Promise<boolean> {
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return false;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return false;
    try {
      await this.transport.callRpc<{ ok: boolean }>(
        { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
        'tf_update_my_email_prefs',
        {
          p_business_id: ctx.businessId,
          p_session_token: binding.sessionToken,
          p_email: prefs.email ?? null,
          p_email_verified_at: prefs.emailVerifiedAt ?? null,
          p_email_notifications_enabled:
            prefs.emailNotificationsEnabled === undefined ? null : prefs.emailNotificationsEnabled,
          p_totp_enabled: prefs.totpEnabled === undefined ? null : prefs.totpEnabled,
        },
      );
      return true;
    } catch {
      // Offline or older schema — local email & preferences stay persisted safely
      return false;
    }
  }

  /**
   * Recovers a forgotten password by verifying a real Supabase Auth Email OTP first,
   * then updating the local PBKDF2 password hash atomically.
   */
  public async recoverPasswordViaSupabaseEmailOtp(params: {
    identifier: string;
    email: string;
    otpCode: string;
    newPassword: string;
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<{ username: string; email: string }> {
    const { verifiedEmail } = await this.verifyEmailVerificationOtp({
      email: params.email,
      otpCode: params.otpCode,
      overrideSupabaseUrl: params.overrideSupabaseUrl,
      overrideSupabaseKey: params.overrideSupabaseKey,
    });
    return await this.auth.resetPasswordWithVerifiedEmail({
      identifier: params.identifier,
      verifiedEmail,
      newPassword: params.newPassword,
    });
  }

  /**
   * Recovers a forgotten password after clicking a Supabase Magic Link redirect (`#access_token=...`).
   */
  public async recoverPasswordViaSupabaseMagicLink(params: {
    identifier: string;
    accessToken: string;
    newPassword: string;
    overrideSupabaseUrl?: string;
    overrideSupabaseKey?: string;
  }): Promise<{ username: string; email: string }> {
    const { verifiedEmail } = await this.verifyEmailMagicLinkToken({
      accessToken: params.accessToken,
      overrideSupabaseUrl: params.overrideSupabaseUrl,
      overrideSupabaseKey: params.overrideSupabaseKey,
    });
    return await this.auth.resetPasswordWithVerifiedEmail({
      identifier: params.identifier || verifiedEmail,
      verifiedEmail,
      newPassword: params.newPassword,
    });
  }

  public async upsertPushSubscription(
    ctx: AuthContext,
    subscription: { endpoint: string; p256dh: string; auth: string },
  ): Promise<void> {
    const endpoint = await this.requireEndpointConfig();
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) {
      throw new ValidationError(
        'Aktifkan "Sinkronisasi Online (Supabase)" pada usaha ini terlebih dahulu sebelum mengaktifkan Web Push latar belakang.',
      );
    }
    await this.transport.callRpc<{ ok: boolean }>(endpoint, 'tf_upsert_push_subscription', {
      p_business_id: ctx.businessId,
      p_session_token: binding.sessionToken,
      p_endpoint: subscription.endpoint,
      p_p256dh: subscription.p256dh,
      p_auth: subscription.auth,
      p_user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 200) : 'web',
    });
  }

  public async deletePushSubscription(ctx: AuthContext, pushEndpoint?: string): Promise<void> {
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return;
    await this.transport.callRpc<{ ok: boolean }>(
      { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
      'tf_delete_push_subscription',
      {
        p_business_id: ctx.businessId,
        p_session_token: binding.sessionToken,
        p_endpoint: pushEndpoint ?? null,
      },
    );
  }

  /**
   * Enqueues a server-side Web Push + Free Email ($0) reminder on Supabase
   * (best-effort; never blocks offline-first operation).
   */
  public async enqueuePushReminder(
    ctx: AuthContext,
    input: {
      sourceKey: string;
      targetMemberId?: string | null;
      title: string;
      body: string;
      route?: string;
      entityId?: string | null;
      scheduledFor: string;
      sendEmail?: boolean;
    },
  ): Promise<boolean> {
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return false;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return false;
    try {
      await this.transport.callRpc<{ ok: boolean }>(
        { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
        'tf_enqueue_push_reminder',
        {
          p_business_id: ctx.businessId,
          p_session_token: binding.sessionToken,
          p_source_key: input.sourceKey,
          p_target_member_id: input.targetMemberId ?? null,
          p_title: input.title,
          p_body: input.body,
          p_route: input.route ?? 'calendar',
          p_entity_id: input.entityId ?? null,
          p_scheduled_for: input.scheduledFor,
          p_send_email: input.sendEmail ?? true,
        },
      );
      return true;
    } catch {
      // Offline or push SQL not yet deployed — local OS/Web notifications remain active
      return false;
    }
  }

  public async cancelPushReminder(ctx: AuthContext, sourceKey: string): Promise<void> {
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return;
    try {
      await this.transport.callRpc<{ ok: boolean }>(
        { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
        'tf_cancel_push_reminder',
        {
          p_business_id: ctx.businessId,
          p_session_token: binding.sessionToken,
          p_source_key: sourceKey,
        },
      );
    } catch {
      // Safe no-op when offline
    }
  }

  public async getPushQueueStatus(
    ctx: AuthContext,
  ): Promise<{ activeSubscriptions: number; pendingPushes: number } | null> {
    const binding = await this.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) return null;
    const cfg = await this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return null;
    try {
      const res = await this.transport.callRpc<{
        ok: boolean;
        active_subscriptions?: number;
        pending_pushes?: number;
      }>(
        { supabaseUrl: cfg.supabaseUrl, supabaseKey: cfg.supabaseKey },
        'tf_list_push_status',
        {
          p_business_id: ctx.businessId,
          p_session_token: binding.sessionToken,
        },
      );
      return {
        activeSubscriptions: Number(res.active_subscriptions ?? 0),
        pendingPushes: Number(res.pending_pushes ?? 0),
      };
    } catch {
      return null;
    }
  }

  /**
   * Helper for ensuring a business member has a synced user profile record locally
   * (used when viewing team workload across devices).
   */
  public async ensureMemberSyncIntegrity(businessId: string): Promise<BusinessMember[]> {
    return this.memberRepo.list(businessId);
  }

  public async getActiveBusinessSummary(businessId: string): Promise<Business | null> {
    return this.businessRepo.getById(businessId);
  }
}

export { IntegrityError };
