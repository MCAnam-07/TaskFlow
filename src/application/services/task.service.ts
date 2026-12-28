import type {
  AuditLog,
  RecurrenceFrequency,
  RecurringSchedule,
  Task,
  TaskAttachment,
  TaskChecklist,
  TaskComment,
  TaskLabel,
  TaskPriority,
  TaskStatus,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  createTaskSchema,
  parseOrThrow,
  validateAttachmentFile,
} from '@/domain/schemas/validation';
import {
  computeNextOccurrence,
  isTaskOverdue,
} from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';
import type { NotificationService } from './notification.service';
import type { ProjectService } from './project.service';

export interface TaskFilterOptions {
  search?: string;
  status?: TaskStatus | 'all';
  priority?: TaskPriority | 'all';
  assigneeMemberId?: string | 'all';
  projectId?: string | 'all';
  labelId?: string | 'all';
  myTasksOnly?: boolean;
  overdueOnly?: boolean;
}

export interface TaskDetailBundle {
  task: Task;
  checklists: TaskChecklist[];
  comments: TaskComment[];
  attachments: TaskAttachment[];
  recurringSchedule: RecurringSchedule | null;
  history: AuditLog[];
}

export class TaskService {
  private readonly storage: StorageAdapter;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly checklistRepo: TenantRepository<'task_checklists'>;
  private readonly commentRepo: TenantRepository<'task_comments'>;
  private readonly attachmentRepo: TenantRepository<'task_attachments'>;
  private readonly labelRepo: TenantRepository<'task_labels'>;
  private readonly recurringRepo: TenantRepository<'recurring_schedules'>;
  private readonly projectService: ProjectService;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;
  private notificationService: NotificationService | null = null;

  constructor(
    storage: StorageAdapter,
    projectService: ProjectService,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.checklistRepo = new TenantRepository(storage, 'task_checklists');
    this.commentRepo = new TenantRepository(storage, 'task_comments');
    this.attachmentRepo = new TenantRepository(storage, 'task_attachments');
    this.labelRepo = new TenantRepository(storage, 'task_labels');
    this.recurringRepo = new TenantRepository(storage, 'recurring_schedules');
    this.projectService = projectService;
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  public setNotificationService(service: NotificationService): void {
    this.notificationService = service;
  }

  private async syncTaskAlarmSafely(ctx: AuthContext, task: Task): Promise<void> {
    if (!this.notificationService) return;
    try {
      await this.notificationService.syncTaskDeadlineAlarm(ctx, task);
    } catch {
      // Best-effort alarm scheduling must never interrupt offline task writes
    }
  }

  public async listTasks(ctx: AuthContext, filter?: TaskFilterOptions): Promise<Task[]> {
    assertPermission(ctx, 'task:read');
    let tasks = await this.taskRepo.list(ctx.businessId);
    const now = nowIso();

    if (filter?.search?.trim()) {
      const q = filter.search.trim().toLowerCase();
      tasks = tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q),
      );
    }
    if (filter?.status && filter.status !== 'all') {
      tasks = tasks.filter((t) => t.status === filter.status);
    }
    if (filter?.priority && filter.priority !== 'all') {
      tasks = tasks.filter((t) => t.priority === filter.priority);
    }
    if (filter?.assigneeMemberId && filter.assigneeMemberId !== 'all') {
      tasks = tasks.filter((t) => t.assignee_member_id === filter.assigneeMemberId);
    }
    if (filter?.projectId && filter.projectId !== 'all') {
      tasks = tasks.filter((t) => t.project_id === filter.projectId);
    }
    if (filter?.labelId && filter.labelId !== 'all') {
      tasks = tasks.filter((t) => t.label_ids.includes(filter.labelId!));
    }
    if (filter?.myTasksOnly) {
      tasks = tasks.filter((t) => t.assignee_member_id === ctx.memberId);
    }
    if (filter?.overdueOnly) {
      tasks = tasks.filter((t) => isTaskOverdue(t, now));
    }

