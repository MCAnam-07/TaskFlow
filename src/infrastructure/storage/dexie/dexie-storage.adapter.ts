import type { Table } from 'dexie';
import {
  ALL_TABLE_NAMES,
  type SchemaMigration,
  type TableName,
  type TableRecordMap,
} from '@/domain/entities/types';
import type { QueryOptions, StorageAdapter } from '@/domain/ports/storage.port';
import { CURRENT_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from '../migrations/registry';
import { TaskFlowDexieDatabase } from './dexie-database';

export class DexieStorageAdapter implements StorageAdapter {
  public readonly backend = 'dexie-indexeddb' as const;
  private readonly db: TaskFlowDexieDatabase;
  private initialized = false;

  constructor(dbName: string = 'taskflow_umkm_db') {
    this.db = new TaskFlowDexieDatabase(dbName);
  }

  public getRawDexie(): TaskFlowDexieDatabase {
    return this.db;
  }

  private table<K extends TableName>(name: K): Table<TableRecordMap[K], string> {
    return this.db.table(name) as Table<TableRecordMap[K], string>;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.db.open();

    // Ensure schema_migrations accurately records applied migrations idempotently
    const existing = await this.db.schema_migrations.toArray();
    const appliedVersions = new Set(existing.map((m) => m.version));

    const toInsert: SchemaMigration[] = [];
    for (const mig of SCHEMA_MIGRATIONS) {
      if (!appliedVersions.has(mig.version)) {
        toInsert.push({
          id: `mig-${mig.version}`,
          version: mig.version,
          name: mig.name,
          applied_at: new Date().toISOString(),
          checksum: mig.checksum,
        });
      }
    }
    if (toInsert.length > 0) {
      await this.db.schema_migrations.bulkPut(toInsert);
    }
    this.initialized = true;
  }

  public async close(): Promise<void> {
    this.db.close();
    this.initialized = false;
  }

  public async getCurrentSchemaVersion(): Promise<number> {
    const migrations = await this.db.schema_migrations.toArray();
    if (migrations.length === 0) return CURRENT_SCHEMA_VERSION;
    return Math.max(...migrations.map((m) => m.version));
  }

  public getTableNames(): readonly TableName[] {
    return ALL_TABLE_NAMES;
  }

  public async getById<K extends TableName>(
    tableName: K,
    id: string,
  ): Promise<TableRecordMap[K] | null> {
    const row = await this.table(tableName).get(id);
    return row ?? null;
  }

  public async getAll<K extends TableName>(
    tableName: K,
    options?: QueryOptions,
  ): Promise<TableRecordMap[K][]> {
    let rows = await this.table(tableName).toArray();
    if (!options?.includeDeleted) {
      rows = rows.filter((r) => {
        const rec = r as { deleted_at?: string | null };
        return rec.deleted_at === undefined || rec.deleted_at === null;
      });
    }
    if (options?.offset !== undefined || options?.limit !== undefined) {
      const start = options.offset ?? 0;
      const end = options.limit !== undefined ? start + options.limit : undefined;
      rows = rows.slice(start, end);
    }
    return rows;
  }

  public async queryByBusiness<K extends TableName>(
    tableName: K,
    businessId: string,
    options?: QueryOptions,
  ): Promise<TableRecordMap[K][]> {
    const tbl = this.table(tableName);
    let rows: TableRecordMap[K][];
    try {
      rows = await tbl.where('business_id').equals(businessId).toArray();
    } catch {
      const all = await tbl.toArray();
      rows = all.filter((r) => (r as { business_id?: string }).business_id === businessId);
    }
    if (!options?.includeDeleted) {
      rows = rows.filter((r) => {
        const rec = r as { deleted_at?: string | null };
        return rec.deleted_at === undefined || rec.deleted_at === null;
      });
    }
    if (options?.offset !== undefined || options?.limit !== undefined) {
      const start = options.offset ?? 0;
      const end = options.limit !== undefined ? start + options.limit : undefined;
      rows = rows.slice(start, end);
    }
    return rows;
  }

  public async put<K extends TableName>(tableName: K, record: TableRecordMap[K]): Promise<void> {
    await this.table(tableName).put(record);
  }

  public async putMany<K extends TableName>(
    tableName: K,
    records: TableRecordMap[K][],
  ): Promise<void> {
    if (records.length === 0) return;
    await this.table(tableName).bulkPut(records);
  }

  public async deleteHard<K extends TableName>(tableName: K, id: string): Promise<void> {
    await this.table(tableName).delete(id);
  }

  public async clearTable<K extends TableName>(tableName: K): Promise<void> {
    await this.table(tableName).clear();
  }

  public async transaction<T>(tables: TableName[], work: () => Promise<T>): Promise<T> {
    const uniqueTables = Array.from(new Set(tables));
    const dexieTables = uniqueTables.map((name) => this.db.table(name));
    return await this.db.transaction('rw', dexieTables, async () => {
      return await work();
    });
  }

  public async exportSnapshot(
    tables?: TableName[],
  ): Promise<Partial<Record<TableName, unknown[]>>> {
    const selected = tables && tables.length > 0 ? tables : [...ALL_TABLE_NAMES];
    const snapshot: Partial<Record<TableName, unknown[]>> = {};
    for (const tableName of selected) {
      snapshot[tableName] = await this.table(tableName).toArray();
    }
    return snapshot;
  }
}
