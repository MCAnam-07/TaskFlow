import Dexie, { type Table } from 'dexie';
import type { TableRecordMap } from '@/domain/entities/types';

export class TaskFlowDexieDatabase extends Dexie {
  businesses!: Table<TableRecordMap['businesses'], string>;
  business_settings!: Table<TableRecordMap['business_settings'], string>;
  users!: Table<TableRecordMap['users'], string>;
  business_members!: Table<TableRecordMap['business_members'], string>;
  roles!: Table<TableRecordMap['roles'], string>;
  permissions!: Table<TableRecordMap['permissions'], string>;

  tasks!: Table<TableRecordMap['tasks'], string>;
  task_checklists!: Table<TableRecordMap['task_checklists'], string>;
  task_comments!: Table<TableRecordMap['task_comments'], string>;
  task_attachments!: Table<TableRecordMap['task_attachments'], string>;
  task_labels!: Table<TableRecordMap['task_labels'], string>;
  projects!: Table<TableRecordMap['projects'], string>;
  project_members!: Table<TableRecordMap['project_members'], string>;

  calendars!: Table<TableRecordMap['calendars'], string>;
  events!: Table<TableRecordMap['events'], string>;
  reminders!: Table<TableRecordMap['reminders'], string>;
  recurring_schedules!: Table<TableRecordMap['recurring_schedules'], string>;

  notes!: Table<TableRecordMap['notes'], string>;
  sop_documents!: Table<TableRecordMap['sop_documents'], string>;
  sop_steps!: Table<TableRecordMap['sop_steps'], string>;

  automation_rules!: Table<TableRecordMap['automation_rules'], string>;
  automation_triggers!: Table<TableRecordMap['automation_triggers'], string>;
  automation_conditions!: Table<TableRecordMap['automation_conditions'], string>;
  automation_actions!: Table<TableRecordMap['automation_actions'], string>;
  automation_logs!: Table<TableRecordMap['automation_logs'], string>;

  customers!: Table<TableRecordMap['customers'], string>;
  customer_interactions!: Table<TableRecordMap['customer_interactions'], string>;
  follow_ups!: Table<TableRecordMap['follow_ups'], string>;
  sales_orders!: Table<TableRecordMap['sales_orders'], string>;
  sales_order_items!: Table<TableRecordMap['sales_order_items'], string>;
  sales_activities!: Table<TableRecordMap['sales_activities'], string>;

  products!: Table<TableRecordMap['products'], string>;
  product_categories!: Table<TableRecordMap['product_categories'], string>;
  stock_movements!: Table<TableRecordMap['stock_movements'], string>;
  stock_alerts!: Table<TableRecordMap['stock_alerts'], string>;
  suppliers!: Table<TableRecordMap['suppliers'], string>;
  purchase_requests!: Table<TableRecordMap['purchase_requests'], string>;
  purchase_orders!: Table<TableRecordMap['purchase_orders'], string>;
  goods_receipts!: Table<TableRecordMap['goods_receipts'], string>;

  cash_accounts!: Table<TableRecordMap['cash_accounts'], string>;
  financial_transactions!: Table<TableRecordMap['financial_transactions'], string>;
  expense_categories!: Table<TableRecordMap['expense_categories'], string>;
  budgets!: Table<TableRecordMap['budgets'], string>;

  license_records!: Table<TableRecordMap['license_records'], string>;
  device_activations!: Table<TableRecordMap['device_activations'], string>;
  license_audit_logs!: Table<TableRecordMap['license_audit_logs'], string>;
  audit_logs!: Table<TableRecordMap['audit_logs'], string>;
  app_settings!: Table<TableRecordMap['app_settings'], string>;
  backup_history!: Table<TableRecordMap['backup_history'], string>;
  import_history!: Table<TableRecordMap['import_history'], string>;
  schema_migrations!: Table<TableRecordMap['schema_migrations'], string>;

