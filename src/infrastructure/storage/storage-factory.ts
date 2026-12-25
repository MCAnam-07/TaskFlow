import { Capacitor } from '@capacitor/core';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { DexieStorageAdapter } from './dexie/dexie-storage.adapter';
import { CapacitorSqliteStorageAdapter } from './sqlite/capacitor-sqlite.adapter';

/**
 * Selects the appropriate offline storage engine at runtime:
 * - Native Android (Capacitor): SQLite via @capacitor-community/sqlite
 * - Web / PWA: IndexedDB via Dexie.js
 */
export function createStorageAdapter(dbName?: string): StorageAdapter {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return new CapacitorSqliteStorageAdapter(dbName ?? 'taskflow_umkm');
  }
  return new DexieStorageAdapter(dbName ?? 'taskflow_umkm_db');
}
