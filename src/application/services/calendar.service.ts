import type {
  CalendarEntity,
  CalendarEvent,
  RecurringSchedule,
  Reminder,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createEventSchema, parseOrThrow } from '@/domain/schemas/validation';
import { stableNotificationId } from '@/infrastructure/platform/platform.adapter';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { AuditService } from './audit.service';
import type { NotificationService } from './notification.service';

export interface UnifiedCalendarItem {
  id: string;
  sourceType: 'event' | 'task_deadline' | 'reminder' | 'project_deadline';
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string;
  meta: string;
  linkedId: string;
}

export class CalendarService {
  private readonly calendarRepo: TenantRepository<'calendars'>;
  private readonly eventRepo: TenantRepository<'events'>;
  private readonly reminderRepo: TenantRepository<'reminders'>;
  private readonly recurringRepo: TenantRepository<'recurring_schedules'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly projectRepo: TenantRepository<'projects'>;
  private readonly auditService: AuditService;
  private readonly platform: PlatformAdapter;
  private notificationService: NotificationService | null = null;

  constructor(
    storage: StorageAdapter,
    auditService: AuditService,
    platform: PlatformAdapter,
  ) {
    this.calendarRepo = new TenantRepository(storage, 'calendars');
    this.eventRepo = new TenantRepository(storage, 'events');
    this.reminderRepo = new TenantRepository(storage, 'reminders');
    this.recurringRepo = new TenantRepository(storage, 'recurring_schedules');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.projectRepo = new TenantRepository(storage, 'projects');
    this.auditService = auditService;
    this.platform = platform;
  }

  public setNotificationService(service: NotificationService): void {
    this.notificationService = service;
  }

  public async listCalendars(ctx: AuthContext): Promise<CalendarEntity[]> {
    assertPermission(ctx, 'calendar:read');
    return await this.calendarRepo.list(ctx.businessId);
  }

  public async listEvents(ctx: AuthContext): Promise<CalendarEvent[]> {
    assertPermission(ctx, 'calendar:read');
    const events = await this.eventRepo.list(ctx.businessId);
    return events.sort((a, b) => a.start_at.localeCompare(b.start_at));
  }