  constructor(dbName: string = 'taskflow_umkm_db') {
    super(dbName);

    this.version(1).stores({
      businesses: 'id, name, category, is_active, deleted_at',
      business_settings: 'id, &business_id',
      users: 'id, &username, email, is_active, deleted_at',
      business_members: 'id, business_id, user_id, role_code, is_active, [business_id+user_id]',
      roles: 'id, &code',
      permissions: 'id, &code, module',

      tasks: 'id, business_id, status, priority, assignee_member_id, project_id, due_date, deleted_at',
      task_checklists: 'id, business_id, task_id, position',
      task_comments: 'id, business_id, task_id, created_at',
      task_attachments: 'id, business_id, task_id',
      task_labels: 'id, business_id, name',
      projects: 'id, business_id, status, end_date, deleted_at',
      project_members: 'id, business_id, project_id, member_id',

      calendars: 'id, business_id, is_default',
      events: 'id, business_id, calendar_id, start_at, end_at, linked_task_id',
      reminders: 'id, business_id, remind_at, is_triggered, is_dismissed',
      recurring_schedules: 'id, business_id, entity_type, entity_id, next_run_at, is_active',

      notes: 'id, business_id, category, status, is_pinned, deleted_at',
      sop_documents: 'id, business_id, code, category, status, template_key',
      sop_steps: 'id, business_id, sop_document_id, step_number',

      automation_rules: 'id, business_id, is_active, template_key',
      automation_triggers: 'id, business_id, rule_id, trigger_type',
      automation_conditions: 'id, business_id, rule_id, position',
      automation_actions: 'id, business_id, rule_id, position',
      automation_logs: 'id, business_id, rule_id, idempotency_key, status, executed_at',

      customers: 'id, business_id, name, phone, segment, deleted_at',
      customer_interactions: 'id, business_id, customer_id, interaction_at',
      follow_ups: 'id, business_id, customer_id, status, due_date',
      sales_orders: 'id, business_id, order_number, customer_id, status, order_date',
      sales_order_items: 'id, business_id, sales_order_id, product_id',
      sales_activities: 'id, business_id, sales_order_id, activity_at',

      products: 'id, business_id, category_id, sku, name, stock_qty, deleted_at',
      product_categories: 'id, business_id, name',
      stock_movements: 'id, business_id, product_id, movement_type, reference_id, movement_at',
      stock_alerts: 'id, business_id, product_id, status, severity',
      suppliers: 'id, business_id, name, is_active',
      purchase_requests: 'id, business_id, request_number, status',
      purchase_orders: 'id, business_id, po_number, supplier_id, status, order_date',
      goods_receipts: 'id, business_id, receipt_number, purchase_order_id, received_at',

      cash_accounts: 'id, business_id, name, account_type, is_active',
      financial_transactions: 'id, business_id, cash_account_id, category_id, tx_type, tx_date',
      expense_categories: 'id, business_id, tx_type, name',
      budgets: 'id, business_id, category_id, period_month',

      license_records: 'id, &license_id, tier, status, business_id',
      device_activations: 'id, license_record_id, device_id, is_active',
      license_audit_logs: 'id, license_id, device_id, action, created_at',
      audit_logs: 'id, business_id, module, entity_type, entity_id, created_at',
      app_settings: 'id, &key',
      backup_history: 'id, business_id, created_at',
      import_history: 'id, business_id, created_at',
      schema_migrations: 'id, &version',
    });

    // Version 2: compound tenant-scoped indexes & idempotency optimization
    this.version(2).stores({
      tasks:
        'id, business_id, status, priority, assignee_member_id, project_id, due_date, deleted_at, [business_id+status], [business_id+due_date], [business_id+project_id]',
      products:
        'id, business_id, category_id, sku, name, stock_qty, deleted_at, &[business_id+sku]',
      sales_orders:
        'id, business_id, order_number, customer_id, status, order_date, &[business_id+order_number]',
      purchase_orders:
        'id, business_id, po_number, supplier_id, status, order_date, &[business_id+po_number]',
      automation_logs:
        'id, business_id, rule_id, idempotency_key, status, executed_at, [business_id+idempotency_key]',
      audit_logs: 'id, business_id, module, entity_type, entity_id, created_at, [business_id+created_at]',
    });

    // Version 3: Email verification & TOTP 2FA (2FAS Auth / standard authenticator) defaults
    this.version(3)
      .stores({
        users: 'id, &username, email, is_active, deleted_at, totp_enabled',
      })
      .upgrade((tx) =>
        tx
          .table('users')
          .toCollection()
          .modify((u: Record<string, unknown>) => {
            if (u.email_verified_at === undefined) u.email_verified_at = null;
            if (u.totp_enabled === undefined) u.totp_enabled = false;
            if (u.totp_secret === undefined) u.totp_secret = null;
            if (u.totp_provider_label === undefined) u.totp_provider_label = null;
            if (u.totp_recovery_hashes === undefined) u.totp_recovery_hashes = [];
            if (u.totp_enrolled_at === undefined) u.totp_enrolled_at = null;
          }),
      );
  }
}
