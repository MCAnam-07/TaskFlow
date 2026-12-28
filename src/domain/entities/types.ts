export type RoleCode = 'owner' | 'administrator' | 'supervisor' | 'staff' | 'viewer';

export type BusinessCategory =
  | 'kuliner'
  | 'retail'
  | 'perdagangan'
  | 'jasa'
  | 'produksi_rumahan'
  | 'reseller_distributor'
  | 'lainnya';

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';

export type TaskStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'review'
  | 'completed'
  | 'cancelled';

export type ProjectStatus = 'planned' | 'active' | 'on_hold' | 'completed' | 'archived';

export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'custom_days';

export type DocumentStatus = 'active' | 'archived';

export type AutomationTriggerType =
  | 'task_created'
  | 'task_completed'
  | 'task_overdue'
  | 'deadline_approaching'
  | 'project_created'
  | 'project_deadline_approaching'
  | 'stock_below_minimum'
  | 'new_order_created'
  | 'purchase_received'
  | 'expense_recorded'
  | 'scheduled_event';

export type AutomationConditionField =
  | 'status'
  | 'priority'
  | 'date'
  | 'category'
  | 'assignee_id'
  | 'stock_value'
  | 'transaction_amount'
  | 'business_id';

export type AutomationConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'in';

export type AutomationActionType =
  | 'create_task'
  | 'update_task'
  | 'assign_task'
  | 'create_reminder'
  | 'create_notification'
  | 'create_follow_up'
  | 'update_status'
  | 'create_restock_task'
  | 'generate_local_report';

export type SalesOrderStatus =
  | 'draft'
  | 'confirmed'
  | 'processing'
  | 'ready'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export type StockMovementType = 'in' | 'out' | 'adjustment' | 'opname';

export type PurchaseStatus = 'draft' | 'requested' | 'approved' | 'ordered' | 'partial' | 'received' | 'cancelled';

export type FinanceTransactionType = 'income' | 'expense' | 'transfer';

export type LicenseTier = 'trial' | 'personal' | 'business' | 'business_plus';

export type LicenseStatus = 'trial' | 'active' | 'expired' | 'invalid' | 'revoked';

export interface BaseEntity {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  created_by: string | null;
  version: number;
}

export interface TenantEntity extends BaseEntity {
  business_id: string;
}

/* ===========================
   1. BUSINESS (6 tables)
   =========================== */

export interface Business extends BaseEntity {
  name: string;
  category: BusinessCategory;
  phone: string;
  email: string;
  address: string;
  tax_id: string;
  currency: 'IDR';
  timezone: string;
  logo_data_url: string | null;
  is_active: boolean;
}

export interface BusinessSettings extends TenantEntity {
  timezone: string;
  work_days: number[];
  work_start_time: string;
  work_end_time: string;
  auto_backup_enabled: boolean;
  auto_backup_interval_days: number;
  low_stock_alert_enabled: boolean;
  default_task_reminder_hours: number;
  theme_mode: 'light' | 'dark' | 'system';
  language: 'id';
}

export interface User extends BaseEntity {
  username: string;
  email: string;
  email_verified_at?: string | null;
  full_name: string;
  phone: string;
  password_hash: string;
  password_salt: string;
  pin_hash: string | null;
  pin_salt: string | null;
  pin_enabled: boolean;
  totp_enabled?: boolean;
  totp_secret?: string | null;
  totp_provider_label?: string | null;
  totp_recovery_hashes?: string[];
  totp_enrolled_at?: string | null;
  is_active: boolean;
  last_login_at: string | null;
}

export interface BusinessMember extends TenantEntity {
  user_id: string;
  role_code: RoleCode;
  full_name: string;
  email: string;
  email_verified_at?: string | null;
  email_notifications_enabled?: boolean;
  phone: string;
  job_title: string;
  is_active: boolean;
  joined_at: string;
}