  public async getUnifiedFeed(
    ctx: AuthContext,
    fromIso?: string,
    toIso?: string,
  ): Promise<UnifiedCalendarItem[]> {
    assertPermission(ctx, 'calendar:read');
    const [events, tasks, reminders, projects] = await Promise.all([
      this.eventRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
      this.reminderRepo.list(ctx.businessId),
      this.projectRepo.list(ctx.businessId),
    ]);

    const items: UnifiedCalendarItem[] = [];

    for (const ev of events) {
      items.push({
        id: `ev-${ev.id}`,
        sourceType: 'event',
        title: ev.title,
        startAt: ev.start_at,
        endAt: ev.end_at,
        allDay: ev.all_day,
        color: '#16324F',
        meta: ev.location || ev.event_type,
        linkedId: ev.id,
      });
    }

    for (const t of tasks) {
      if (!t.due_date || t.status === 'cancelled') continue;
      items.push({
        id: `task-${t.id}`,
        sourceType: 'task_deadline',
        title: `Tenggat: ${t.title}`,
        startAt: t.due_date,
        endAt: t.due_date,
        allDay: true,
        color: t.status === 'completed' ? '#20A88A' : t.priority === 'urgent' ? '#DC2626' : '#F4B942',
        meta: `${t.status} • ${t.priority}`,
        linkedId: t.id,
      });
    }

    for (const r of reminders) {
      if (r.is_dismissed) continue;
      items.push({
        id: `rem-${r.id}`,
        sourceType: 'reminder',
        title: `Pengingat: ${r.title}`,
        startAt: r.remind_at,
        endAt: r.remind_at,
        allDay: false,
        color: '#20A88A',
        meta: r.message,
        linkedId: r.id,
      });
    }

    for (const p of projects) {
      if (!p.end_date || p.status === 'archived') continue;
      items.push({
        id: `proj-${p.id}`,
        sourceType: 'project_deadline',
        title: `Target Proyek: ${p.name}`,
        startAt: p.end_date,
        endAt: p.end_date,
        allDay: true,
        color: '#2563EB',
        meta: `${p.progress_percent}% selesai`,
        linkedId: p.id,
      });
    }

    const filtered = items.filter((item) => {
      const ts = new Date(item.startAt).getTime();
      if (fromIso && ts < new Date(fromIso).getTime()) return false;
      if (toIso && ts > new Date(toIso).getTime()) return false;
      return true;
    });

    return filtered.sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  public async createEvent(ctx: AuthContext, input: unknown): Promise<CalendarEvent> {
    assertPermission(ctx, 'calendar:write');
    const data = parseOrThrow(createEventSchema, input);
    const calendars = await this.calendarRepo.list(ctx.businessId);
    const defaultCal = calendars.find((c) => c.is_default) ?? calendars[0];
    const calendarId = data.calendar_id ?? defaultCal?.id;
    if (!calendarId) throw new NotFoundError('Kalender', 'default');

    const created = await this.eventRepo.create(ctx.businessId, ctx.userId, {
      calendar_id: calendarId,
      title: data.title,
      description: data.description,
      start_at: data.start_at,
      end_at: data.end_at,
      all_day: data.all_day,
      location: data.location,
      event_type: data.event_type,
      linked_task_id: data.linked_task_id,
      linked_project_id: data.linked_project_id,
      recurring_schedule_id: null,
    });

    await this.auditService.record(ctx, {
      module: 'calendar',
      entityType: 'event',
      entityId: created.id,
      action: 'created',
      summary: `Kegiatan "${created.title}" ditambahkan ke kalender.`,
    });

    return created;
  }

  public async deleteEvent(ctx: AuthContext, eventId: string): Promise<void> {
    assertPermission(ctx, 'calendar:write');
    await this.eventRepo.softDelete(ctx.businessId, eventId);
  }

  public async listReminders(ctx: AuthContext): Promise<Reminder[]> {
    assertPermission(ctx, 'calendar:read');
    const list = await this.reminderRepo.list(ctx.businessId);
    return list.sort((a, b) => a.remind_at.localeCompare(b.remind_at));
  }

  public async createReminder(
    ctx: AuthContext,
    input: {
      title: string;
      message?: string;
      remind_at: string;
      linked_entity_type?: Reminder['linked_entity_type'];
      linked_entity_id?: string | null;
      target_member_id?: string | null;
    },
  ): Promise<Reminder> {
    assertPermission(ctx, 'calendar:write');
    if (!input.title.trim()) throw new ValidationError('Judul pengingat wajib diisi.');
    const created = await this.reminderRepo.create(ctx.businessId, ctx.userId, {
      title: input.title.trim(),
      message: input.message?.trim() ?? '',
      remind_at: input.remind_at,
      is_triggered: false,
      is_dismissed: false,
      linked_entity_type: input.linked_entity_type ?? null,
      linked_entity_id: input.linked_entity_id ?? null,
      target_member_id: input.target_member_id ?? ctx.memberId,
    });

    if (this.notificationService) {
      await this.notificationService.scheduleReminderAlarm(ctx, created);
    } else {
      const remindDate = new Date(input.remind_at);
      if (!Number.isNaN(remindDate.getTime()) && remindDate.getTime() > Date.now()) {
        await this.platform.scheduleLocalNotification({
          id: stableNotificationId(`reminder:${created.id}`),
          title: created.title,
          body: created.message || 'Pengingat dari TaskFlow UMKM',
          scheduleAt: remindDate,
          tag: `reminder:${created.id}`,
          route: created.linked_entity_type === 'task' ? 'productivity' : 'calendar',
          entityId: created.linked_entity_id ?? created.id,
          allowWhileIdle: true,
        });
      }
    }

    return created;
  }

  public async dismissReminder(ctx: AuthContext, reminderId: string): Promise<Reminder> {
    assertPermission(ctx, 'calendar:write');
    const updated = await this.reminderRepo.update(ctx.businessId, reminderId, {
      is_dismissed: true,
    });
    if (this.notificationService) {
      await this.notificationService.cancelReminderAlarm(ctx, reminderId);
    } else {
      await this.platform.cancelLocalNotification(stableNotificationId(`reminder:${reminderId}`));
    }
    return updated;
  }

  public async triggerDueReminders(ctx: AuthContext): Promise<Reminder[]> {
    const reminders = await this.reminderRepo.list(ctx.businessId);
    const now = Date.now();
    const triggered: Reminder[] = [];
    for (const r of reminders) {
      if (r.is_dismissed || r.is_triggered) continue;
      if (new Date(r.remind_at).getTime() <= now) {
        const updated = await this.reminderRepo.update(ctx.businessId, r.id, {
          is_triggered: true,
        });
        await this.platform.scheduleLocalNotification({
          id: stableNotificationId(`reminder:${r.id}`),
          title: updated.title,
          body: updated.message || 'Pengingat jadwal TaskFlow UMKM',
          tag: `reminder:${r.id}`,
          route: updated.linked_entity_type === 'task' ? 'productivity' : 'calendar',
          entityId: updated.linked_entity_id ?? updated.id,
          allowWhileIdle: true,
        });
        triggered.push(updated);
      }
    }
    return triggered;
  }

  public async listRecurringSchedules(ctx: AuthContext): Promise<RecurringSchedule[]> {
    assertPermission(ctx, 'calendar:read');
    const items = await this.recurringRepo.list(ctx.businessId);
    return items.sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
  }

  public async getTodayAgenda(ctx: AuthContext): Promise<UnifiedCalendarItem[]> {
    const today = nowIso().slice(0, 10);
    return await this.getUnifiedFeed(ctx, `${today}T00:00:00.000Z`, `${today}T23:59:59.999Z`);
  }
}
