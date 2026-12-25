import {
  ALL_TABLE_NAMES,
  type BackupHistory,
  type ImportHistory,
  type TableName,
} from '@/domain/entities/types';
import { IntegrityError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  canonicalJsonStringify,
  decryptAes256Gcm,
  encryptAes256Gcm,
  sha256Hex,
  type EncryptedBackupCipher,
} from '@/infrastructure/crypto/crypto.service';
import { GlobalRepository } from '@/infrastructure/repositories/base.repository';
import { CURRENT_SCHEMA_VERSION } from '@/infrastructure/storage/migrations/registry';
import { nowIso } from '@/presentation/lib/utils';

export type BackupScopeGroup =
  | 'productivity'
  | 'calendar'
  | 'documents'
  | 'automation'
  | 'sales_customers'
  | 'inventory_procurement'
  | 'finance';

export const SELECTIVE_BACKUP_GROUPS: Record<BackupScopeGroup, { label: string; tables: TableName[] }> = {
  productivity: {
    label: 'Produktivitas (Tugas & Proyek)',
    tables: ['tasks', 'task_checklists', 'task_comments', 'task_attachments', 'task_labels', 'projects', 'project_members'],
  },
  calendar: {
    label: 'Kalender & Pengingat',
    tables: ['calendars', 'events', 'reminders', 'recurring_schedules'],
  },
  documents: {
    label: 'SOP & Catatan',
    tables: ['notes', 'sop_documents', 'sop_steps'],
  },
  automation: {
    label: 'Aturan & Log Otomatisasi',
    tables: ['automation_rules', 'automation_triggers', 'automation_conditions', 'automation_actions', 'automation_logs'],
  },
  sales_customers: {
    label: 'Pelanggan & Penjualan',
    tables: ['customers', 'customer_interactions', 'follow_ups', 'sales_orders', 'sales_order_items', 'sales_activities'],
  },
  inventory_procurement: {
    label: 'Persediaan & Pembelian',
    tables: ['product_categories', 'products', 'stock_movements', 'stock_alerts', 'suppliers', 'purchase_requests', 'purchase_orders', 'goods_receipts'],
  },
  finance: {
    label: 'Keuangan Sederhana',
    tables: ['cash_accounts', 'expense_categories', 'financial_transactions', 'budgets'],
  },
};

export interface BackupMetadata {
  app: 'TaskFlow UMKM';
  formatVersion: 1;
  schemaVersion: number;
  backupType: 'full' | 'selective';
  businessId: string | null;
  exportedAt: string;
  exportedBy: string;
  tablesIncluded: TableName[];
  recordCount: number;
}

export interface PlainBackupEnvelope {
  encrypted: false;
  metadata: BackupMetadata;
  checksumSha256: string;
  data: Partial<Record<TableName, unknown[]>>;
}

export interface EncryptedBackupEnvelope {
  encrypted: true;
  metadata: BackupMetadata;
  checksumSha256: string;
  cipher: EncryptedBackupCipher;
}

export type BackupEnvelope = PlainBackupEnvelope | EncryptedBackupEnvelope;

export interface RestorePreviewItem {
  table: TableName;
  toAdd: number;
  toUpdate: number;
  conflicts: number;
  unchanged: number;
}

export interface RestorePreview {
  metadata: BackupMetadata;
  checksumSha256: string;
  totalToAdd: number;
  totalToUpdate: number;
  totalConflicts: number;
  totalUnchanged: number;
  perTable: RestorePreviewItem[];
  resolvedData: Partial<Record<TableName, unknown[]>>;
}

export type RestoreConflictStrategy = 'overwrite_all' | 'overwrite_newer' | 'skip_existing';

export class BackupService {
  private readonly storage: StorageAdapter;
  private readonly platform: PlatformAdapter;
  private readonly backupHistoryRepo: GlobalRepository<'backup_history'>;
  private readonly importHistoryRepo: GlobalRepository<'import_history'>;

  constructor(storage: StorageAdapter, platform: PlatformAdapter) {
    this.storage = storage;
    this.platform = platform;
    this.backupHistoryRepo = new GlobalRepository(storage, 'backup_history');
    this.importHistoryRepo = new GlobalRepository(storage, 'import_history');
  }

