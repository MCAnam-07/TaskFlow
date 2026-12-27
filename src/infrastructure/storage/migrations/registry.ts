export interface MigrationDefinition {
  version: number;
  name: string;
  checksum: string;
  description: string;
}

export const CURRENT_SCHEMA_VERSION = 3;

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
  {
    version: 3,
    name: '003_email_verification_and_totp_2fa',
    checksum: 'v3-taskflow-umkm-email-totp-recovery',
    description: 'Penambahan verifikasi email, autentikasi 2 faktor (TOTP RFC 6238 / 2FAS Auth), dan kode pemulihan akun ter-hash.',
  },
] as const;