export interface RoleEntity extends BaseEntity {
  code: RoleCode;
  name: string;
  description: string;
  is_system: boolean;
}

export interface PermissionEntity extends BaseEntity {
  code: string;
  module: string;
  description: string;
  role_codes: RoleCode[];
}

/* ===========================
   2. PRODUCTIVITY (7 tables)
   =========================== */

export interface Task extends TenantEntity {
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  assignee_member_id: string | null;
  project_id: string | null;
  due_date: string | null;
  start_date: string | null;
  completed_at: string | null;
  label_ids: string[];
  recurring_schedule_id: string | null;
  linked_entity_type: 'customer' | 'sales_order' | 'product' | 'purchase_order' | 'sop' | 'automation' | null;
  linked_entity_id: string | null;
  estimated_minutes: number | null;
  position: number;
}

export interface TaskChecklist extends TenantEntity {
  task_id: string;
  title: string;
  is_completed: boolean;
  position: number;
  completed_at: string | null;
}

export interface TaskComment extends TenantEntity {
  task_id: string;
  author_member_id: string | null;
  author_name: string;
  content: string;
}

export interface TaskAttachment extends TenantEntity {
  task_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  data_base64: string;
}

export interface TaskLabel extends TenantEntity {
  name: string;
  color: string;
}

export interface Project extends TenantEntity {
  name: string;
  description: string;
  target_description: string;
  start_date: string | null;
  end_date: string | null;
  status: ProjectStatus;
  progress_percent: number;
  budget_idr: number | null;
  notes: string;
  owner_member_id: string | null;
}

export interface ProjectMember extends TenantEntity {
  project_id: string;
  member_id: string;
  project_role: 'lead' | 'member' | 'observer';
}

/* ===========================
   3. CALENDAR (4 tables)
   =========================== */

export interface CalendarEntity extends TenantEntity {
  name: string;
  color: string;
  is_default: boolean;
}

export interface CalendarEvent extends TenantEntity {
  calendar_id: string;
  title: string;
  description: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string;
  event_type: 'meeting' | 'deadline' | 'operational' | 'reminder' | 'personal';
  linked_task_id: string | null;
  linked_project_id: string | null;
  recurring_schedule_id: string | null;
}

export interface Reminder extends TenantEntity {
  title: string;
  message: string;
  remind_at: string;
  is_triggered: boolean;
  is_dismissed: boolean;
  linked_entity_type: 'task' | 'event' | 'follow_up' | 'project' | 'automation' | null;
  linked_entity_id: string | null;
  target_member_id: string | null;
}

export interface RecurringSchedule extends TenantEntity {
  name: string;
  entity_type: 'task' | 'event' | 'automation';
  entity_id: string;
  frequency: RecurrenceFrequency;
  interval_value: number;
  next_run_at: string;
  last_run_at: string | null;
  end_date: string | null;
  is_active: boolean;
}

/* ===========================
   4. DOCUMENTS (3 tables)
   =========================== */

export interface Note extends TenantEntity {
  title: string;
  content: string;
  category: string;
  tags: string[];
  status: DocumentStatus;
  is_pinned: boolean;
  attachment_name: string | null;
  attachment_mime: string | null;
  attachment_data_base64: string | null;
}

export interface SopDocument extends TenantEntity {
  code: string;
  title: string;
  category: string;
  summary: string;
  doc_version: number;
  status: DocumentStatus;
  is_template: boolean;
  template_key: string | null;
  attachment_name: string | null;
  attachment_mime: string | null;
  attachment_data_base64: string | null;
}

export interface SopStep extends TenantEntity {
  sop_document_id: string;
  step_number: number;
  title: string;
  instruction: string;
  is_required: boolean;
  is_checked: boolean;
}

/* ===========================
   5. AUTOMATION (5 tables)
   =========================== */

export interface AutomationRule extends TenantEntity {
  name: string;
  description: string;
  is_active: boolean;
  template_key: string | null;
  max_retries: number;
  cooldown_seconds: number;
  schedule_cron_hint: string | null;
  last_executed_at: string | null;
  execution_count: number;
}

