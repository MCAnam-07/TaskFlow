import type { Business, BusinessSettings } from '@/domain/entities/types';
import {
  LicensePolicyError,
  NotFoundError,
  PermissionDeniedError,
} from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createBusinessSchema, parseOrThrow } from '@/domain/schemas/validation';
import { evaluateLicensePolicy } from '@/domain/services/domain-calculators';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { AuditService } from './audit.service';
import type { ActiveSession, AuthService } from './auth.service';
import type { SeedService } from './seed.service';

export class BusinessService {
  private readonly storage: StorageAdapter;
  private readonly businessRepo: GlobalRepository<'businesses'>;
  private readonly settingsRepo: TenantRepository<'business_settings'>;
  private readonly licenseRepo: GlobalRepository<'license_records'>;
  private readonly seedService: SeedService;
  private readonly auditService: AuditService;
  private readonly authService: AuthService;

  constructor(
    storage: StorageAdapter,
    seedService: SeedService,
    auditService: AuditService,
    authService: AuthService,
  ) {
    this.storage = storage;
    this.businessRepo = new GlobalRepository(storage, 'businesses');
    this.settingsRepo = new TenantRepository(storage, 'business_settings');
    this.licenseRepo = new GlobalRepository(storage, 'license_records');
    this.seedService = seedService;
    this.auditService = auditService;
    this.authService = authService;
  }

  public async listUserBusinesses(userId: string): Promise<Business[]> {
    const memberships = (await this.storage.getAll('business_members')).filter(
      (m) => m.user_id === userId && m.is_active,
    );
    const ids = new Set(memberships.map((m) => m.business_id));
    const allBusinesses = await this.businessRepo.getAll();
    return allBusinesses.filter((b) => ids.has(b.id) && b.is_active);
  }

  public async getBusiness(businessId: string): Promise<Business> {
    const biz = await this.businessRepo.getById(businessId);
    if (!biz) throw new NotFoundError('Usaha', businessId);
    return biz;
  }

  public async createBusiness(
    ctx: AuthContext,
    input: unknown,
    includeStarterData = false,
  ): Promise<Business> {
    assertPermission(ctx, 'settings:write');
    const data = parseOrThrow(createBusinessSchema, input);

    // Check license multi-business allowance
    const existingBusinesses = await this.listUserBusinesses(ctx.userId);
    const licenses = await this.licenseRepo.getAll();
    const latestLicense = licenses.sort((a, b) => b.verified_at.localeCompare(a.verified_at))[0] ?? null;
    const policy = evaluateLicensePolicy(latestLicense);
    if (existingBusinesses.length >= policy.capabilities.maxBusinesses) {
      throw new LicensePolicyError(
        `Batas usaha pada paket ${policy.capabilities.label} adalah ${policy.capabilities.maxBusinesses} usaha. Tingkatkan lisensi untuk menambah usaha baru.`,
        { maxBusinesses: policy.capabilities.maxBusinesses },
      );
    }

    const user = await this.authService.getUserById(ctx.userId);
    if (!user) throw new NotFoundError('Pengguna', ctx.userId);

    const businessId = generateUuid();
    const memberId = generateUuid();
    const memberRepo = new TenantRepository(this.storage, 'business_members');
    let created!: Business;

    await this.storage.transaction(['businesses', 'business_members'], async () => {
      created = await this.businessRepo.create({
        id: businessId,
        name: data.name,
        category: data.category,
        phone: data.phone || user.phone,
        email: (data.email || user.email || '').trim().toLowerCase(),
        address: data.address,
        tax_id: data.tax_id,
        currency: 'IDR',
        timezone: data.timezone || 'Asia/Makassar',
        logo_data_url: null,
        is_active: true,
        created_by: ctx.userId,
      });

      await memberRepo.create(businessId, ctx.userId, {
        id: memberId,
        user_id: ctx.userId,
        role_code: 'owner',
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        job_title: 'Pemilik Usaha',
        is_active: true,
        joined_at: nowIso(),
      });
    });

    await this.seedService.seedBusinessDefaults({
      businessId,
      ownerUserId: ctx.userId,
      ownerMemberId: memberId,
      timezone: data.timezone || 'Asia/Makassar',
      includeStarterOperationalData: includeStarterData,
    });

    await this.auditService.record(ctx, {
      module: 'business',
      entityType: 'business',
      entityId: businessId,
      action: 'created',
      summary: `Usaha baru "${data.name}" ditambahkan.`,
    });

    return created;
  }

  public async switchBusiness(userId: string, targetBusinessId: string): Promise<ActiveSession> {
    const members = await this.storage.queryByBusiness('business_members', targetBusinessId);
    const membership = members.find((m) => m.user_id === userId && m.is_active);
    if (!membership) {
      throw new PermissionDeniedError('business:switch', 'non-member');
    }
    const user = await this.authService.getUserById(userId);
    if (!user) throw new NotFoundError('Pengguna', userId);

    const session: ActiveSession = {
      userId,
      businessId: targetBusinessId,
      memberId: membership.id,
      role: membership.role_code,
      actorName: user.full_name,
      username: user.username,
      pinLocked: false,
      loggedInAt: nowIso(),
    };
    await this.authService.persistSession(session);
    return session;
  }

  public async updateBusinessProfile(
    ctx: AuthContext,
    patch: Partial<Pick<Business, 'name' | 'category' | 'phone' | 'email' | 'address' | 'tax_id' | 'timezone' | 'logo_data_url'>>,
  ): Promise<Business> {
    assertPermission(ctx, 'settings:write');
    const updated = await this.businessRepo.update(ctx.businessId, patch);
    if (patch.timezone) {
      const settings = await this.getSettings(ctx);
      if (settings) {
        await this.settingsRepo.update(ctx.businessId, settings.id, { timezone: patch.timezone });
      }
    }
    await this.auditService.record(ctx, {
      module: 'business',
      entityType: 'business',
      entityId: ctx.businessId,
      action: 'updated',
      summary: `Profil usaha "${updated.name}" diperbarui.`,
    });
    return updated;
  }

  public async getSettings(ctx: AuthContext): Promise<BusinessSettings | null> {
    assertPermission(ctx, 'settings:read');
    const list = await this.settingsRepo.list(ctx.businessId);
    return list[0] ?? null;
  }

  public async updateSettings(
    ctx: AuthContext,
    patch: Partial<
      Pick<
        BusinessSettings,
        | 'timezone'
        | 'work_days'
        | 'work_start_time'
        | 'work_end_time'
        | 'auto_backup_enabled'
        | 'auto_backup_interval_days'
        | 'low_stock_alert_enabled'
        | 'default_task_reminder_hours'
        | 'theme_mode'
      >
    >,
  ): Promise<BusinessSettings> {
    assertPermission(ctx, 'settings:write');
    const current = (await this.settingsRepo.list(ctx.businessId))[0];
    if (!current) {
      throw new NotFoundError('BusinessSettings', ctx.businessId);
    }
    const updated = await this.settingsRepo.update(ctx.businessId, current.id, patch);
    if (patch.timezone) {
      await this.businessRepo.update(ctx.businessId, { timezone: patch.timezone });
    }
    await this.auditService.record(ctx, {
      module: 'settings',
      entityType: 'business_settings',
      entityId: updated.id,
      action: 'updated',
      summary: 'Pengaturan operasional usaha diperbarui.',
    });
    return updated;
  }
}
