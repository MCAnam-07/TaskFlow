export interface MigrationDefinition {
  version: number;
  name: string;
  checksum: string;
  description: string;
}

export const CURRENT_SCHEMA_VERSION = 2;

export const SCHEMA_MIGRATIONS: readonly MigrationDefinition[] = [
  {
    version: 1,
    name: '001_initial_51_tables',
    checksum: 'v1-taskflow-umkm-51-tables-core',
    description: 'Skema awal 51 tabel TaskFlow UMKM (Business, Productivity, Calendar, Documents, Automation, Sales, Inventory, Procurement, Finance, License & System).',
  },
  {
    version: 2,
    name: '002_indexes_and_automation_idempotency',
    checksum: 'v2-taskflow-umkm-indexes-idempotency',
    description: 'Penambahan indeks komposit multi-business (business_id + status/due_date/sku) dan indeks idempotency automation_logs.',
  },
] as const;