export interface AutomationTrigger extends TenantEntity {
  rule_id: string;
  trigger_type: AutomationTriggerType;
  config_json: string;
}

export interface AutomationCondition extends TenantEntity {
  rule_id: string;
  field: AutomationConditionField;
  operator: AutomationConditionOperator;
  expected_value: string;
  position: number;
}

export interface AutomationAction extends TenantEntity {
  rule_id: string;
  action_type: AutomationActionType;
  config_json: string;
  position: number;
}

export interface AutomationLog extends TenantEntity {
  rule_id: string;
  rule_name: string;
  trigger_type: AutomationTriggerType;
  idempotency_key: string;
  status: 'success' | 'failed' | 'skipped' | 'dry_run' | 'loop_blocked';
  attempts: number;
  is_dry_run: boolean;
  payload_summary: string;
  result_summary: string;
  error_message: string | null;
  executed_at: string;
}

/* ===========================
   6. CUSTOMER & SALES (6 tables)
   =========================== */

export interface Customer extends TenantEntity {
  name: string;
  phone: string;
  email: string;
  address: string;
  segment: 'regular' | 'vip' | 'reseller' | 'prospect';
  notes: string;
  is_active: boolean;
}

export interface CustomerInteraction extends TenantEntity {
  customer_id: string;
  channel: 'whatsapp' | 'phone' | 'in_store' | 'email' | 'marketplace' | 'other';
  summary: string;
  interaction_at: string;
  handled_by_member_id: string | null;
}

export interface FollowUp extends TenantEntity {
  customer_id: string;
  title: string;
  notes: string;
  due_date: string;
  status: 'pending' | 'completed' | 'cancelled';
  assigned_member_id: string | null;
  linked_task_id: string | null;
}

export interface SalesOrder extends TenantEntity {
  order_number: string;
  customer_id: string | null;
  customer_name: string;
  order_date: string;
  status: SalesOrderStatus;
  subtotal_idr: number;
  discount_idr: number;
  total_idr: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  processing_notes: string;
  linked_task_id: string | null;
}

export interface SalesOrderItem extends TenantEntity {
  sales_order_id: string;
  product_id: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  unit: string;
  unit_price_idr: number;
  line_total_idr: number;
}

export interface SalesActivity extends TenantEntity {
  sales_order_id: string;
  activity_type: 'created' | 'status_changed' | 'task_linked' | 'payment_recorded' | 'note';
  description: string;
  actor_name: string;
  activity_at: string;
}

/* ===========================
   7. INVENTORY & PROCUREMENT (8 tables)
   =========================== */

export interface ProductCategory extends TenantEntity {
  name: string;
  description: string;
}

export interface Product extends TenantEntity {
  category_id: string | null;
  sku: string;
  name: string;
  unit: string;
  stock_qty: number;
  min_stock_qty: number;
  cost_price_idr: number;
  sell_price_idr: number;
  is_active: boolean;
}

export interface StockMovement extends TenantEntity {
  product_id: string;
  movement_type: StockMovementType;
  quantity_delta: number;
  stock_before: number;
  stock_after: number;
  reference_type: 'sales_order' | 'goods_receipt' | 'stock_opname' | 'manual_adjustment';
  reference_id: string;
  notes: string;
  movement_at: string;
}

export interface StockAlert extends TenantEntity {
  product_id: string;
  product_name: string;
  current_qty: number;
  min_stock_qty: number;
  severity: 'warning' | 'critical';
  status: 'open' | 'resolved';
  linked_task_id: string | null;
  resolved_at: string | null;
}

export interface Supplier extends TenantEntity {
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  is_active: boolean;
}

export interface PurchaseRequest extends TenantEntity {
  request_number: string;
  title: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  estimated_cost_idr: number;
  needed_by: string | null;
  status: 'draft' | 'requested' | 'approved' | 'converted' | 'rejected';
  notes: string;
}