    return tasks.sort((a, b) => {
      if (a.position !== b.position) return a.position - b.position;
      return b.created_at.localeCompare(a.created_at);
    });
  }

  public async getTaskDetails(ctx: AuthContext, taskId: string): Promise<TaskDetailBundle> {
    assertPermission(ctx, 'task:read');
    const task = await this.taskRepo.getById(ctx.businessId, taskId);
    if (!task) throw new NotFoundError('Tugas', taskId);

    const [allChecklists, allComments, allAttachments, history] = await Promise.all([
      this.checklistRepo.list(ctx.businessId),
      this.commentRepo.list(ctx.businessId),
      this.attachmentRepo.list(ctx.businessId),
      this.auditService.listByEntity(ctx, 'task', taskId),
    ]);

    const recurringSchedule = task.recurring_schedule_id
      ? await this.recurringRepo.getById(ctx.businessId, task.recurring_schedule_id)
      : null;

    return {
      task,
      checklists: allChecklists
        .filter((c) => c.task_id === taskId)
        .sort((a, b) => a.position - b.position),
      comments: allComments
        .filter((c) => c.task_id === taskId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
      attachments: allAttachments.filter((a) => a.task_id === taskId),
      recurringSchedule,
      history,
    };
  }

  public async createTask(
    ctx: AuthContext,
    input: unknown,
    options?: {
      eventDepth?: number;
      skipAutomationEmit?: boolean;
      initialChecklists?: string[];
    },
  ): Promise<Task> {
    assertPermission(ctx, 'task:create');
    const data = parseOrThrow(createTaskSchema, input);

    if (
      data.assignee_member_id &&
      data.assignee_member_id !== ctx.memberId
    ) {
      assertPermission(ctx, 'task:assign');
    }

    const taskId = generateUuid();
    let recurringId: string | null = null;
    let created!: Task;

    await this.storage.transaction(
      ['tasks', 'task_checklists', 'recurring_schedules', 'projects', 'audit_logs'],
      async () => {
        if (data.recurrence) {
          const baseDate = data.due_date ?? nowIso();
          const rec = await this.recurringRepo.create(ctx.businessId, ctx.userId, {
            name: `Pengulangan: ${data.title}`,
            entity_type: 'task',
            entity_id: taskId,
            frequency: data.recurrence.frequency,
            interval_value: data.recurrence.interval_value,
            next_run_at: computeNextOccurrence(
              baseDate,
              data.recurrence.frequency,
              data.recurrence.interval_value,
            ),
            last_run_at: baseDate,
            end_date: data.recurrence.end_date,
            is_active: true,
          });
          recurringId = rec.id;
        }

        const existingTasks = await this.taskRepo.list(ctx.businessId);
        created = await this.taskRepo.create(ctx.businessId, ctx.userId, {
          id: taskId,
          title: data.title,
          description: data.description,
          priority: data.priority,
          status: data.status,
          assignee_member_id: data.assignee_member_id,
          project_id: data.project_id,
          due_date: data.due_date,
          start_date: data.start_date,
          completed_at: data.status === 'completed' ? nowIso() : null,
          label_ids: data.label_ids,
          recurring_schedule_id: recurringId,
          linked_entity_type: data.linked_entity_type,
          linked_entity_id: data.linked_entity_id,
          estimated_minutes: data.estimated_minutes,
          position: existingTasks.length,
        });

        if (options?.initialChecklists && options.initialChecklists.length > 0) {
          for (let i = 0; i < options.initialChecklists.length; i += 1) {
            await this.checklistRepo.create(ctx.businessId, ctx.userId, {
              task_id: taskId,
              title: options.initialChecklists[i],
              is_completed: false,
              position: i,
              completed_at: null,
            });
          }
        }

        if (created.project_id) {
          await this.projectService.recalculateProgress(ctx.businessId, created.project_id);
        }

        await this.auditService.record(ctx, {
          module: 'productivity',
          entityType: 'task',
          entityId: taskId,
          action: 'created',
          summary: `Tugas "${created.title}" dibuat (${created.priority}).`,
        });
      },
    );

    if (!options?.skipAutomationEmit) {
      await this.eventBus.emit({
        triggerType: 'task_created',
        businessId: ctx.businessId,
        entityType: 'task',
        entityId: created.id,
        payload: {
          taskId: created.id,
          title: created.title,
          status: created.status,
          priority: created.priority,
          assignee_id: created.assignee_member_id,
          due_date: created.due_date,
          business_id: ctx.businessId,
        },
        context: ctx,
        depth: options?.eventDepth ?? 0,
        sourceEventKey: `task_created:${created.id}`,
      });
    }

    await this.syncTaskAlarmSafely(ctx, created);
    if (this.notificationService && created.assignee_member_id && created.assignee_member_id !== ctx.memberId) {
      await this.notificationService.notifyTaskAssigned(ctx, created).catch(() => {});
    }
    return created;
  }

  public async updateTask(
    ctx: AuthContext,
    taskId: string,
    patch: Partial<{
      title: string;
      description: string;
      priority: TaskPriority;
      status: TaskStatus;
      assignee_member_id: string | null;
      project_id: string | null;
      due_date: string | null;
      start_date: string | null;
      label_ids: string[];
      estimated_minutes: number | null;
      position: number;
    }>,
    options?: { expectedVersion?: number; eventDepth?: number; skipAutomationEmit?: boolean },
  ): Promise<Task> {
    assertPermission(ctx, 'task:update');
    const existing = await this.taskRepo.getById(ctx.businessId, taskId);
    if (!existing) throw new NotFoundError('Tugas', taskId);

    if (
      patch.assignee_member_id !== undefined &&
      patch.assignee_member_id !== existing.assignee_member_id
    ) {
      assertPermission(ctx, 'task:assign');
    }

    const becameCompleted = existing.status !== 'completed' && patch.status === 'completed';
    const nextCompletedAt =
      patch.status === undefined
        ? existing.completed_at
        : patch.status === 'completed'
          ? nowIso()
          : null;

    let updated!: Task;

    await this.storage.transaction(
      ['tasks', 'projects', 'recurring_schedules', 'task_checklists', 'audit_logs'],
      async () => {
        updated = await this.taskRepo.update(
          ctx.businessId,
          taskId,
          {
            ...patch,
            completed_at: nextCompletedAt,
          },
          options?.expectedVersion,
        );

        const affectedProjects = new Set<string>();
        if (existing.project_id) affectedProjects.add(existing.project_id);
        if (updated.project_id) affectedProjects.add(updated.project_id);
        for (const pid of affectedProjects) {
          await this.projectService.recalculateProgress(ctx.businessId, pid);
        }

        // If a recurring task was just completed, spawn its next scheduled instance automatically!
        if (becameCompleted && updated.recurring_schedule_id) {
          await this.spawnNextRecurringInstance(ctx, updated);
        }

        await this.auditService.record(ctx, {
          module: 'productivity',
          entityType: 'task',
          entityId: taskId,
          action: becameCompleted ? 'completed' : 'updated',
          summary: becameCompleted
            ? `Tugas "${updated.title}" diselesaikan.`
            : `Tugas "${updated.title}" diperbarui (status: ${updated.status}).`,
        });
      },
    );

    if (becameCompleted && !options?.skipAutomationEmit) {
      await this.eventBus.emit({
        triggerType: 'task_completed',
        businessId: ctx.businessId,
        entityType: 'task',
        entityId: updated.id,
        payload: {
          taskId: updated.id,
          title: updated.title,
          status: updated.status,
          priority: updated.priority,
          assignee_id: updated.assignee_member_id,
          business_id: ctx.businessId,
        },
        context: ctx,
        depth: options?.eventDepth ?? 0,
        sourceEventKey: `task_completed:${updated.id}:${updated.version}`,
      });
    }

    await this.syncTaskAlarmSafely(ctx, updated);
    if (
      this.notificationService &&
      updated.assignee_member_id &&
      updated.assignee_member_id !== existing.assignee_member_id &&
      updated.assignee_member_id !== ctx.memberId
    ) {
      await this.notificationService.notifyTaskAssigned(ctx, updated).catch(() => {});
    }
    return updated;
  }

  private async spawnNextRecurringInstance(ctx: AuthContext, completedTask: Task): Promise<Task | null> {
    if (!completedTask.recurring_schedule_id) return null;
    const schedule = await this.recurringRepo.getById(
      ctx.businessId,
      completedTask.recurring_schedule_id,
    );
    if (!schedule || !schedule.is_active) return null;

    const nextDue = schedule.next_run_at;
    if (schedule.end_date && new Date(nextDue).getTime() > new Date(schedule.end_date).getTime()) {
      await this.recurringRepo.update(ctx.businessId, schedule.id, { is_active: false });
      return null;
    }

    const nextTaskId = generateUuid();
    const nextAfterNext = computeNextOccurrence(
      nextDue,
      schedule.frequency as RecurrenceFrequency,
      schedule.interval_value,
    );

    await this.recurringRepo.update(ctx.businessId, schedule.id, {
      entity_id: nextTaskId,
      last_run_at: nextDue,
      next_run_at: nextAfterNext,
    });

    const spawned = await this.taskRepo.create(ctx.businessId, ctx.userId, {
      id: nextTaskId,
      title: completedTask.title,
      description: completedTask.description,
      priority: completedTask.priority,
      status: 'todo',
      assignee_member_id: completedTask.assignee_member_id,
      project_id: completedTask.project_id,
      due_date: nextDue,
      start_date: nowIso(),
      completed_at: null,
      label_ids: [...completedTask.label_ids],
      recurring_schedule_id: schedule.id,
      linked_entity_type: completedTask.linked_entity_type,
      linked_entity_id: completedTask.linked_entity_id,
      estimated_minutes: completedTask.estimated_minutes,
      position: completedTask.position + 1,
    });

    // Clone checklist items unchecked for the next occurrence
    const prevChecklists = (await this.checklistRepo.list(ctx.businessId)).filter(
      (c) => c.task_id === completedTask.id,
    );
    for (const item of prevChecklists) {
      await this.checklistRepo.create(ctx.businessId, ctx.userId, {
        task_id: spawned.id,
        title: item.title,
        is_completed: false,
        position: item.position,
        completed_at: null,
      });
    }

    if (spawned.project_id) {
      await this.projectService.recalculateProgress(ctx.businessId, spawned.project_id);
    }

    await this.syncTaskAlarmSafely(ctx, spawned);
    return spawned;
  }

  public async changeStatus(ctx: AuthContext, taskId: string, status: TaskStatus): Promise<Task> {
    return await this.updateTask(ctx, taskId, { status });
  }

  public async softDeleteTask(ctx: AuthContext, taskId: string): Promise<void> {
    assertPermission(ctx, 'task:delete');
    let deletedTask: Task | null = null;
    await this.storage.transaction(['tasks', 'projects', 'audit_logs'], async () => {
      const deleted = await this.taskRepo.softDelete(ctx.businessId, taskId);
      deletedTask = deleted;
      if (deleted.project_id) {
        await this.projectService.recalculateProgress(ctx.businessId, deleted.project_id);
      }
      await this.auditService.record(ctx, {
        module: 'productivity',
        entityType: 'task',
        entityId: taskId,
        action: 'deleted',
        summary: `Tugas "${deleted.title}" dihapus secara aman.`,
      });
    });
    if (deletedTask) {
      await this.syncTaskAlarmSafely(ctx, deletedTask);
    }
  }

  // Checklists
  public async addChecklistItem(
    ctx: AuthContext,
    taskId: string,
    title: string,
  ): Promise<TaskChecklist> {
    assertPermission(ctx, 'task:update');
    if (!title.trim()) throw new ValidationError('Judul checklist wajib diisi.');
    const task = await this.taskRepo.getById(ctx.businessId, taskId);
    if (!task) throw new NotFoundError('Tugas', taskId);

    const existing = (await this.checklistRepo.list(ctx.businessId)).filter(
      (c) => c.task_id === taskId,
    );
    return await this.checklistRepo.create(ctx.businessId, ctx.userId, {
      task_id: taskId,
      title: title.trim(),
      is_completed: false,
      position: existing.length,
      completed_at: null,
    });
  }

  public async toggleChecklistItem(
    ctx: AuthContext,
    checklistId: string,
  ): Promise<TaskChecklist> {
    assertPermission(ctx, 'task:update');
    const item = await this.checklistRepo.getById(ctx.businessId, checklistId);
    if (!item) throw new NotFoundError('Checklist', checklistId);
    const nextDone = !item.is_completed;
    return await this.checklistRepo.update(ctx.businessId, checklistId, {
      is_completed: nextDone,
      completed_at: nextDone ? nowIso() : null,
    });
  }

  public async deleteChecklistItem(ctx: AuthContext, checklistId: string): Promise<void> {
    assertPermission(ctx, 'task:update');
    await this.checklistRepo.softDelete(ctx.businessId, checklistId);
  }

  // Comments
  public async addComment(
    ctx: AuthContext,
    taskId: string,
    content: string,
  ): Promise<TaskComment> {
    assertPermission(ctx, 'task:update');
    if (!content.trim()) throw new ValidationError('Komentar tidak boleh kosong.');
    const task = await this.taskRepo.getById(ctx.businessId, taskId);
    if (!task) throw new NotFoundError('Tugas', taskId);

    const comment = await this.commentRepo.create(ctx.businessId, ctx.userId, {
      task_id: taskId,
      author_member_id: ctx.memberId,
      author_name: ctx.actorName,
      content: content.trim(),
    });
    await this.auditService.record(ctx, {
      module: 'productivity',
      entityType: 'task',
      entityId: taskId,
      action: 'commented',
      summary: `${ctx.actorName} menambahkan komentar pada "${task.title}".`,
    });
    if (this.notificationService && task.assignee_member_id && task.assignee_member_id !== ctx.memberId) {
      await this.notificationService
        .notifyTaskComment(ctx, task, comment.id, comment.content)
        .catch(() => {});
    }
    return comment;
  }

  // Local Attachments
  public async addAttachment(
    ctx: AuthContext,
    taskId: string,
    file: { fileName: string; mimeType: string; fileSize: number; dataBase64: string },
  ): Promise<TaskAttachment> {
    assertPermission(ctx, 'task:update');
    validateAttachmentFile(file.fileName, file.mimeType, file.fileSize);
    const task = await this.taskRepo.getById(ctx.businessId, taskId);
    if (!task) throw new NotFoundError('Tugas', taskId);

    return await this.attachmentRepo.create(ctx.businessId, ctx.userId, {
      task_id: taskId,
      file_name: file.fileName,
      mime_type: file.mimeType,
      file_size: file.fileSize,
      data_base64: file.dataBase64,
    });
  }

  public async deleteAttachment(ctx: AuthContext, attachmentId: string): Promise<void> {
    assertPermission(ctx, 'task:update');
    await this.attachmentRepo.softDelete(ctx.businessId, attachmentId);
  }

  // Labels
  public async listLabels(ctx: AuthContext): Promise<TaskLabel[]> {
    assertPermission(ctx, 'task:read');
    return await this.labelRepo.list(ctx.businessId);
  }

  public async createLabel(
    ctx: AuthContext,
    name: string,
    color: string,
  ): Promise<TaskLabel> {
    assertPermission(ctx, 'task:create');
    if (!name.trim()) throw new ValidationError('Nama label wajib diisi.');
    return await this.labelRepo.create(ctx.businessId, ctx.userId, {
      name: name.trim(),
      color: color || '#20A88A',
    });
  }

  public async deleteLabel(ctx: AuthContext, labelId: string): Promise<void> {
    assertPermission(ctx, 'task:delete');
    await this.labelRepo.softDelete(ctx.businessId, labelId);
  }
}
