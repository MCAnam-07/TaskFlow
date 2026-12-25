import { describe, expect, it } from 'vitest';
import { DomainEventBus } from '@/application/events/domain-event-bus';
import { AuditService } from '@/application/services/audit.service';
import { AuthService } from '@/application/services/auth.service';
import { CalendarService } from '@/application/services/calendar.service';
import { DocumentService } from '@/application/services/document.service';
import { ProjectService } from '@/application/services/project.service';
import { SeedService } from '@/application/services/seed.service';
import { TaskService } from '@/application/services/task.service';
import { TeamService } from '@/application/services/team.service';
import { PermissionDeniedError, ValidationError } from '@/domain/errors/domain-errors';
import { DefaultPlatformAdapter } from '@/infrastructure/platform/platform.adapter';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { generateUuid } from '@/presentation/lib/utils';

async function setupProductivity() {
  const storage = new DexieStorageAdapter(`tf_prod_${generateUuid()}`);
  await storage.init();
  const eventBus = new DomainEventBus();
  const platform = new DefaultPlatformAdapter();
  const seedService = new SeedService(storage);
  const auditService = new AuditService(storage);
  const authService = new AuthService(storage, seedService, auditService);
  const projectService = new ProjectService(storage, auditService, eventBus);
  const taskService = new TaskService(storage, projectService, auditService, eventBus);
  const calendarService = new CalendarService(storage, auditService, platform);
  const teamService = new TeamService(storage, auditService);
  const documentService = new DocumentService(storage, auditService, taskService);

  const reg = await authService.registerOwnerAndBusiness({
    fullName: 'Dewi Lestari',
    username: 'dewi.owner',
    email: 'dewi@umkm.id',
    phone: '081234',
    password: 'Password123',
    businessName: 'Bakery Dewi',
    businessCategory: 'kuliner',
    timezone: 'Asia/Makassar',
  });

  const ctx = authService.toAuthContext(reg.session);
  return {
    storage,
    ctx,
    projectService,
    taskService,
    calendarService,
    teamService,
    documentService,
  };
}

