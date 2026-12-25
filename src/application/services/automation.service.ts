import { DEFAULT_AUTOMATION_TEMPLATES } from '@/domain/constants/templates';
import type {
  AutomationAction,
  AutomationActionType,
  AutomationCondition,
  AutomationConditionField,
  AutomationConditionOperator,
  AutomationLog,
  AutomationRule,
  AutomationTrigger,
  AutomationTriggerType,
  TaskPriority,
  TaskStatus,
} from '@/domain/entities/types';
import {
  LicensePolicyError,
  NotFoundError,
  ValidationError,
} from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { evaluateLicensePolicy, isTaskOverdue } from '@/domain/services/domain-calculators';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { DomainEvent, DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';
import type { CalendarService } from './calendar.service';
import type { TaskService } from './task.service';

export const MAX_AUTOMATION_DEPTH = 2;

export interface FullAutomationRule {
  rule: AutomationRule;
  triggers: AutomationTrigger[];
  conditions: AutomationCondition[];
  actions: AutomationAction[];
}

export interface CreateAutomationRuleInput {
  name: string;
  description: string;
  is_active?: boolean;
  template_key?: string | null;
  max_retries?: number;
  cooldown_seconds?: number;
  schedule_cron_hint?: string | null;
  triggers: { trigger_type: AutomationTriggerType; config?: Record<string, unknown> }[];
  conditions: {
    field: AutomationConditionField;
    operator: AutomationConditionOperator;
    expected_value: string;
  }[];
  actions: { action_type: AutomationActionType; config?: Record<string, unknown> }[];
}

export interface AutomationExecutionSummary {
  ruleId: string;
  ruleName: string;
  status: AutomationLog['status'];
  attempts: number;
  idempotencyKey: string;
  actionsExecuted: string[];
  errorMessage: string | null;
}

function interpolateTemplate(template: string, payload: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const v = payload[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

function parseJsonSafe(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function evaluateCondition(
  condition: Pick<AutomationCondition, 'field' | 'operator' | 'expected_value'>,
  payload: Record<string, unknown>,
): boolean {
  const actualRaw = payload[condition.field];
  if (actualRaw === undefined || actualRaw === null) {
    return condition.operator === 'not_equals';
  }
  const actualStr = String(actualRaw).toLowerCase();
  const expectedStr = condition.expected_value.toLowerCase();
  const actualNum = Number(actualRaw);
  const expectedNum = Number(condition.expected_value);

  switch (condition.operator) {
    case 'equals':
      return actualStr === expectedStr;
    case 'not_equals':
      return actualStr !== expectedStr;
    case 'contains':
      return actualStr.includes(expectedStr);
    case 'in': {
      const choices = expectedStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return choices.includes(actualStr);
    }
    case 'gt':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum > expectedNum;
    case 'gte':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum >= expectedNum;
    case 'lt':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum < expectedNum;
    case 'lte':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum <= expectedNum;
    default:
      return false;
  }
}

export class AutomationService {
  private readonly storage: StorageAdapter;
  private readonly ruleRepo: TenantRepository<'automation_rules'>;
  private readonly triggerRepo: TenantRepository<'automation_triggers'>;
  private readonly conditionRepo: TenantRepository<'automation_conditions'>;
  private readonly actionRepo: TenantRepository<'automation_actions'>;
  private readonly logRepo: TenantRepository<'automation_logs'>;
  private readonly followUpRepo: TenantRepository<'follow_ups'>;
  private readonly noteRepo: TenantRepository<'notes'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly projectRepo: TenantRepository<'projects'>;
  private readonly licenseRepo: GlobalRepository<'license_records'>;

  private readonly taskService: TaskService;
  private readonly calendarService: CalendarService;
  private readonly auditService: AuditService;
  private readonly platform: PlatformAdapter;

  /** Active rule stack for cycle detection */
  private readonly activeRuleIds = new Set<string>();
  /** Optional injectable action hook for testing limited retry behavior deterministically */
  private testFailureInjector: ((actionType: AutomationActionType, attempt: number) => void) | null = null;

  constructor(
    storage: StorageAdapter,
    taskService: TaskService,
    calendarService: CalendarService,
    auditService: AuditService,
    platform: PlatformAdapter,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.ruleRepo = new TenantRepository(storage, 'automation_rules');
    this.triggerRepo = new TenantRepository(storage, 'automation_triggers');
    this.conditionRepo = new TenantRepository(storage, 'automation_conditions');
    this.actionRepo = new TenantRepository(storage, 'automation_actions');
    this.logRepo = new TenantRepository(storage, 'automation_logs');
    this.followUpRepo = new TenantRepository(storage, 'follow_ups');
    this.noteRepo = new TenantRepository(storage, 'notes');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.projectRepo = new TenantRepository(storage, 'projects');
    this.licenseRepo = new GlobalRepository(storage, 'license_records');

    this.taskService = taskService;
    this.calendarService = calendarService;
    this.auditService = auditService;
    this.platform = platform;

    // Subscribe to the domain event bus
    eventBus.subscribe(async (event) => {
      await this.handleDomainEvent(event);
    });
  }

  public setTestFailureInjector(
    fn: ((actionType: AutomationActionType, attempt: number) => void) | null,
  ): void {
    this.testFailureInjector = fn;
  }

  public validateRuleInput(input: CreateAutomationRuleInput): void {
    if (!input.name || input.name.trim().length < 3) {
      throw new ValidationError('Nama aturan otomatisasi minimal 3 karakter.');
    }
    if (!input.triggers || input.triggers.length === 0) {
      throw new ValidationError('Aturan otomatisasi harus memiliki minimal 1 trigger.');
    }
    if (!input.actions || input.actions.length === 0) {
      throw new ValidationError('Aturan otomatisasi harus memiliki minimal 1 aksi.');
    }
    const retries = input.max_retries ?? 2;
    if (retries < 0 || retries > 3) {
      throw new ValidationError('Batas retry harus antara 0 hingga 3 kali.');
    }
  }

  public async listRules(ctx: AuthContext): Promise<FullAutomationRule[]> {
    assertPermission(ctx, 'automation:read');
    const [rules, triggers, conditions, actions] = await Promise.all([
      this.ruleRepo.list(ctx.businessId),
      this.triggerRepo.list(ctx.businessId),
      this.conditionRepo.list(ctx.businessId),
      this.actionRepo.list(ctx.businessId),
    ]);

    return rules
      .map((rule) => ({
        rule,
        triggers: triggers.filter((t) => t.rule_id === rule.id),
        conditions: conditions
          .filter((c) => c.rule_id === rule.id)
          .sort((a, b) => a.position - b.position),
        actions: actions
          .filter((a) => a.rule_id === rule.id)
          .sort((a, b) => a.position - b.position),
      }))
      .sort((a, b) => b.rule.created_at.localeCompare(a.rule.created_at));
  }

  public async listLogs(ctx: AuthContext, limit = 100): Promise<AutomationLog[]> {
    assertPermission(ctx, 'automation:read');
    const logs = await this.logRepo.list(ctx.businessId);
    return logs.sort((a, b) => b.executed_at.localeCompare(a.executed_at)).slice(0, limit);
  }

  public async createRule(
    ctx: AuthContext,
    input: CreateAutomationRuleInput,
  ): Promise<FullAutomationRule> {
    assertPermission(ctx, 'automation:manage');
    this.validateRuleInput(input);

    if (input.is_active !== false) {
      await this.assertLicenseActiveRuleLimit(ctx.businessId);
    }

    let createdRule!: AutomationRule;
    const createdTriggers: AutomationTrigger[] = [];
    const createdConditions: AutomationCondition[] = [];
    const createdActions: AutomationAction[] = [];

    await this.storage.transaction(
      [
        'automation_rules',
        'automation_triggers',
        'automation_conditions',
        'automation_actions',
        'audit_logs',
      ],
      async () => {
        createdRule = await this.ruleRepo.create(ctx.businessId, ctx.userId, {
          name: input.name.trim(),
          description: input.description?.trim() ?? '',
          is_active: input.is_active ?? true,
          template_key: input.template_key ?? null,
          max_retries: input.max_retries ?? 2,
          cooldown_seconds: input.cooldown_seconds ?? 60,
          schedule_cron_hint: input.schedule_cron_hint ?? null,
          last_executed_at: null,
          execution_count: 0,
        });

        for (const trig of input.triggers) {
          createdTriggers.push(
            await this.triggerRepo.create(ctx.businessId, ctx.userId, {
              rule_id: createdRule.id,
              trigger_type: trig.trigger_type,
              config_json: JSON.stringify(trig.config ?? {}),
            }),
          );
        }

        for (let i = 0; i < input.conditions.length; i += 1) {
          const cond = input.conditions[i];
          createdConditions.push(
            await this.conditionRepo.create(ctx.businessId, ctx.userId, {
              rule_id: createdRule.id,
              field: cond.field,
              operator: cond.operator,
              expected_value: cond.expected_value,
              position: i,
            }),
          );
        }

        for (let i = 0; i < input.actions.length; i += 1) {
          const act = input.actions[i];
          createdActions.push(
            await this.actionRepo.create(ctx.businessId, ctx.userId, {
              rule_id: createdRule.id,
              action_type: act.action_type,
              config_json: JSON.stringify(act.config ?? {}),
              position: i,
            }),
          );
        }

        await this.auditService.record(ctx, {
          module: 'automation',
          entityType: 'automation_rule',
          entityId: createdRule.id,
          action: 'created',
          summary: `Aturan otomatisasi "${createdRule.name}" dibuat.`,
        });
      },
    );

    return {
      rule: createdRule,
      triggers: createdTriggers,
      conditions: createdConditions,
      actions: createdActions,
    };
  }

  public async createRuleFromTemplate(
    ctx: AuthContext,
    templateKey: string,
  ): Promise<FullAutomationRule> {
    const tpl = DEFAULT_AUTOMATION_TEMPLATES.find((t) => t.templateKey === templateKey);
    if (!tpl) throw new NotFoundError('Template Otomatisasi', templateKey);

    return await this.createRule(ctx, {
      name: tpl.name,
      description: tpl.description,
      is_active: true,
      template_key: tpl.templateKey,
      schedule_cron_hint: tpl.scheduleCronHint ?? null,
      triggers: [{ trigger_type: tpl.triggerType, config: tpl.triggerConfig }],
      conditions: tpl.conditions.map((c) => ({
        field: c.field,
        operator: c.operator,
        expected_value: c.expectedValue,
      })),
      actions: tpl.actions.map((a) => ({
        action_type: a.actionType,
        config: a.config,
      })),
    });
  }

  public async toggleRuleActive(
    ctx: AuthContext,
    ruleId: string,
    isActive: boolean,
  ): Promise<AutomationRule> {
    assertPermission(ctx, 'automation:manage');
    if (isActive) {
      await this.assertLicenseActiveRuleLimit(ctx.businessId, ruleId);
    }
    const updated = await this.ruleRepo.update(ctx.businessId, ruleId, { is_active: isActive });
    await this.auditService.record(ctx, {
      module: 'automation',
      entityType: 'automation_rule',
      entityId: ruleId,
      action: isActive ? 'enabled' : 'disabled',
      summary: `Aturan otomatisasi "${updated.name}" ${isActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
    });
    return updated;
  }

  public async deleteRule(ctx: AuthContext, ruleId: string): Promise<void> {
    assertPermission(ctx, 'automation:manage');
    const deleted = await this.ruleRepo.softDelete(ctx.businessId, ruleId);
    await this.auditService.record(ctx, {
      module: 'automation',
      entityType: 'automation_rule',
      entityId: ruleId,
      action: 'deleted',
      summary: `Aturan otomatisasi "${deleted.name}" dihapus.`,
    });
  }

  private async assertLicenseActiveRuleLimit(businessId: string, ignoreRuleId?: string): Promise<void> {
    const activeRules = (await this.ruleRepo.list(businessId)).filter(
      (r) => r.is_active && r.id !== ignoreRuleId,
    );
    const licenses = await this.licenseRepo.getAll();
    const latest = licenses.sort((a, b) => b.verified_at.localeCompare(a.verified_at))[0] ?? null;
    const policy = evaluateLicensePolicy(latest);
    if (activeRules.length >= policy.capabilities.maxActiveAutomationRules) {
      throw new LicensePolicyError(
        `Batas aturan otomatisasi aktif untuk paket ${policy.capabilities.label} adalah ${policy.capabilities.maxActiveAutomationRules} aturan.`,
      );
    }
  }

  /**
   * Core event handler triggered by DomainEventBus across all modules.
   */
  public async handleDomainEvent(event: DomainEvent): Promise<AutomationExecutionSummary[]> {
    const [rules, triggers, conditions, actions] = await Promise.all([
      this.ruleRepo.list(event.businessId),
      this.triggerRepo.list(event.businessId),
      this.conditionRepo.list(event.businessId),
      this.actionRepo.list(event.businessId),
    ]);

    const matchingRules = rules.filter((r) => {
      if (!r.is_active) return false;
      const ruleTriggers = triggers.filter((t) => t.rule_id === r.id);
      return ruleTriggers.some((t) => t.trigger_type === event.triggerType);
    });

    const summaries: AutomationExecutionSummary[] = [];

    for (const rule of matchingRules) {
      const ruleConditions = conditions
        .filter((c) => c.rule_id === rule.id)
        .sort((a, b) => a.position - b.position);
      const ruleActions = actions
        .filter((a) => a.rule_id === rule.id)
        .sort((a, b) => a.position - b.position);

      const summary = await this.executeSingleRule({
        rule,
        conditions: ruleConditions,
        actions: ruleActions,
        event,
        isDryRun: false,
      });
      summaries.push(summary);
    }

    return summaries;
  }

  /**
   * Manual rule test / dry-run (or live test) from the Automation Center UI.
   */
  public async testRuleManually(
    ctx: AuthContext,
    ruleId: string,
    samplePayload: Record<string, unknown>,
    isDryRun = true,
  ): Promise<AutomationExecutionSummary> {
    assertPermission(ctx, 'automation:execute');
    const rule = await this.ruleRepo.getById(ctx.businessId, ruleId);
    if (!rule) throw new NotFoundError('Aturan Otomatisasi', ruleId);

    const [triggers, conditions, actions] = await Promise.all([
      this.triggerRepo.list(ctx.businessId),
      this.conditionRepo.list(ctx.businessId),
      this.actionRepo.list(ctx.businessId),
    ]);

    const ruleTriggers = triggers.filter((t) => t.rule_id === ruleId);
    const triggerType: AutomationTriggerType = ruleTriggers[0]?.trigger_type ?? 'scheduled_event';
    const ruleConditions = conditions
      .filter((c) => c.rule_id === ruleId)
      .sort((a, b) => a.position - b.position);
    const ruleActions = actions
      .filter((a) => a.rule_id === ruleId)
      .sort((a, b) => a.position - b.position);

    const syntheticEvent: DomainEvent = {
      triggerType,
      businessId: ctx.businessId,
      entityType: 'manual_test',
      entityId: ruleId,
      payload: {
        ...samplePayload,
        business_id: ctx.businessId,
        date: nowIso().slice(0, 10),
      },
      context: ctx,
      depth: 0,
      sourceEventKey: `manual:${ruleId}:${Date.now()}`,
    };

    return await this.executeSingleRule({
      rule,
      conditions: ruleConditions,
      actions: ruleActions,
      event: syntheticEvent,
      isDryRun,
    });
  }

  private async executeSingleRule(params: {
    rule: AutomationRule;
    conditions: AutomationCondition[];
    actions: AutomationAction[];
    event: DomainEvent;
    isDryRun: boolean;
  }): Promise<AutomationExecutionSummary> {
    const { rule, conditions, actions, event, isDryRun } = params;
    const idempotencyKey = `${rule.id}:${event.sourceEventKey}`;

    // 1. Infinite loop protection (max depth OR recursive rule re-entry)
    if (event.depth >= MAX_AUTOMATION_DEPTH || this.activeRuleIds.has(rule.id)) {
      const msg = `Infinite loop dicegah (depth=${event.depth}, rule=${rule.name}).`;
      await this.logRepo.create(event.businessId, event.context.userId, {
        rule_id: rule.id,
        rule_name: rule.name,
        trigger_type: event.triggerType,
        idempotency_key: idempotencyKey,
        status: 'loop_blocked',
        attempts: 0,
        is_dry_run: isDryRun,
        payload_summary: JSON.stringify(event.payload).slice(0, 400),
        result_summary: msg,
        error_message: msg,
        executed_at: nowIso(),
      });
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'loop_blocked',
        attempts: 0,
        idempotencyKey,
        actionsExecuted: [],
        errorMessage: msg,
      };
    }

    // 2. Duplicate action prevention via idempotency key (skipped for dry runs)
    if (!isDryRun) {
      const existingLogs = await this.logRepo.list(event.businessId);
      const alreadyDone = existingLogs.some(
        (l) =>
          l.idempotency_key === idempotencyKey &&
          l.status === 'success' &&
          !l.is_dry_run,
      );
      if (alreadyDone) {
        await this.logRepo.create(event.businessId, event.context.userId, {
          rule_id: rule.id,
          rule_name: rule.name,
          trigger_type: event.triggerType,
          idempotency_key: idempotencyKey,
          status: 'skipped',
          attempts: 0,
          is_dry_run: false,
          payload_summary: JSON.stringify(event.payload).slice(0, 400),
          result_summary: 'Dilewati karena aksi sudah pernah dijalankan (idempotency key cocok).',
          error_message: null,
          executed_at: nowIso(),
        });
        return {
          ruleId: rule.id,
          ruleName: rule.name,
          status: 'skipped',
          attempts: 0,
          idempotencyKey,
          actionsExecuted: [],
          errorMessage: null,
        };
      }
    }

    // 3. Condition validation (all conditions must pass)
    const allConditionsPass = conditions.every((cond) =>
      evaluateCondition(cond, event.payload),
    );
    if (!allConditionsPass) {
      await this.logRepo.create(event.businessId, event.context.userId, {
        rule_id: rule.id,
        rule_name: rule.name,
        trigger_type: event.triggerType,
        idempotency_key: idempotencyKey,
        status: 'skipped',
        attempts: 0,
        is_dry_run: isDryRun,
        payload_summary: JSON.stringify(event.payload).slice(0, 400),
        result_summary: 'Kondisi aturan tidak terpenuhi.',
        error_message: null,
        executed_at: nowIso(),
      });
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'skipped',
        attempts: 0,
        idempotencyKey,
        actionsExecuted: [],
        errorMessage: null,
      };
    }

    // 4. Dry-run preview without modifying business data
    if (isDryRun) {
      const simulated = actions.map((a) => {
        const cfg = parseJsonSafe(a.config_json);
        const title = cfg.titleTemplate
          ? interpolateTemplate(String(cfg.titleTemplate), event.payload)
          : a.action_type;
        return `[Simulasi] ${a.action_type}: ${title}`;
      });
      await this.logRepo.create(event.businessId, event.context.userId, {
        rule_id: rule.id,
        rule_name: rule.name,
        trigger_type: event.triggerType,
        idempotency_key: idempotencyKey,
        status: 'dry_run',
        attempts: 1,
        is_dry_run: true,
        payload_summary: JSON.stringify(event.payload).slice(0, 400),
        result_summary: simulated.join(' | '),
        error_message: null,
        executed_at: nowIso(),
      });
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        status: 'dry_run',
        attempts: 1,
        idempotencyKey,
        actionsExecuted: simulated,
        errorMessage: null,
      };
    }

    // 5. Real execution with limited retries and cycle guard
    const maxAttempts = Math.min(3, Math.max(1, (rule.max_retries ?? 2) + 1));
    let attempts = 0;
    let lastError: string | null = null;
    const actionsExecuted: string[] = [];

    this.activeRuleIds.add(rule.id);
    try {
      while (attempts < maxAttempts) {
        attempts += 1;
        actionsExecuted.length = 0;
        try {
          for (const action of actions) {
            if (this.testFailureInjector) {
              this.testFailureInjector(action.action_type, attempts);
            }
            const desc = await this.executeAction(action, event);
            actionsExecuted.push(desc);
          }
          lastError = null;
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
    } finally {
      this.activeRuleIds.delete(rule.id);
    }

    const status: AutomationLog['status'] = lastError ? 'failed' : 'success';

    await this.logRepo.create(event.businessId, event.context.userId, {
      rule_id: rule.id,
      rule_name: rule.name,
      trigger_type: event.triggerType,
      idempotency_key: idempotencyKey,
      status,
      attempts,
      is_dry_run: false,
      payload_summary: JSON.stringify(event.payload).slice(0, 400),
      result_summary:
        status === 'success'
          ? actionsExecuted.join(' | ')
          : `Gagal setelah ${attempts} percobaan.`,
      error_message: lastError,
      executed_at: nowIso(),
    });

    if (status === 'success') {
      await this.ruleRepo.update(event.businessId, rule.id, {
        last_executed_at: nowIso(),
        execution_count: rule.execution_count + 1,
      });
    }

    return {
      ruleId: rule.id,
      ruleName: rule.name,
      status,
      attempts,
      idempotencyKey,
      actionsExecuted,
      errorMessage: lastError,
    };
  }

  private async executeAction(action: AutomationAction, event: DomainEvent): Promise<string> {
    const cfg = parseJsonSafe(action.config_json);
    const ctx = event.context;
    const nextDepth = event.depth + 1;

    switch (action.action_type) {
      case 'create_task': {
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Tugas Otomatis'),
          event.payload,
        );
        const description = interpolateTemplate(
          String(cfg.descriptionTemplate || 'Dibuat otomatis oleh Automation Engine.'),
          event.payload,
        );
        const dueInHours = Number(cfg.dueInHours ?? 24);
        const dueDate = new Date(Date.now() + dueInHours * 3_600_000).toISOString();
        const task = await this.taskService.createTask(
          ctx,
          {
            title,
            description,
            priority: (cfg.priority as TaskPriority) || 'normal',
            status: 'todo',
            assignee_member_id: (cfg.assigneeMemberId as string) || ctx.memberId,
            project_id: (cfg.projectId as string) || null,
            due_date: dueDate,
            start_date: nowIso(),
            label_ids: [],
            linked_entity_type: 'automation',
            linked_entity_id: event.entityId,
          },
          { eventDepth: nextDepth },
        );
        return `Membuat tugas "${task.title}"`;
      }

      case 'create_restock_task': {
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Restock: {{productName}}'),
          event.payload,
        );
        const task = await this.taskService.createTask(
          ctx,
          {
            title,
            description: `Stok produk menipis (${event.payload.currentQty ?? 0}/${event.payload.minStockQty ?? 0}). Segera buat Purchase Request/Order.`,
            priority: (cfg.priority as TaskPriority) || 'high',
            status: 'todo',
            assignee_member_id: ctx.memberId,
            due_date: new Date(Date.now() + 24 * 3_600_000).toISOString(),
            start_date: nowIso(),
            label_ids: [],
            linked_entity_type: 'product',
            linked_entity_id: String(event.payload.productId ?? event.entityId),
          },
          { eventDepth: nextDepth },
        );
        return `Membuat tugas restock "${task.title}"`;
      }

      case 'update_task':
      case 'update_status': {
        const targetTaskId = String(cfg.taskId || event.payload.taskId || '');
        if (!targetTaskId) return 'Tidak ada target tugas untuk diperbarui';
        const status = (cfg.status as TaskStatus) || 'in_progress';
        const updated = await this.taskService.updateTask(
          ctx,
          targetTaskId,
          { status },
          { eventDepth: nextDepth },
        );
        return `Memperbarui status tugas "${updated.title}" -> ${status}`;
      }

      case 'assign_task': {
        const targetTaskId = String(cfg.taskId || event.payload.taskId || '');
        const memberId = String(cfg.assigneeMemberId || ctx.memberId);
        if (!targetTaskId) return 'Tidak ada target tugas untuk ditugaskan';
        const updated = await this.taskService.updateTask(
          ctx,
          targetTaskId,
          { assignee_member_id: memberId },
          { eventDepth: nextDepth },
        );
        return `Menugaskan "${updated.title}" ke anggota ${memberId}`;
      }

      case 'create_reminder': {
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Pengingat: {{title}}'),
          event.payload,
        );
        const message = interpolateTemplate(
          String(cfg.messageTemplate || 'Pengingat otomatis dari TaskFlow UMKM.'),
          event.payload,
        );
        await this.calendarService.createReminder(ctx, {
          title,
          message,
          remind_at: new Date(Date.now() + 15 * 60_000).toISOString(),
          linked_entity_type: 'automation',
          linked_entity_id: event.entityId,
        });
        return `Membuat pengingat "${title}"`;
      }

      case 'create_notification': {
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Notifikasi TaskFlow UMKM'),
          event.payload,
        );
        const body = interpolateTemplate(
          String(cfg.bodyTemplate || 'Aturan otomatisasi dijalankan.'),
          event.payload,
        );
        await this.platform.scheduleLocalNotification({
          id: Math.floor(Math.random() * 1_000_000) + 5000,
          title,
          body,
        });
        return `Mengirim notifikasi lokal "${title}"`;
      }

      case 'create_follow_up': {
        const customerId = event.payload.customerId ? String(event.payload.customerId) : null;
        const daysAfter = Number(cfg.daysAfter ?? 2);
        const dueDate = new Date(Date.now() + daysAfter * 86_400_000).toISOString();
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Follow-up pelanggan'),
          event.payload,
        );
        const notes = interpolateTemplate(
          String(cfg.notesTemplate || 'Follow-up otomatis dari pesanan/aktivitas.'),
          event.payload,
        );
        if (customerId) {
          await this.followUpRepo.create(ctx.businessId, ctx.userId, {
            customer_id: customerId,
            title,
            notes,
            due_date: dueDate,
            status: 'pending',
            assigned_member_id: ctx.memberId,
            linked_task_id: null,
          });
          return `Membuat jadwal follow-up "${title}"`;
        }
        // If order had walk-in customer without customerId, create a follow-up task cleanly
        await this.taskService.createTask(
          ctx,
          {
            title,
            description: notes,
            priority: 'normal',
            status: 'todo',
            assignee_member_id: ctx.memberId,
            due_date: dueDate,
            linked_entity_type: 'automation',
            linked_entity_id: event.entityId,
          },
          { eventDepth: nextDepth },
        );
        return `Membuat tugas follow-up "${title}"`;
      }

      case 'generate_local_report': {
        const tasks = await this.taskRepo.list(ctx.businessId);
        const completed = tasks.filter((t) => t.status === 'completed').length;
        const overdue = tasks.filter((t) => isTaskOverdue(t)).length;
        const title = interpolateTemplate(
          String(cfg.titleTemplate || 'Laporan Aktivitas Harian — {{date}}'),
          { ...event.payload, date: nowIso().slice(0, 10) },
        );
        await this.noteRepo.create(ctx.businessId, ctx.userId, {
          title,
          content: `Ringkasan Lokal Otomatis (${nowIso().slice(0, 10)}):\n- Total Tugas: ${tasks.length}\n- Selesai: ${completed}\n- Terlambat: ${overdue}`,
          category: 'Laporan Otomatis',
          tags: ['otomatisasi', 'laporan'],
          status: 'active',
          is_pinned: false,
          attachment_name: null,
          attachment_mime: null,
          attachment_data_base64: null,
        });
        return `Menghasilkan laporan lokal "${title}"`;
      }

      default:
        throw new ValidationError(`Tipe aksi otomatisasi tidak dikenal: ${String(action.action_type)}`);
    }
  }

  /**
   * Periodic local scheduler check (runs on app open, resume, and foreground interval).
   * Uses date-bucketed idempotency keys so re-running never creates duplicate items.
   */
  public async runScheduledChecks(ctx: AuthContext): Promise<{
    overdueTriggered: number;
    approachingTriggered: number;
    projectDeadlinesTriggered: number;
    scheduledRulesTriggered: number;
    remindersTriggered: number;
  }> {
    const todayKey = nowIso().slice(0, 10);
    const nowMs = Date.now();
    const soonThresholdMs = nowMs + 24 * 3_600_000;

    let overdueTriggered = 0;
    let approachingTriggered = 0;
    let projectDeadlinesTriggered = 0;
    let scheduledRulesTriggered = 0;

    const tasks = await this.taskRepo.list(ctx.businessId);
    for (const task of tasks) {
      if (task.status === 'completed' || task.status === 'cancelled' || !task.due_date) continue;
      const dueMs = new Date(task.due_date).getTime();

      if (dueMs < nowMs) {
        const res = await this.handleDomainEvent({
          triggerType: 'task_overdue',
          businessId: ctx.businessId,
          entityType: 'task',
          entityId: task.id,
          payload: {
            taskId: task.id,
            title: task.title,
            status: task.status,
            priority: task.priority,
            assignee_id: task.assignee_member_id,
            date: todayKey,
            business_id: ctx.businessId,
          },
          context: ctx,
          depth: 0,
          sourceEventKey: `task_overdue:${task.id}:${todayKey}`,
        });
        overdueTriggered += res.filter((r) => r.status === 'success').length;
      } else if (dueMs <= soonThresholdMs) {
        const res = await this.handleDomainEvent({
          triggerType: 'deadline_approaching',
          businessId: ctx.businessId,
          entityType: 'task',
          entityId: task.id,
          payload: {
            taskId: task.id,
            title: task.title,
            status: task.status,
            priority: task.priority,
            assignee_id: task.assignee_member_id,
            date: todayKey,
            business_id: ctx.businessId,
          },
          context: ctx,
          depth: 0,
          sourceEventKey: `deadline_approaching:${task.id}:${todayKey}`,
        });
        approachingTriggered += res.filter((r) => r.status === 'success').length;
      }
    }

    const projects = await this.projectRepo.list(ctx.businessId);
    for (const project of projects) {
      if (project.status !== 'active' || !project.end_date) continue;
      const endMs = new Date(project.end_date).getTime();
      if (endMs >= nowMs && endMs <= nowMs + 3 * 86_400_000) {
        const res = await this.handleDomainEvent({
          triggerType: 'project_deadline_approaching',
          businessId: ctx.businessId,
          entityType: 'project',
          entityId: project.id,
          payload: {
            projectId: project.id,
            title: project.name,
            status: project.status,
            date: todayKey,
            business_id: ctx.businessId,
          },
          context: ctx,
          depth: 0,
          sourceEventKey: `project_deadline:${project.id}:${todayKey}`,
        });
        projectDeadlinesTriggered += res.filter((r) => r.status === 'success').length;
      }
    }

    const scheduledRes = await this.handleDomainEvent({
      triggerType: 'scheduled_event',
      businessId: ctx.businessId,
      entityType: 'scheduler',
      entityId: todayKey,
      payload: { date: todayKey, business_id: ctx.businessId },
      context: ctx,
      depth: 0,
      sourceEventKey: `scheduled_event:${todayKey}`,
    });
    scheduledRulesTriggered += scheduledRes.filter((r) => r.status === 'success').length;

    const reminders = await this.calendarService.triggerDueReminders(ctx);

    return {
      overdueTriggered,
      approachingTriggered,
      projectDeadlinesTriggered,
      scheduledRulesTriggered,
      remindersTriggered: reminders.length,
    };
  }
}
