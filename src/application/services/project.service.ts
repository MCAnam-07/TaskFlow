import type { Project, ProjectMember, ProjectStatus, Task } from '@/domain/entities/types';
import { NotFoundError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createProjectSchema, parseOrThrow } from '@/domain/schemas/validation';
import { assertIntegerIdr, calculateProjectProgress } from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';

export interface ProjectSummary extends Project {
  memberIds: string[];
  taskStats: {
    total: number;
    completed: number;
    eligible: number;
    cancelled: number;
  };
}

export class ProjectService {
  private readonly storage: StorageAdapter;
  private readonly projectRepo: TenantRepository<'projects'>;
  private readonly projectMemberRepo: TenantRepository<'project_members'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;

  constructor(
    storage: StorageAdapter,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.projectRepo = new TenantRepository(storage, 'projects');
    this.projectMemberRepo = new TenantRepository(storage, 'project_members');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  public async listProjects(ctx: AuthContext): Promise<ProjectSummary[]> {
    assertPermission(ctx, 'project:read');
    const [projects, members, tasks] = await Promise.all([
      this.projectRepo.list(ctx.businessId),
      this.projectMemberRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
    ]);

    return projects
      .map((p) => {
        const projectTasks = tasks.filter((t) => t.project_id === p.id);
        const calc = calculateProjectProgress(projectTasks);
        const memberIds = members.filter((m) => m.project_id === p.id).map((m) => m.member_id);
        return {
          ...p,
          progress_percent: calc.progressPercent,
          memberIds,
          taskStats: {
            total: projectTasks.length,
            completed: calc.completedCount,
            eligible: calc.eligibleCount,
            cancelled: calc.cancelledCount,
          },
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public async getProjectDetails(
    ctx: AuthContext,
    projectId: string,
  ): Promise<{
    project: Project;
    members: ProjectMember[];
    tasks: Task[];
    progress: ReturnType<typeof calculateProjectProgress>;
  }> {
    assertPermission(ctx, 'project:read');
    const project = await this.projectRepo.getById(ctx.businessId, projectId);
    if (!project) throw new NotFoundError('Proyek', projectId);

    const [allMembers, allTasks] = await Promise.all([
      this.projectMemberRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
    ]);
    const members = allMembers.filter((m) => m.project_id === projectId);
    const tasks = allTasks.filter((t) => t.project_id === projectId);
    const progress = calculateProjectProgress(tasks);

    return {
      project: { ...project, progress_percent: progress.progressPercent },
      members,
      tasks,
      progress,
    };
  }

  public async createProject(ctx: AuthContext, input: unknown): Promise<Project> {
    assertPermission(ctx, 'project:create');
    const data = parseOrThrow(createProjectSchema, input);
    if (data.budget_idr !== null) {
      assertIntegerIdr(data.budget_idr, 'Anggaran proyek');
    }

    const projectId = generateUuid();
    let created!: Project;

    await this.storage.transaction(['projects', 'project_members', 'audit_logs'], async () => {
      created = await this.projectRepo.create(ctx.businessId, ctx.userId, {
        id: projectId,
        name: data.name,
        description: data.description,
        target_description: data.target_description,
        start_date: data.start_date,
        end_date: data.end_date,
        status: data.status,
        progress_percent: 0,
        budget_idr: data.budget_idr,
        notes: data.notes,
        owner_member_id: ctx.memberId,
      });

      const uniqueMembers = Array.from(new Set([ctx.memberId, ...data.member_ids]));
      for (const memberId of uniqueMembers) {
        await this.projectMemberRepo.create(ctx.businessId, ctx.userId, {
          project_id: projectId,
          member_id: memberId,
          project_role: memberId === ctx.memberId ? 'lead' : 'member',
        });
      }

      await this.auditService.record(ctx, {
        module: 'projects',
        entityType: 'project',
        entityId: projectId,
        action: 'created',
        summary: `Proyek "${data.name}" dibuat.`,
      });
    });

    await this.eventBus.emit({
      triggerType: 'project_created',
      businessId: ctx.businessId,
      entityType: 'project',
      entityId: created.id,
      payload: {
        projectId: created.id,
        title: created.name,
        status: created.status,
        endDate: created.end_date,
        business_id: ctx.businessId,
      },
      context: ctx,
      depth: 0,
      sourceEventKey: `project_created:${created.id}`,
    });

    return created;
  }

  public async updateProject(
    ctx: AuthContext,
    projectId: string,
    patch: Partial<{
      name: string;
      description: string;
      target_description: string;
      start_date: string | null;
      end_date: string | null;
      status: ProjectStatus;
      budget_idr: number | null;
      notes: string;
      member_ids: string[];
    }>,
  ): Promise<Project> {
    assertPermission(ctx, 'project:update');
    if (patch.budget_idr !== undefined && patch.budget_idr !== null) {
      assertIntegerIdr(patch.budget_idr, 'Anggaran proyek');
    }

    const { member_ids, ...projectPatch } = patch;
    let updated!: Project;

    await this.storage.transaction(['projects', 'project_members', 'audit_logs'], async () => {
      updated = await this.projectRepo.update(ctx.businessId, projectId, projectPatch);

      if (member_ids) {
        const existing = (await this.projectMemberRepo.list(ctx.businessId)).filter(
          (pm) => pm.project_id === projectId,
        );
        const targetSet = new Set(member_ids);
        for (const ex of existing) {
          if (!targetSet.has(ex.member_id)) {
            await this.projectMemberRepo.softDelete(ctx.businessId, ex.id);
          }
        }
        const existingSet = new Set(existing.map((e) => e.member_id));
        for (const mid of targetSet) {
          if (!existingSet.has(mid)) {
            await this.projectMemberRepo.create(ctx.businessId, ctx.userId, {
              project_id: projectId,
              member_id: mid,
              project_role: 'member',
            });
          }
        }
      }

      await this.auditService.record(ctx, {
        module: 'projects',
        entityType: 'project',
        entityId: projectId,
        action: 'updated',
        summary: `Proyek "${updated.name}" diperbarui.`,
      });
    });

    return updated;
  }

  public async softDeleteProject(ctx: AuthContext, projectId: string): Promise<void> {
    assertPermission(ctx, 'project:delete');
    await this.storage.transaction(['projects', 'audit_logs'], async () => {
      const deleted = await this.projectRepo.softDelete(ctx.businessId, projectId);
      await this.auditService.record(ctx, {
        module: 'projects',
        entityType: 'project',
        entityId: projectId,
        action: 'deleted',
        summary: `Proyek "${deleted.name}" dihapus secara aman.`,
      });
    });
  }

  public async recalculateProgress(businessId: string, projectId: string): Promise<number> {
    const project = await this.projectRepo.getById(businessId, projectId);
    if (!project) return 0;
    const allTasks = await this.taskRepo.list(businessId);
    const projectTasks = allTasks.filter((t) => t.project_id === projectId);
    const { progressPercent } = calculateProjectProgress(projectTasks);
    if (project.progress_percent !== progressPercent) {
      await this.projectRepo.update(businessId, projectId, { progress_percent: progressPercent });
    }
    return progressPercent;
  }
}
