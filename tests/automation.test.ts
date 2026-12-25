import { describe, expect, it } from 'vitest';
import { DomainEventBus } from '@/application/events/domain-event-bus';
import { AuditService } from '@/application/services/audit.service';
import { AuthService } from '@/application/services/auth.service';
import { AutomationService } from '@/application/services/automation.service';
import { CalendarService } from '@/application/services/calendar.service';
import { ProjectService } from '@/application/services/project.service';
import { SeedService } from '@/application/services/seed.service';
import { TaskService } from '@/application/services/task.service';
import { DefaultPlatformAdapter } from '@/infrastructure/platform/platform.adapter';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { generateUuid } from '@/presentation/lib/utils';

async function setupAutomation() {
  const storage = new DexieStorageAdapter(`tf_auto_${generateUuid()}`);
  await storage.init();
  const eventBus = new DomainEventBus();
  const platform = new DefaultPlatformAdapter();
  const seedService = new SeedService(storage);
  const auditService = new AuditService(storage);
  const authService = new AuthService(storage, seedService, auditService);
  const projectService = new ProjectService(storage, auditService, eventBus);
  const taskService = new TaskService(storage, projectService, auditService, eventBus);
  const calendarService = new CalendarService(storage, auditService, platform);
  const automationService = new AutomationService(
    storage,
    taskService,
    calendarService,
    auditService,
    platform,
    eventBus,
  );

  const reg = await authService.registerOwnerAndBusiness({
    fullName: 'Andi Wijaya',
    username: 'andi.owner',
    email: 'andi@umkm.id',
    phone: '081234',
    password: 'Password123',
    businessName: 'Toko Andi Makmur',
    businessCategory: 'retail',
    timezone: 'Asia/Makassar',
  });
  const ctx = authService.toAuthContext(reg.session);
  return { storage, ctx, eventBus, platform, taskService, calendarService, automationService };
}

describe('Phase 3 Automation Engine: Triggers, Conditions, Idempotency, Retries & Loop Protection', () => {
  it('executes matching rule on trigger, respects condition filtering, and prevents duplicate actions with idempotency key', async () => {
    const env = await setupAutomation();

    const created = await env.automationService.createRule(env.ctx, {
      name: 'Notifikasi Tugas Mendesak',
      description: 'Buat pengingat jika tugas mendesak dibuat',
      triggers: [{ trigger_type: 'task_created' }],
      conditions: [{ field: 'priority', operator: 'equals', expected_value: 'urgent' }],
      actions: [
        {
          action_type: 'create_reminder',
          config: { titleTemplate: 'Segera tangani: {{title}}' },
        },
      ],
    });

    // 1. Normal priority task should NOT trigger reminder
    await env.taskService.createTask(env.ctx, {
      title: 'Tugas biasa',
      priority: 'normal',
      status: 'todo',
    });
    expect((await env.calendarService.listReminders(env.ctx)).length).toBe(0);

    // 2. Urgent task SHOULD trigger reminder
    const urgentTask = await env.taskService.createTask(env.ctx, {
      title: 'Perbaiki kulkas pajangan',
      priority: 'urgent',
      status: 'todo',
    });
    expect((await env.calendarService.listReminders(env.ctx)).length).toBe(1);

    // 3. Replaying the exact same sourceEventKey MUST be skipped (duplicate prevention)
    const replayRes = await env.automationService.handleDomainEvent({
      triggerType: 'task_created',
      businessId: env.ctx.businessId,
      entityType: 'task',
      entityId: urgentTask.id,
      payload: {
        taskId: urgentTask.id,
        title: urgentTask.title,
        priority: 'urgent',
        business_id: env.ctx.businessId,
      },
      context: env.ctx,
      depth: 0,
      sourceEventKey: `task_created:${urgentTask.id}`,
    });

    const replayForRule = replayRes.find((r) => r.ruleId === created.rule.id);
    expect(replayForRule?.status).toBe('skipped');
    expect((await env.calendarService.listReminders(env.ctx)).length).toBe(1);

    await env.storage.close();
  });

  it('prevents infinite loops when a task_created rule creates another task', async () => {
    const env = await setupAutomation();

    await env.automationService.createRule(env.ctx, {
      name: 'Rule Berpotensi Loop',
      description: 'Saat tugas dibuat, buat tugas tindak lanjut',
      triggers: [{ trigger_type: 'task_created' }],
      conditions: [],
      actions: [
        {
          action_type: 'create_task',
          config: { titleTemplate: 'Tindak lanjut: {{title}}' },
        },
      ],
    });

    const beforeCount = (await env.taskService.listTasks(env.ctx)).length;
    await env.taskService.createTask(env.ctx, {
      title: 'Pemicu Awal',
      priority: 'normal',
      status: 'todo',
    });

    const afterTasks = await env.taskService.listTasks(env.ctx);
    // Should create ONLY 1 follow-up task (blocked on recursive re-entry!) instead of infinite tasks
    expect(afterTasks.length - beforeCount).toBe(2);

    const logs = await env.automationService.listLogs(env.ctx);
    expect(logs.some((l) => l.status === 'loop_blocked')).toBe(true);

    await env.storage.close();
  });

  it('supports limited retry behavior and dry-run manual rule testing', async () => {
    const env = await setupAutomation();

    const created = await env.automationService.createRule(env.ctx, {
      name: 'Uji Retry Terbatas',
      description: 'Memverifikasi retry terbatas hingga sukses pada percobaan ke-2',
      max_retries: 2,
      triggers: [{ trigger_type: 'expense_recorded' }],
      conditions: [{ field: 'transaction_amount', operator: 'gte', expected_value: '500000' }],
      actions: [
        {
          action_type: 'create_notification',
          config: { titleTemplate: 'Pengeluaran Besar', bodyTemplate: 'Nominal Rp {{transaction_amount}}' },
        },
      ],
    });

    // Dry-run test should log dry_run without triggering real notification
    const dryRes = await env.automationService.testRuleManually(
      env.ctx,
      created.rule.id,
      { transaction_amount: 750000 },
      true,
    );
    expect(dryRes.status).toBe('dry_run');
    expect(env.platform.deliveredNotifications.length).toBe(0);

    // Inject transient failure on attempt 1, succeed on attempt 2
    env.automationService.setTestFailureInjector((_type, attempt) => {
      if (attempt === 1) throw new Error('Simulasi error sementara percobaan 1');
    });

    const liveRes = await env.automationService.handleDomainEvent({
      triggerType: 'expense_recorded',
      businessId: env.ctx.businessId,
      entityType: 'financial_transaction',
      entityId: 'tx-1',
      payload: { transaction_amount: 1_000_000, business_id: env.ctx.businessId },
      context: env.ctx,
      depth: 0,
      sourceEventKey: 'expense_recorded:tx-1',
    });

    const ruleRes = liveRes.find((r) => r.ruleId === created.rule.id);
    expect(ruleRes?.status).toBe('success');
    expect(ruleRes?.attempts).toBe(2);
    expect(env.platform.deliveredNotifications.length).toBe(1);

    await env.storage.close();
  });
});