  public async listBackupHistory(): Promise<BackupHistory[]> {
    return (await this.backupHistoryRepo.getAll()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
  }

  public async listImportHistory(): Promise<ImportHistory[]> {
    return (await this.importHistoryRepo.getAll()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
  }

  /**
   * Creates either a Full or Selective backup in plain JSON or AES-256-GCM encrypted JSON.
   * Always permitted regardless of license expiration/degradation (non-lockout guarantee).
   */
  public async createBackup(
    ctx: AuthContext,
    options: {
      backupType: 'full' | 'selective';
      groups?: BackupScopeGroup[];
      encrypt?: boolean;
      passphrase?: string;
      notes?: string;
      saveToDisk?: boolean;
    },
  ): Promise<{ fileName: string; jsonText: string; history: BackupHistory }> {
    assertPermission(ctx, 'backup:export');

    let tables: TableName[];
    if (options.backupType === 'full') {
      tables = ALL_TABLE_NAMES.filter(
        (t) => t !== 'backup_history' && t !== 'import_history',
      );
    } else {
      const selectedGroups = options.groups ?? [];
      if (selectedGroups.length === 0) {
        throw new ValidationError('Pilih minimal satu modul untuk selective backup.');
      }
      const set = new Set<TableName>();
      for (const g of selectedGroups) {
        for (const t of SELECTIVE_BACKUP_GROUPS[g].tables) {
          set.add(t);
        }
      }
      tables = Array.from(set);
    }

    const rawSnapshot = await this.storage.exportSnapshot(tables);
    // Filter selective backup strictly to the active business so selective export respects isolation
    const scopedData: Partial<Record<TableName, unknown[]>> = {};
    let recordCount = 0;
    for (const table of tables) {
      const rows = rawSnapshot[table] ?? [];
      if (options.backupType === 'selective') {
        const filtered = rows.filter((r) => {
          const rec = r as { business_id?: string };
          return rec.business_id === undefined || rec.business_id === ctx.businessId;
        });
        scopedData[table] = filtered;
        recordCount += filtered.length;
      } else {
        scopedData[table] = rows;
        recordCount += rows.length;
      }
    }

    const canonicalData = canonicalJsonStringify(scopedData);
    const checksumSha256 = await sha256Hex(canonicalData);
    const schemaVersion = await this.storage.getCurrentSchemaVersion();

    const metadata: BackupMetadata = {
      app: 'TaskFlow UMKM',
      formatVersion: 1,
      schemaVersion,
      backupType: options.backupType,
      businessId: options.backupType === 'selective' ? ctx.businessId : null,
      exportedAt: nowIso(),
      exportedBy: ctx.actorName,
      tablesIncluded: tables,
      recordCount,
    };

    let envelope: BackupEnvelope;
    if (options.encrypt) {
      if (!options.passphrase || options.passphrase.length < 8) {
        throw new ValidationError('Kata sandi enkripsi backup minimal 8 karakter.');
      }
      const cipher = await encryptAes256Gcm(canonicalData, options.passphrase);
      envelope = {
        encrypted: true,
        metadata,
        checksumSha256,
        cipher,
      };
    } else {
      envelope = {
        encrypted: false,
        metadata,
        checksumSha256,
        data: scopedData,
      };
    }

    const jsonText = JSON.stringify(envelope, null, 2);
    const stamp = nowIso().replace(/[:.]/g, '-').slice(0, 19);
    const ext = options.encrypt ? 'tflowbak.enc.json' : 'tflowbak.json';
    const fileName = `taskflow_${options.backupType}_${stamp}.${ext}`;

    if (options.saveToDisk !== false) {
      await this.platform.saveTextFile(fileName, jsonText, 'application/json');
    }

    const history = await this.backupHistoryRepo.create({
      business_id: options.backupType === 'selective' ? ctx.businessId : null,
      backup_type: options.backupType,
      is_encrypted: Boolean(options.encrypt),
      schema_version: schemaVersion,
      checksum_sha256: checksumSha256,
      record_count: recordCount,
      file_name: fileName,
      file_size_bytes: new TextEncoder().encode(jsonText).byteLength,
      tables_included: tables,
      notes: options.notes?.trim() ?? '',
      created_by: ctx.userId,
    });

    return { fileName, jsonText, history };
  }

  /**
   * Validates backup JSON, decrypts if AES-256-GCM encrypted, verifies SHA-256 checksum,
   * checks schema version compatibility, and computes a complete Restore Preview + Conflict Detection.
   */
  public async previewRestore(
    ctx: AuthContext,
    rawJsonText: string,
    passphrase?: string,
  ): Promise<RestorePreview> {
    assertPermission(ctx, 'backup:restore');
    let parsed: BackupEnvelope;
    try {
      parsed = JSON.parse(rawJsonText) as BackupEnvelope;
    } catch {
      throw new IntegrityError('File backup bukan JSON yang valid.');
    }

    if (!parsed || typeof parsed !== 'object' || !parsed.metadata || parsed.metadata.app !== 'TaskFlow UMKM') {
      throw new IntegrityError('File ini bukan format backup resmi TaskFlow UMKM.');
    }
    if (parsed.metadata.schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw new IntegrityError(
        `Versi skema backup (v${parsed.metadata.schemaVersion}) lebih baru daripada aplikasi saat ini (v${CURRENT_SCHEMA_VERSION}).`,
      );
    }

    let resolvedData: Partial<Record<TableName, unknown[]>>;
    if (parsed.encrypted) {
      if (!passphrase) {
        throw new ValidationError('Backup ini terenkripsi AES-256-GCM. Masukkan kata sandi dekripsi.');
      }
      const decryptedStr = await decryptAes256Gcm(parsed.cipher, passphrase);
      const recomputedHash = await sha256Hex(decryptedStr);
      if (recomputedHash !== parsed.checksumSha256) {
        throw new IntegrityError(
          'Checksum SHA-256 tidak cocok! Isi backup terenkripsi telah dimodifikasi atau rusak.',
        );
      }
      resolvedData = JSON.parse(decryptedStr) as Partial<Record<TableName, unknown[]>>;
    } else {
      const canonical = canonicalJsonStringify(parsed.data ?? {});
      const recomputedHash = await sha256Hex(canonical);
      if (recomputedHash !== parsed.checksumSha256) {
        throw new IntegrityError(
          'Checksum SHA-256 tidak cocok! File backup telah dimodifikasi (tampered) atau korup.',
        );
      }
      resolvedData = parsed.data;
    }

    const allowedSet = new Set<string>(ALL_TABLE_NAMES);
    const perTable: RestorePreviewItem[] = [];
    let totalToAdd = 0;
    let totalToUpdate = 0;
    let totalConflicts = 0;
    let totalUnchanged = 0;

    for (const [tableKey, rowsUnknown] of Object.entries(resolvedData)) {
      if (!allowedSet.has(tableKey) || !Array.isArray(rowsUnknown)) {
        throw new IntegrityError(`Tabel tidak dikenal atau korup dalam backup: ${tableKey}`);
      }
      const table = tableKey as TableName;
      const existingRows = await this.storage.getAll(table, { includeDeleted: true });
      const existingMap = new Map<string, Record<string, unknown>>(
        existingRows.map((r) => [String((r as { id: string }).id), r as unknown as Record<string, unknown>]),
      );

      let toAdd = 0;
      let toUpdate = 0;
      let conflicts = 0;
      let unchanged = 0;

      for (const item of rowsUnknown) {
        if (!item || typeof item !== 'object' || !('id' in item)) {
          throw new IntegrityError(`Baris tanpa ID ditemukan pada tabel ${table}.`);
        }
        const incoming = item as Record<string, unknown>;
        const id = String(incoming.id);
        const current = existingMap.get(id);
        if (!current) {
          toAdd += 1;
        } else if (canonicalJsonStringify(current) === canonicalJsonStringify(incoming)) {
          unchanged += 1;
        } else {
          toUpdate += 1;
          const currentVer = Number(current.version ?? 1);
          const incomingVer = Number(incoming.version ?? 1);
          const currentUpd = String(current.updated_at ?? '');
          const incomingUpd = String(incoming.updated_at ?? '');
          if (currentVer > incomingVer || currentUpd > incomingUpd) {
            conflicts += 1;
          }
        }
      }

      perTable.push({ table, toAdd, toUpdate, conflicts, unchanged });
      totalToAdd += toAdd;
      totalToUpdate += toUpdate;
      totalConflicts += conflicts;
      totalUnchanged += unchanged;
    }

    return {
      metadata: parsed.metadata,
      checksumSha256: parsed.checksumSha256,
      totalToAdd,
      totalToUpdate,
      totalConflicts,
      totalUnchanged,
      perTable,
      resolvedData,
    };
  }

  /**
   * Executes transactional restore based on a validated RestorePreview and chosen conflict policy.
   */
  public async executeRestore(
    ctx: AuthContext,
    preview: RestorePreview,
    fileName: string,
    strategy: RestoreConflictStrategy = 'overwrite_all',
  ): Promise<ImportHistory> {
    assertPermission(ctx, 'backup:restore');
    const tablesToTouch = Object.keys(preview.resolvedData) as TableName[];
    if (tablesToTouch.length === 0) {
      throw new ValidationError('Tidak ada data yang akan dipulihkan.');
    }

    let addedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    await this.storage.transaction(tablesToTouch, async () => {
      for (const table of tablesToTouch) {
        const incomingRows = (preview.resolvedData[table] ?? []) as Record<string, unknown>[];
        for (const incoming of incomingRows) {
          const id = String(incoming.id);
          const current = await this.storage.getById(table, id);
          if (!current) {
            await this.storage.put(table, incoming as never);
            addedCount += 1;
            continue;
          }
          if (strategy === 'skip_existing') {
            skippedCount += 1;
            continue;
          }
          if (strategy === 'overwrite_newer') {
            const currentUpd = String((current as { updated_at?: string }).updated_at ?? '');
            const incomingUpd = String(incoming.updated_at ?? '');
            if (currentUpd > incomingUpd) {
              skippedCount += 1;
              continue;
            }
          }
          await this.storage.put(table, incoming as never);
          updatedCount += 1;
        }
      }
    });

    return await this.importHistoryRepo.create({
      business_id: preview.metadata.businessId,
      file_name: fileName,
      schema_version: preview.metadata.schemaVersion,
      checksum_sha256: preview.checksumSha256,
      added_count: addedCount,
      updated_count: updatedCount,
      skipped_count: skippedCount,
      conflict_count: preview.totalConflicts,
      status: 'completed',
      notes: `Restore (${strategy}): +${addedCount} baru, ~${updatedCount} diperbarui, ${skippedCount} dilewati.`,
      created_by: ctx.userId,
    });
  }
}
