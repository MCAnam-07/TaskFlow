import type { AuditLog, BusinessMember, RoleCode } from '@/domain/entities/types';
import {
  LicensePolicyError,
  NotFoundError,
  ValidationError,
} from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  createMemberSchema,
  parseOrThrow,
  updateEmailSchema,
} from '@/domain/schemas/validation';
import { evaluateLicensePolicy, isTaskOverdue } from '@/domain/services/domain-calculators';
import { hashSecret } from '@/infrastructure/crypto/crypto.service';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { AuditService } from './audit.service';

export interface MemberWorkloadSummary {
  member: BusinessMember;
  emailVerifiedAt: string | null;
  emailNotificationsEnabled: boolean;
  openTasks: number;
  inProgressTasks: number;
  completedTasks: number;
  overdueTasks: number;
  completionRate: number;
}

export class TeamService {
  private readonly storage: StorageAdapter;
  private readonly memberRepo: TenantRepository<'business_members'>;
  private readonly userRepo: GlobalRepository<'users'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly licenseRepo: GlobalRepository<'license_records'>;
  private readonly auditService: AuditService;

  constructor(storage: StorageAdapter, auditService: AuditService) {
    this.storage = storage;
    this.memberRepo = new TenantRepository(storage, 'business_members');
    this.userRepo = new GlobalRepository(storage, 'users');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.licenseRepo = new GlobalRepository(storage, 'license_records');
    this.auditService = auditService;
  }

  public async listMembers(ctx: AuthContext): Promise<BusinessMember[]> {
    assertPermission(ctx, 'team:read');
    const members = await this.memberRepo.list(ctx.businessId);
    return members.sort((a, b) => a.full_name.localeCompare(b.full_name));
  }

  public async getWorkloadSummaries(ctx: AuthContext): Promise<MemberWorkloadSummary[]> {
    assertPermission(ctx, 'team:read');
    const [members, tasks, users] = await Promise.all([
      this.memberRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
      this.userRepo.getAll(),
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));
    const now = nowIso();

    return members.map((member) => {
      const assigned = tasks.filter(
        (t) => t.assignee_member_id === member.id && t.status !== 'cancelled',
      );
      const completedTasks = assigned.filter((t) => t.status === 'completed').length;
      const inProgressTasks = assigned.filter((t) => t.status === 'in_progress').length;
      const openTasks = assigned.filter((t) => t.status !== 'completed').length;
      const overdueTasks = assigned.filter((t) => isTaskOverdue(t, now)).length;
      const completionRate =
        assigned.length === 0 ? 0 : Math.round((completedTasks / assigned.length) * 100);
      const linkedUser = userById.get(member.user_id);
      const emailVerifiedAt = member.email_verified_at ?? linkedUser?.email_verified_at ?? null;
      const emailNotificationsEnabled = member.email_notifications_enabled ?? true;

      return {
        member,
        emailVerifiedAt,
        emailNotificationsEnabled,
        openTasks,
        inProgressTasks,
        completedTasks,
        overdueTasks,
        completionRate,
      };
    });
  }

  public async addMember(ctx: AuthContext, input: unknown): Promise<BusinessMember> {
    assertPermission(ctx, 'team:manage');
    const data = parseOrThrow(createMemberSchema, input);

    const existingMembers = await this.memberRepo.list(ctx.businessId);
    const activeMembers = existingMembers.filter((m) => m.is_active);
    const licenses = await this.licenseRepo.getAll();
    const latestLicense = licenses.sort((a, b) => b.verified_at.localeCompare(a.verified_at))[0] ?? null;
    const policy = evaluateLicensePolicy(latestLicense);
    if (activeMembers.length >= policy.capabilities.maxMembersPerBusiness) {
      throw new LicensePolicyError(
        `Batas anggota aktif untuk paket ${policy.capabilities.label} adalah ${policy.capabilities.maxMembersPerBusiness} orang.`,
      );
    }

    const normalizedEmail = data.email.trim().toLowerCase();
    if (
      existingMembers.some(
        (m) => m.email && m.email.trim().toLowerCase() === normalizedEmail,
      )
    ) {
      throw new ValidationError(
        `Email "${normalizedEmail}" sudah terdaftar pada anggota lain di usaha ini.`,
      );
    }

    const emailLocalPart = normalizedEmail
      .split('@')[0]
      ?.replace(/[^a-z0-9._-]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 20);
    const slugBase =
      emailLocalPart && emailLocalPart.length >= 3
        ? emailLocalPart
        : data.full_name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '.')
            .replace(/^\.+|\.+$/g, '')
            .slice(0, 20) || 'staf';
    const existingUsers = await this.userRepo.getAll({ includeDeleted: true });
    if (
      existingUsers.some(
        (u) => !u.deleted_at && u.email && u.email.trim().toLowerCase() === normalizedEmail,
      )
    ) {
      throw new ValidationError(
        `Email "${normalizedEmail}" sudah digunakan oleh akun lain di perangkat ini.`,
      );
    }