export interface PurchaseOrder extends TenantEntity {
  po_number: string;
  supplier_id: string | null;
  supplier_name: string;
  purchase_request_id: string | null;
  order_date: string;
  expected_date: string | null;
  status: PurchaseStatus;
  items_json: string;
  total_idr: number;
  notes: string;
  linked_task_id: string | null;
}

export interface GoodsReceipt extends TenantEntity {
  receipt_number: string;
  purchase_order_id: string;
  supplier_id: string | null;
  received_at: string;
  received_by_name: string;
  items_json: string;
  notes: string;
  linked_task_id: string | null;
}

/* ===========================
   8. FINANCE (4 tables)
   =========================== */

export interface CashAccount extends TenantEntity {
  name: string;
  account_type: 'cash' | 'bank' | 'ewallet';
  opening_balance_idr: number;
  current_balance_idr: number;
  is_active: boolean;
}

export interface ExpenseCategory extends TenantEntity {
  name: string;
  tx_type: 'income' | 'expense';
  description: string;
}

export interface FinancialTransaction extends TenantEntity {
  cash_account_id: string;
  category_id: string | null;
  category_name: string;
  tx_type: FinanceTransactionType;
  amount_idr: number;
  tx_date: string;
  description: string;
  reference_type: 'sales_order' | 'purchase_order' | 'manual' | null;
  reference_id: string | null;
}

export interface Budget extends TenantEntity {
  name: string;
  category_id: string | null;
  period_month: string; // YYYY-MM
  limit_idr: number;
  notes: string;
}

/* ===========================
   9. LICENSE & SYSTEM (8 tables)
   =========================== */

export interface LicenseRecord extends BaseEntity {
  business_id: string | null;
  license_id: string;
  tier: LicenseTier;
  status: LicenseStatus;
  licensee_name: string;
  licensee_email: string;
  max_businesses: number;
  max_members: number;
  max_devices: number;
  issued_at: string;
  expires_at: string | null;
  raw_payload_json: string;
  signature_base64: string;
  verified_at: string;
}

export interface DeviceActivation extends BaseEntity {
  license_record_id: string;
  device_id: string;
  device_name: string;
  platform: 'web' | 'android';
  activated_at: string;
  deactivated_at: string | null;
  is_active: boolean;
}

export interface LicenseAuditLog extends BaseEntity {
  license_id: string | null;
  device_id: string;
  action: 'imported' | 'verified' | 'activated' | 'transferred' | 'expired' | 'validation_failed';
  status: 'ok' | 'error';
  message: string;
  actor_user_id: string | null;
}

export interface AuditLog extends TenantEntity {
  actor_user_id: string | null;
  actor_name: string;
  module: string;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  metadata_json: string;
}

export interface AppSetting extends BaseEntity {
  key: string;
  value_json: string;
}

export interface BackupHistory extends BaseEntity {
  business_id: string | null;
  backup_type: 'full' | 'selective';
  is_encrypted: boolean;
  schema_version: number;
  checksum_sha256: string;
  record_count: number;
  file_name: string;
  file_size_bytes: number;
  tables_included: string[];
  notes: string;
}

export interface ImportHistory extends BaseEntity {
  business_id: string | null;
  file_name: string;
  schema_version: number;
  checksum_sha256: string;
  added_count: number;
  updated_count: number;
  skipped_count: number;
  conflict_count: number;
  status: 'completed' | 'failed';
  notes: string;
}

export interface SchemaMigration {
  id: string;
  version: number;
  name: string;
  applied_at: string;
  checksum: string;
}

/* ===========================
   TABLE REGISTRY MAP (51 tables)
   =========================== */

export interface TableRecordMap {
  businesses: Business;
  business_settings: BusinessSettings;
  users: User;
  business_members: BusinessMember;
  roles: RoleEntity;
  permissions: PermissionEntity;

