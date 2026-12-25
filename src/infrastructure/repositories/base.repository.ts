import type { BaseEntity, TableName, TableRecordMap, TenantEntity } from '@/domain/entities/types';
import {
  ConcurrencyConflictError,
  NotFoundError,
  TenantIsolationError,
} from '@/domain/errors/domain-errors';
import type { QueryOptions, StorageAdapter } from '@/domain/ports/storage.port';
import { generateUuid, nowIso } from '@/presentation/lib/utils';

export type TenantTableName = {
  [K in TableName]: TableRecordMap[K] extends TenantEntity ? K : never;
}[TableName];

export type BaseTableName = {
  [K in TableName]: TableRecordMap[K] extends BaseEntity ? K : never;
}[TableName];

/**
 * Repository for global (non-tenant-scoped) tables such as users, businesses, roles, permissions,
 * licenses, app_settings, and backup/import history.
 */
export class GlobalRepository<K extends BaseTableName> {
  public readonly tableName: K;
  protected readonly storage: StorageAdapter;

  constructor(storage: StorageAdapter, tableName: K) {
    this.storage = storage;
    this.tableName = tableName;
  }

  public async getById(id: string, includeDeleted = false): Promise<TableRecordMap[K] | null> {
    const rec = await this.storage.getById(this.tableName, id);
    if (!rec) return null;
    if (!includeDeleted && rec.deleted_at !== null) return null;
    return rec;
  }

  public async getAll(options?: QueryOptions): Promise<TableRecordMap[K][]> {
    return await this.storage.getAll(this.tableName, options);
  }

  public async create(
    payload: Omit<TableRecordMap[K], 'id' | 'created_at' | 'updated_at' | 'deleted_at' | 'version'> & {
      id?: string;
    },
  ): Promise<TableRecordMap[K]> {
    const now = nowIso();
    const record = {
      ...payload,
      id: payload.id ?? generateUuid(),
      created_at: now,
      updated_at: now,
      deleted_at: null,
      version: 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, record);
    return record;
  }

  public async update(
    id: string,
    patch: Partial<Omit<TableRecordMap[K], 'id' | 'created_at' | 'version'>>,
    expectedVersion?: number,
  ): Promise<TableRecordMap[K]> {
    const existing = await this.storage.getById(this.tableName, id);
    if (!existing || existing.deleted_at !== null) {
      throw new NotFoundError(this.tableName, id);
    }
    if (expectedVersion !== undefined && existing.version !== expectedVersion) {
      throw new ConcurrencyConflictError(this.tableName, id, expectedVersion, existing.version);
    }
    const updated = {
      ...existing,
      ...patch,
      id: existing.id,
      created_at: existing.created_at,
      updated_at: nowIso(),
      version: existing.version + 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, updated);
    return updated;
  }

  public async softDelete(id: string): Promise<TableRecordMap[K]> {
    const existing = await this.storage.getById(this.tableName, id);
    if (!existing) {
      throw new NotFoundError(this.tableName, id);
    }
    const now = nowIso();
    const updated = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      version: existing.version + 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, updated);
    return updated;
  }
}

/**
 * Multi-business isolated repository.
 * Every single read, list, update, and delete REQUIRES businessId and verifies
 * record.business_id === businessId so cross-business leakage is impossible.
 */
export class TenantRepository<K extends TenantTableName> {
  public readonly tableName: K;
  protected readonly storage: StorageAdapter;

  constructor(storage: StorageAdapter, tableName: K) {
    this.storage = storage;
    this.tableName = tableName;
  }

  public async getById(
    businessId: string,
    id: string,
    includeDeleted = false,
  ): Promise<TableRecordMap[K] | null> {
    const rec = await this.storage.getById(this.tableName, id);
    if (!rec) return null;
    if (rec.business_id !== businessId) {
      throw new TenantIsolationError(businessId, rec.business_id);
    }
    if (!includeDeleted && rec.deleted_at !== null) return null;
    return rec;
  }

  public async list(businessId: string, options?: QueryOptions): Promise<TableRecordMap[K][]> {
    const rows = await this.storage.queryByBusiness(this.tableName, businessId, options);
    // Double-check tenant isolation defensively
    return rows.filter((r) => r.business_id === businessId);
  }

  public async create(
    businessId: string,
    createdBy: string | null,
    payload: Omit<
      TableRecordMap[K],
      'id' | 'business_id' | 'created_at' | 'updated_at' | 'deleted_at' | 'created_by' | 'version'
    > & { id?: string },
  ): Promise<TableRecordMap[K]> {
    const now = nowIso();
    const record = {
      ...payload,
      id: payload.id ?? generateUuid(),
      business_id: businessId,
      created_by: createdBy,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      version: 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, record);
    return record;
  }

  public async update(
    businessId: string,
    id: string,
    patch: Partial<
      Omit<TableRecordMap[K], 'id' | 'business_id' | 'created_at' | 'created_by' | 'version'>
    >,
    expectedVersion?: number,
  ): Promise<TableRecordMap[K]> {
    const existing = await this.storage.getById(this.tableName, id);
    if (!existing) {
      throw new NotFoundError(this.tableName, id);
    }
    if (existing.business_id !== businessId) {
      throw new TenantIsolationError(businessId, existing.business_id);
    }
    if (existing.deleted_at !== null) {
      throw new NotFoundError(this.tableName, id);
    }
    if (expectedVersion !== undefined && existing.version !== expectedVersion) {
      throw new ConcurrencyConflictError(this.tableName, id, expectedVersion, existing.version);
    }
    const updated = {
      ...existing,
      ...patch,
      id: existing.id,
      business_id: existing.business_id,
      created_at: existing.created_at,
      created_by: existing.created_by,
      updated_at: nowIso(),
      version: existing.version + 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, updated);
    return updated;
  }

  public async softDelete(businessId: string, id: string): Promise<TableRecordMap[K]> {
    const existing = await this.storage.getById(this.tableName, id);
    if (!existing) {
      throw new NotFoundError(this.tableName, id);
    }
    if (existing.business_id !== businessId) {
      throw new TenantIsolationError(businessId, existing.business_id);
    }
    const now = nowIso();
    const updated = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      version: existing.version + 1,
    } as TableRecordMap[K];
    await this.storage.put(this.tableName, updated);
    return updated;
  }
}