describe('Phase 2 Productivity Core: Tasks, Projects, Recurring, Calendar, Team & SOP', () => {
  it('supports task lifecycle, checklists, comments, local attachments, assignment, and auto-recalculates project progress', async () => {
    const env = await setupProductivity();

    const staff = await env.teamService.addMember(env.ctx, {
      full_name: 'Raka Pratama',
      job_title: 'Barista',
      role_code: 'staff',
      email: 'raka@umkm.id',
      phone: '082222',
    });

    const project = await env.projectService.createProject(env.ctx, {
      name: 'Peluncuran Menu Ramadhan',
      description: 'Persiapan paket hampers',
      target_description: '100 paket terjual',
      status: 'active',
      budget_idr: 3_000_000,
      member_ids: [staff.id],
    });

    const t1 = await env.taskService.createTask(env.ctx, {
      title: 'Uji resep kue kering',
      priority: 'high',
      status: 'todo',
      project_id: project.id,
      assignee_member_id: staff.id,
      due_date: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const t2 = await env.taskService.createTask(env.ctx, {
      title: 'Cetak stiker kemasan',
      priority: 'normal',
      status: 'todo',
      project_id: project.id,
      assignee_member_id: env.ctx.memberId,
    });
    const t3 = await env.taskService.createTask(env.ctx, {
      title: 'Tugas dibatalkan (tidak dihitung pembagi)',
      priority: 'low',
      status: 'cancelled',
      project_id: project.id,
    });

    // Checklist + comment + attachment
    const chk = await env.taskService.addChecklistItem(env.ctx, t1.id, 'Cek takaran mentega');
    const toggled = await env.taskService.toggleChecklistItem(env.ctx, chk.id);
    expect(toggled.is_completed).toBe(true);

    await env.taskService.addComment(env.ctx, t1.id, 'Sudah siap dicicipi besok pagi.');
    await env.taskService.addAttachment(env.ctx, t1.id, {
      fileName: 'resep.txt',
      mimeType: 'text/plain',
      fileSize: 24,
      dataBase64: 'UmVzZXAgS3VlIEtlcmluZw==',
    });

    // Reject disallowed attachment executable
    await expect(
      env.taskService.addAttachment(env.ctx, t1.id, {
        fileName: 'virus.exe',
        mimeType: 'application/x-msdownload',
        fileSize: 100,
        dataBase64: 'AA==',
      }),
    ).rejects.toThrow(ValidationError);

    // Complete t1 => 1 of 2 eligible tasks completed (t3 is cancelled) => 50% progress
    await env.taskService.changeStatus(env.ctx, t1.id, 'completed');
    const detail = await env.projectService.getProjectDetails(env.ctx, project.id);
    expect(detail.progress.eligibleCount).toBe(2);
    expect(detail.progress.completedCount).toBe(1);
    expect(detail.project.progress_percent).toBe(50);

    // Complete t2 => 100%
    await env.taskService.changeStatus(env.ctx, t2.id, 'completed');
    const detail2 = await env.projectService.getProjectDetails(env.ctx, project.id);
    expect(detail2.project.progress_percent).toBe(100);

    // Verify staff cannot delete tasks (RBAC domain enforcement)
    const staffCtx = {
      ...env.ctx,
      memberId: staff.id,
      userId: staff.user_id,
      role: 'staff' as const,
      actorName: staff.full_name,
    };
    await expect(env.taskService.softDeleteTask(staffCtx, t3.id)).rejects.toThrow(
      PermissionDeniedError,
    );

    // Owner deletes t3 safely
    await env.taskService.softDeleteTask(env.ctx, t3.id);
    const taskBundle = await env.taskService.getTaskDetails(env.ctx, t1.id);
    expect(taskBundle.checklists.length).toBe(1);
    expect(taskBundle.comments.length).toBe(1);
    expect(taskBundle.attachments.length).toBe(1);
    expect(taskBundle.history.length).toBeGreaterThanOrEqual(2);

    await env.storage.close();
  });

  it('automatically spawns next occurrence when completing a recurring task', async () => {
    const env = await setupProductivity();
    const initialDue = '2026-12-26T09:00:00.000Z';

    const recurringTask = await env.taskService.createTask(
      env.ctx,
      {
        title: 'Bersihkan etalase harian',
        priority: 'normal',
        status: 'todo',
        due_date: initialDue,
        recurrence: { frequency: 'daily', interval_value: 1, end_date: null },
      },
      { initialChecklists: ['Lap kaca', 'Pel lantai'] },
    );

    await env.taskService.changeStatus(env.ctx, recurringTask.id, 'completed');

    const tasks = await env.taskService.listTasks(env.ctx, { search: 'Bersihkan etalase harian' });
    expect(tasks.length).toBe(2);
    const nextInstance = tasks.find((t) => t.id !== recurringTask.id)!;
    expect(nextInstance.status).toBe('todo');
    expect(nextInstance.due_date).toBe('2026-12-27T09:00:00.000Z');

    const nextDetails = await env.taskService.getTaskDetails(env.ctx, nextInstance.id);
    expect(nextDetails.checklists.length).toBe(2);
    expect(nextDetails.checklists.every((c) => !c.is_completed)).toBe(true);

    await env.storage.close();
  });

  it('merges calendar events, task deadlines, and reminders; generates tasks from SOP templates', async () => {
    const env = await setupProductivity();
    const sops = await env.documentService.listSops(env.ctx);
    expect(sops.length).toBe(7);

    const openingSop = sops.find((s) => s.document.template_key === 'sop_pembukaan_usaha')!;
    const sopTask = await env.documentService.createTaskFromSop(env.ctx, openingSop.document.id);
    const bundle = await env.taskService.getTaskDetails(env.ctx, sopTask.id);
    expect(bundle.checklists.length).toBe(openingSop.steps.length);

    await env.calendarService.createEvent(env.ctx, {
      title: 'Briefing Pagi Tim',
      start_at: '2026-12-26T08:00:00.000Z',
      end_at: '2026-12-26T08:30:00.000Z',
      event_type: 'meeting',
    });
    await env.calendarService.createReminder(env.ctx, {
      title: 'Cek tagihan listrik',
      remind_at: '2026-12-26T10:00:00.000Z',
    });

    const feed = await env.calendarService.getUnifiedFeed(env.ctx);
    expect(feed.some((i) => i.sourceType === 'event')).toBe(true);
    expect(feed.some((i) => i.sourceType === 'reminder')).toBe(true);
    expect(feed.some((i) => i.sourceType === 'task_deadline')).toBe(true);

    const workloads = await env.teamService.getWorkloadSummaries(env.ctx);
    expect(workloads.length).toBe(1);
    expect(workloads[0].openTasks).toBeGreaterThanOrEqual(1);

    await env.storage.close();
  });
});
