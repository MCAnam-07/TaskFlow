import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import {
  ALL_TABLE_NAMES,
  type SchemaMigration,
  type TableName,
  type TableRecordMap,
} from '@/domain/entities/types';
import { DomainError } from '@/domain/errors/domain-errors';
import type { QueryOptions, StorageAdapter } from '@/domain/ports/storage.port';
import { CURRENT_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from '../migrations/registry';
import {
  SQLITE_BOOLEAN_COLUMNS,
  SQLITE_JSON_COLUMNS,
  SQLITE_MIGRATION_V1_STATEMENTS,
  SQLITE_MIGRATION_V2_STATEMENTS,
  SQLITE_MIGRATION_V3_STATEMENTS,
} from './sqlite-schema';

const ALLOWED_TABLES = new Set<string>(ALL_TABLE_NAMES);

function assertValidTable(tableName: string): void {
  if (!ALLOWED_TABLES.has(tableName)) {
    throw new DomainError('STORAGE_ERROR', `Nama tabel tidak valid: ${tableName}`);
  }
}

function assertValidColumn(col: string): void {
  if (!/^[a-z][a-z0-9_]*$/.test(col)) {
    throw new DomainError('STORAGE_ERROR', `Nama kolom tidak valid: ${col}`);
  }
}

function serializeRowForSqlite(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    assertValidColumn(key);
    if (value === undefined || value === null) {
      out[key] = null;
    } else if (SQLITE_BOOLEAN_COLUMNS.has(key)) {
      out[key] = value ? 1 : 0;
    } else if (SQLITE_JSON_COLUMNS.has(key)) {
      out[key] = typeof value === 'string' ? value : JSON.stringify(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function deserializeRowFromSqlite<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      out[key] = null;
    } else if (SQLITE_BOOLEAN_COLUMNS.has(key)) {
      out[key] = value === 1 || value === true || value === '1';
    } else if (SQLITE_JSON_COLUMNS.has(key)) {
      try {
        out[key] = typeof value === 'string' ? JSON.parse(value) : value;
      } catch {
        out[key] = [];
      }
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

/**
 * Capacitor SQLite StorageAdapter for Android native runtime.
 * Implements the exact same StorageAdapter interface as DexieStorageAdapter so
 * all domain and application business logic runs unchanged on Android.
 */
export class CapacitorSqliteStorageAdapter implements StorageAdapter {
  public readonly backend = 'capacitor-sqlite' as const;
  private readonly sqlite: SQLiteConnection;
  private readonly dbName: string;
  private db: SQLiteDBConnection | null = null;
  private initialized = false;
  private inTransaction = false;

  constructor(dbName: string = 'taskflow_umkm') {
    this.dbName = dbName;
    this.sqlite = new SQLiteConnection(CapacitorSQLite);
  }

  private getConn(): SQLiteDBConnection {
    if (!this.db) {
      throw new DomainError('STORAGE_ERROR', 'Koneksi SQLite belum diinisialisasi.');
    }
    return this.db;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    const ret = await this.sqlite.checkConnectionsConsistency();
    const isConn = (await this.sqlite.isConnection(this.dbName, false)).result;
    if (ret.result && isConn) {
      this.db = await this.sqlite.retrieveConnection(this.dbName, false);
    } else {
      this.db = await this.sqlite.createConnection(
        this.dbName,
        false,
        'no-encryption',
        CURRENT_SCHEMA_VERSION,
        false,
      );
    }
    await this.db.open();
    await this.runMigrations();
    this.initialized = true;
  }

  private async runMigrations(): Promise<void> {
    const conn = this.getConn();
    // Bootstrap schema_migrations table first
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL UNIQUE,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        checksum TEXT NOT NULL
      );
    `);

    const appliedRes = await conn.query('SELECT version FROM schema_migrations;');
    const appliedVersions = new Set<number>(
      (appliedRes.values ?? []).map((row) => Number(row.version)),
    );

    const migrationScripts: Record<number, readonly string[]> = {
      1: SQLITE_MIGRATION_V1_STATEMENTS,
      2: SQLITE_MIGRATION_V2_STATEMENTS,
      3: SQLITE_MIGRATION_V3_STATEMENTS,
    };

    for (const mig of SCHEMA_MIGRATIONS) {
      if (appliedVersions.has(mig.version)) continue;
      const statements = migrationScripts[mig.version] ?? [];
      await conn.execute(statements.join('\n'));
      const record: SchemaMigration = {
        id: `mig-${mig.version}`,
        version: mig.version,
        name: mig.name,
        applied_at: new Date().toISOString(),
        checksum: mig.checksum,
      };
      await conn.run(
        'INSERT OR REPLACE INTO schema_migrations (id, version, name, applied_at, checksum) VALUES (?, ?, ?, ?, ?);',
        [record.id, record.version, record.name, record.applied_at, record.checksum],
      );
    }
  }

  public async close(): Promise<void> {
    if (this.db) {
      await this.sqlite.closeConnection(this.dbName, false);
      this.db = null;
    }
    this.initialized = false;
  }

  public async getCurrentSchemaVersion(): Promise<number> {
    const conn = this.getConn();
    const res = await conn.query('SELECT MAX(version) as max_version FROM schema_migrations;');
    const val = res.values?.[0]?.max_version;
    return val ? Number(val) : CURRENT_SCHEMA_VERSION;
  }

  public getTableNames(): readonly TableName[] {
    return ALL_TABLE_NAMES;
  }

  public async getById<K extends TableName>(
    tableName: K,
    id: string,
  ): Promise<TableRecordMap[K] | null> {
    assertValidTable(tableName);
    const conn = this.getConn();
    const res = await conn.query(`SELECT * FROM ${tableName} WHERE id = ? LIMIT 1;`, [id]);
    const row = res.values?.[0];
    return row ? deserializeRowFromSqlite<TableRecordMap[K]>(row) : null;
  }

  public async getAll<K extends TableName>(
    tableName: K,
    options?: QueryOptions,
  ): Promise<TableRecordMap[K][]> {
    assertValidTable(tableName);
    const conn = this.getConn();
    const clauses: string[] = [];
    if (!options?.includeDeleted && tableName !== 'schema_migrations') {
      clauses.push('deleted_at IS NULL');
    }
    const whereSql = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
    const limitSql =
      options?.limit !== undefined ? ` LIMIT ${Math.max(0, Math.floor(options.limit))}` : '';
    const offsetSql =
      options?.offset !== undefined ? ` OFFSET ${Math.max(0, Math.floor(options.offset))}` : '';

    const res = await conn.query(`SELECT * FROM ${tableName}${whereSql}${limitSql}${offsetSql};`);
    return (res.values ?? []).map((row) => deserializeRowFromSqlite<TableRecordMap[K]>(row));
  }

  public async queryByBusiness<K extends TableName>(
    tableName: K,
    businessId: string,
    options?: QueryOptions,
  ): Promise<TableRecordMap[K][]> {
    assertValidTable(tableName);
    const conn = this.getConn();
    const clauses = ['business_id = ?'];
    if (!options?.includeDeleted && tableName !== 'schema_migrations') {
      clauses.push('deleted_at IS NULL');
    }
    const limitSql =
      options?.limit !== undefined ? ` LIMIT ${Math.max(0, Math.floor(options.limit))}` : '';
    const offsetSql =
      options?.offset !== undefined ? ` OFFSET ${Math.max(0, Math.floor(options.offset))}` : '';
    const res = await conn.query(
      `SELECT * FROM ${tableName} WHERE ${clauses.join(' AND ')}${limitSql}${offsetSql};`,
      [businessId],
    );
    return (res.values ?? []).map((row) => deserializeRowFromSqlite<TableRecordMap[K]>(row));
  }

  public async put<K extends TableName>(tableName: K, record: TableRecordMap[K]): Promise<void> {
    assertValidTable(tableName);
    const conn = this.getConn();
    const serialized = serializeRowForSqlite(record as unknown as Record<string, unknown>);
    const cols = Object.keys(serialized);
    const placeholders = cols.map(() => '?').join(', ');
    const values = cols.map((c) => serialized[c]);
    await conn.run(
      `INSERT OR REPLACE INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders});`,
      values,
      false,
    );
  }

  public async putMany<K extends TableName>(
    tableName: K,
    records: TableRecordMap[K][],
  ): Promise<void> {
    for (const rec of records) {
      await this.put(tableName, rec);
    }
  }

  public async deleteHard<K extends TableName>(tableName: K, id: string): Promise<void> {
    assertValidTable(tableName);
    const conn = this.getConn();
    await conn.run(`DELETE FROM ${tableName} WHERE id = ?;`, [id], false);
  }

  public async clearTable<K extends TableName>(tableName: K): Promise<void> {
    assertValidTable(tableName);
    const conn = this.getConn();
    await conn.run(`DELETE FROM ${tableName};`, [], false);
  }

  public async transaction<T>(_tables: TableName[], work: () => Promise<T>): Promise<T> {
    const conn = this.getConn();
    if (this.inTransaction) {
      return await work();
    }
    this.inTransaction = true;
    await conn.beginTransaction();
    try {
      const result = await work();
      await conn.commitTransaction();
      return result;
    } catch (err) {
      await conn.rollbackTransaction();
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  public async exportSnapshot(
    tables?: TableName[],
  ): Promise<Partial<Record<TableName, unknown[]>>> {
    const selected = tables && tables.length > 0 ? tables : [...ALL_TABLE_NAMES];
    const snapshot: Partial<Record<TableName, unknown[]>> = {};
    for (const tableName of selected) {
      snapshot[tableName] = await this.getAll(tableName, { includeDeleted: true });
    }
    return snapshot;
  }
}