  tasks: Task;
  task_checklists: TaskChecklist;
  task_comments: TaskComment;
  task_attachments: TaskAttachment;
  task_labels: TaskLabel;
  projects: Project;
  project_members: ProjectMember;

  calendars: CalendarEntity;
  events: CalendarEvent;
  reminders: Reminder;
  recurring_schedules: RecurringSchedule;

  notes: Note;
  sop_documents: SopDocument;
  sop_steps: SopStep;

  automation_rules: AutomationRule;
  automation_triggers: AutomationTrigger;
  automation_conditions: AutomationCondition;
  automation_actions: AutomationAction;
  automation_logs: AutomationLog;

  customers: Customer;
  customer_interactions: CustomerInteraction;
  follow_ups: FollowUp;
  sales_orders: SalesOrder;
  sales_order_items: SalesOrderItem;
  sales_activities: SalesActivity;

  products: Product;
  product_categories: ProductCategory;
  stock_movements: StockMovement;
  stock_alerts: StockAlert;
  suppliers: Supplier;
  purchase_requests: PurchaseRequest;
  purchase_orders: PurchaseOrder;
  goods_receipts: GoodsReceipt;

  cash_accounts: CashAccount;
  financial_transactions: FinancialTransaction;
  expense_categories: ExpenseCategory;
  budgets: Budget;

  license_records: LicenseRecord;
  device_activations: DeviceActivation;
  license_audit_logs: LicenseAuditLog;
  audit_logs: AuditLog;
  app_settings: AppSetting;
  backup_history: BackupHistory;
  import_history: ImportHistory;
  schema_migrations: SchemaMigration;
}

export type TableName = keyof TableRecordMap;

export const ALL_TABLE_NAMES: readonly TableName[] = [
  'businesses',
  'business_settings',
  'users',
  'business_members',
  'roles',
  'permissions',
  'tasks',
  'task_checklists',
  'task_comments',
  'task_attachments',
  'task_labels',
  'projects',
  'project_members',
  'calendars',
  'events',
  'reminders',
  'recurring_schedules',
  'notes',
  'sop_documents',
  'sop_steps',
  'automation_rules',
  'automation_triggers',
  'automation_conditions',
  'automation_actions',
  'automation_logs',
  'customers',
  'customer_interactions',
  'follow_ups',
  'sales_orders',
  'sales_order_items',
  'sales_activities',
  'products',
  'product_categories',
  'stock_movements',
  'stock_alerts',
  'suppliers',
  'purchase_requests',
  'purchase_orders',
  'goods_receipts',
  'cash_accounts',
  'financial_transactions',
  'expense_categories',
  'budgets',
  'license_records',
  'device_activations',
  'license_audit_logs',
  'audit_logs',
  'app_settings',
  'backup_history',
  'import_history',
  'schema_migrations',
] as const;

export const TENANT_SCOPED_TABLES: readonly TableName[] = [
  'business_settings',
  'business_members',
  'tasks',
  'task_checklists',
  'task_comments',
  'task_attachments',
  'task_labels',
  'projects',
  'project_members',
  'calendars',
  'events',
  'reminders',
  'recurring_schedules',
  'notes',
  'sop_documents',
  'sop_steps',
  'automation_rules',
  'automation_triggers',
  'automation_conditions',
  'automation_actions',
  'automation_logs',
  'customers',
  'customer_interactions',
  'follow_ups',
  'sales_orders',
  'sales_order_items',
  'sales_activities',
  'products',
  'product_categories',
  'stock_movements',
  'stock_alerts',
  'suppliers',
  'purchase_requests',
  'purchase_orders',
  'goods_receipts',
  'cash_accounts',
  'financial_transactions',
  'expense_categories',
  'budgets',
  'audit_logs',
] as const;

export interface PurchaseLineItem {
  product_id: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  unit: string;
  unit_cost_idr: number;
  line_total_idr: number;
}