    let username = (data.username?.toLowerCase() || slugBase).trim();
    if (existingUsers.some((u) => u.username.toLowerCase() === username)) {
      if (data.username?.trim()) {
        throw new ValidationError(`Username "${username}" sudah digunakan.`);
      }
      username = `${slugBase.slice(0, 15)}.${generateUuid().slice(0, 4)}`;
    }

    const initialPassword = data.password || 'TaskFlow123!';
    const { hashHex, saltHex } = await hashSecret(initialPassword);
    const userId = generateUuid();
    let createdMember!: BusinessMember;

    await this.storage.transaction(['users', 'business_members', 'audit_logs'], async () => {
      await this.userRepo.create({
        id: userId,
        username,
        email: normalizedEmail,
        email_verified_at: null,
        full_name: data.full_name,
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
        last_login_at: null,
        created_by: ctx.userId,
      });

      createdMember = await this.memberRepo.create(ctx.businessId, ctx.userId, {
        user_id: userId,
        role_code: data.role_code,
        full_name: data.full_name,
        email: normalizedEmail,
        email_verified_at: null,
        email_notifications_enabled: data.email_notifications_enabled ?? true,
        phone: data.phone,
        job_title: data.job_title,
        is_active: true,
        joined_at: nowIso(),
      });

      await this.auditService.record(ctx, {
        module: 'team',
        entityType: 'business_member',
        entityId: createdMember.id,
        action: 'created',
        summary: `Anggota "${data.full_name}" (${normalizedEmail}) ditambahkan dengan peran ${data.role_code}.`,
      });
    });

    return createdMember;
  }

  public async updateMember(
    ctx: AuthContext,
    memberId: string,
    patch: Partial<{
      full_name: string;
      email: string;
      email_notifications_enabled: boolean;
      phone: string;
      job_title: string;
      role_code: RoleCode;
      is_active: boolean;
    }>,
  ): Promise<BusinessMember> {
    assertPermission(ctx, 'team:manage');
    const existing = await this.memberRepo.getById(ctx.businessId, memberId);
    if (!existing) throw new NotFoundError('Anggota Tim', memberId);

    // Prevent removing or deactivating the last active Owner
    if (
      existing.role_code === 'owner' &&
      ((patch.role_code && patch.role_code !== 'owner') || patch.is_active === false)
    ) {
      const owners = (await this.memberRepo.list(ctx.businessId)).filter(
        (m) => m.role_code === 'owner' && m.is_active && m.id !== memberId,
      );
      if (owners.length === 0) {
        throw new ValidationError('Usaha harus memiliki minimal satu Owner yang aktif.');
      }
    }

    const nextPatch: Partial<BusinessMember> = { ...patch };
    let emailChanged = false;
    let normalizedEmail: string | null = null;

    if (patch.email !== undefined) {
      normalizedEmail = parseOrThrow(updateEmailSchema, patch.email);
      const prevEmail = (existing.email ?? '').trim().toLowerCase();
      emailChanged = normalizedEmail !== prevEmail;
      if (emailChanged) {
        const siblings = await this.memberRepo.list(ctx.businessId);
        if (
          siblings.some(
            (m) => m.id !== memberId && m.email && m.email.trim().toLowerCase() === normalizedEmail,
          )
        ) {
          throw new ValidationError(
            `Email "${normalizedEmail}" sudah digunakan anggota lain di usaha ini.`,
          );
        }
        nextPatch.email = normalizedEmail;
        nextPatch.email_verified_at = null;
      } else {
        nextPatch.email = normalizedEmail;
      }
    }

    const updated = await this.memberRepo.update(ctx.businessId, memberId, nextPatch);

    if (normalizedEmail !== null) {
      const linkedUser = await this.userRepo.getById(existing.user_id);
      if (linkedUser) {
        await this.userRepo.update(linkedUser.id, {
          email: normalizedEmail,
          email_verified_at: emailChanged ? null : (linkedUser.email_verified_at ?? null),
        });
      }
    }

    await this.auditService.record(ctx, {
      module: 'team',
      entityType: 'business_member',
      entityId: memberId,
      action: 'updated',
      summary: `Data anggota "${updated.full_name}" diperbarui (peran: ${updated.role_code}, email: ${updated.email || '-'}, aktif: ${updated.is_active ? 'Ya' : 'Tidak'}).`,
    });
    return updated;
  }

  public async getActivityHistory(ctx: AuthContext, limit = 50): Promise<AuditLog[]> {
    assertPermission(ctx, 'team:read');
    const repo = new TenantRepository(this.storage, 'audit_logs');
    const logs = await repo.list(ctx.businessId);
    return logs.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  }
}
