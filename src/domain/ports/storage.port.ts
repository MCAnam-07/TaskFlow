import type { TableName, TableRecordMap } from '../entities/types';

export type StorageBackendKind = 'dexie-indexeddb' | 'capacitor-sqlite';

export interface QueryOptions {
  includeDeleted?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Storage-agnostic database adapter interface.
 * Both Web (Dexie IndexedDB) and Android (Capacitor SQLite) implement this contract
 * so domain & application layers share 100% of business logic.
 */
export interface StorageAdapter {
  readonly backend: StorageBackendKind;
  init(): Promise<void>;
  close(): Promise<void>;
  getCurrentSchemaVersion(): Promise<number>;
  getTableNames(): readonly TableName[];

  getById<K extends TableName>(table: K, id: string): Promise<TableRecordMap[K] | null>;
  getAll<K extends TableName>(table: K, options?: QueryOptions): Promise<TableRecordMap[K][]>;
  queryByBusiness<K extends TableName>(
    table: K,
    businessId: string,
    options?: QueryOptions,
  ): Promise<TableRecordMap[K][]>;

  put<K extends TableName>(table: K, record: TableRecordMap[K]): Promise<void>;
  putMany<K extends TableName>(table: K, records: TableRecordMap[K][]): Promise<void>;
  deleteHard<K extends TableName>(table: K, id: string): Promise<void>;
  clearTable<K extends TableName>(table: K): Promise<void>;

  /**
   * Executes a multi-table atomic database transaction.
   */
  transaction<T>(tables: TableName[], work: () => Promise<T>): Promise<T>;

  /**
   * Export raw records across selected (or all) tables for backup.
   */
  exportSnapshot(tables?: TableName[]): Promise<Partial<Record<TableName, unknown[]>>>;
}
