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
} from '@/domain/schemas/validation';
import { hashSecret, verifySecret } from '@/infrastructure/crypto/crypto.service';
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
    if (existingUsers.some((u) => u.username.toLowerCase() === normalizedUsername)) {
      throw new ValidationError('Username sudah digunakan. Silakan pilih username lain.');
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
        email: data.email,
        full_name: data.fullName,
        phone: data.phone,
        password_hash: hashHex,
        password_salt: saltHex,
        pin_hash: null,
        pin_salt: null,
        pin_enabled: false,
        is_active: true,
        last_login_at: nowIso(),
        created_by: userId,
      });

      createdBusiness = await this.businessRepo.create({
        id: businessId,
        name: data.businessName,
        category: data.businessCategory,
        phone: data.phone,
        email: data.email,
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
        email: data.email,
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
      summary: `Akun lokal "${normalizedUsername}" dan usaha "${data.businessName}" berhasil dibuat.`,
    });

    return { user: createdUser, business: createdBusiness, member: createdMember, session };
  }

  public async login(input: unknown): Promise<ActiveSession> {
    const data = parseOrThrow(loginSchema, input);
    const normalizedUsername = data.username.toLowerCase();
    const users = await this.userRepo.getAll();
    const user = users.find((u) => u.username.toLowerCase() === normalizedUsername);
    if (!user || !user.is_active) {
      throw new AuthError('Username atau password salah.');
    }

    const ok = await verifySecret(data.password, user.password_hash, user.password_salt);
    if (!ok) {
      throw new AuthError('Username atau password salah.');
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
      summary: `${user.full_name} masuk ke TaskFlow UMKM.`,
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
