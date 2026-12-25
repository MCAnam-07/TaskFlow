import type { LicenseRecord, LicenseTier, RecurrenceFrequency, Task } from '../entities/types';
import { ValidationError } from '../errors/domain-errors';

/**
 * Documented Project Progress Formula:
 * - Eligible tasks = tasks belonging to the project with deleted_at === null AND status !== 'cancelled'.
 * - Completed tasks = eligible tasks with status === 'completed'.
 * - If eligible tasks count is 0, progress is 0%.
 * - Otherwise progress = Math.round((completedCount / eligibleCount) * 100), clamped to [0, 100].
 */
export function calculateProjectProgress(tasks: Pick<Task, 'status' | 'deleted_at'>[]): {
  progressPercent: number;
  completedCount: number;
  eligibleCount: number;
  cancelledCount: number;
} {
  const nonDeleted = tasks.filter((t) => t.deleted_at === null);
  const cancelledCount = nonDeleted.filter((t) => t.status === 'cancelled').length;
  const eligible = nonDeleted.filter((t) => t.status !== 'cancelled');
  const completedCount = eligible.filter((t) => t.status === 'completed').length;
  const eligibleCount = eligible.length;
  const progressPercent =
    eligibleCount === 0 ? 0 : Math.min(100, Math.max(0, Math.round((completedCount / eligibleCount) * 100)));

  return { progressPercent, completedCount, eligibleCount, cancelledCount };
}

/**
 * Determine whether a task is overdue relative to referenceIso.
 */
export function isTaskOverdue(
  task: Pick<Task, 'due_date' | 'status' | 'deleted_at'>,
  referenceIso: string = new Date().toISOString(),
): boolean {
  if (task.deleted_at !== null) return false;
  if (!task.due_date) return false;
  if (task.status === 'completed' || task.status === 'cancelled') return false;
  return new Date(task.due_date).getTime() < new Date(referenceIso).getTime();
}

/**
 * Compute next occurrence ISO timestamp for recurring tasks/events/schedules.
 */
export function computeNextOccurrence(
  fromIso: string,
  frequency: RecurrenceFrequency,
  intervalValue: number = 1,
): string {
  const safeInterval = Math.max(1, Math.floor(intervalValue));
  const base = new Date(fromIso);
  if (Number.isNaN(base.getTime())) {
    throw new ValidationError('Tanggal jadwal berulang tidak valid.');
  }

  const next = new Date(base.getTime());
  switch (frequency) {
    case 'daily':
    case 'custom_days':
      next.setUTCDate(next.getUTCDate() + safeInterval);
      break;
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + safeInterval * 7);
      break;
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + safeInterval);
      break;
  }
  return next.toISOString();
}

/**
 * Enforce integer Rupiah representation across all monetary calculations.
 */
export function assertIntegerIdr(amount: number, fieldName: string): number {
  if (!Number.isFinite(amount) || !Number.isInteger(amount)) {
    throw new ValidationError(`${fieldName} harus berupa angka bulat Rupiah (integer).`, {
      fieldName,
      amount,
    });
  }
  return amount;
}

export interface LicenseTierCapabilities {
  tier: LicenseTier;
  label: string;
  maxBusinesses: number;
  maxMembersPerBusiness: number;
  maxActiveAutomationRules: number;
  maxDevices: number;
  encryptedBackupAllowed: boolean;
  exportAlwaysAllowed: true;
  restoreAlwaysAllowed: true;
}

export const LICENSE_TIER_POLICIES: Record<LicenseTier, LicenseTierCapabilities> = {
  trial: {
    tier: 'trial',
    label: 'Mode Uji Coba Lokal',
    maxBusinesses: 2,
    maxMembersPerBusiness: 5,
    maxActiveAutomationRules: 10,
    maxDevices: 1,
    encryptedBackupAllowed: true,
    exportAlwaysAllowed: true,
    restoreAlwaysAllowed: true,
  },
  personal: {
    tier: 'personal',
    label: 'Personal UMKM',
    maxBusinesses: 1,
    maxMembersPerBusiness: 3,
    maxActiveAutomationRules: 10,
    maxDevices: 1,
    encryptedBackupAllowed: true,
    exportAlwaysAllowed: true,
    restoreAlwaysAllowed: true,
  },
  business: {
    tier: 'business',
    label: 'Business UMKM',
    maxBusinesses: 3,
    maxMembersPerBusiness: 25,
    maxActiveAutomationRules: 100,
    maxDevices: 3,
    encryptedBackupAllowed: true,
    exportAlwaysAllowed: true,
    restoreAlwaysAllowed: true,
  },
  business_plus: {
    tier: 'business_plus',
    label: 'Business Plus',
    maxBusinesses: 999,
    maxMembersPerBusiness: 999,
    maxActiveAutomationRules: 999,
    maxDevices: 10,
    encryptedBackupAllowed: true,
    exportAlwaysAllowed: true,
    restoreAlwaysAllowed: true,
  },
};

export interface EffectiveLicensePolicy {
  tier: LicenseTier;
  status: 'trial' | 'active' | 'expired' | 'invalid';
  isDegraded: boolean;
  capabilities: LicenseTierCapabilities;
  warningMessage: string | null;
}

/**
 * Evaluate license policy without EVER locking out user data export or restore.
 */
export function evaluateLicensePolicy(
  record: LicenseRecord | null,
  referenceIso: string = new Date().toISOString(),
): EffectiveLicensePolicy {
  if (!record) {
    return {
      tier: 'trial',
      status: 'trial',
      isDegraded: false,
      capabilities: LICENSE_TIER_POLICIES.trial,
      warningMessage: 'Menggunakan Mode Uji Coba Lokal. Aktifkan file lisensi offline untuk batas usaha penuh.',
    };
  }

  if (record.status === 'invalid' || record.status === 'revoked') {
    return {
      tier: 'personal',
      status: 'invalid',
      isDegraded: true,
      capabilities: {
        ...LICENSE_TIER_POLICIES.personal,
        maxActiveAutomationRules: 3,
      },
      warningMessage:
        'Lisensi tidak valid. Data Anda tetap aman dan dapat diekspor/dipulihkan kapan saja. Beberapa fitur otomatisasi dibatasi.',
    };
  }

  if (record.expires_at && new Date(record.expires_at).getTime() < new Date(referenceIso).getTime()) {
    return {
      tier: record.tier,
      status: 'expired',
      isDegraded: true,
      capabilities: {
        ...LICENSE_TIER_POLICIES.personal,
        maxActiveAutomationRules: 3,
      },
      warningMessage:
        'Masa berlaku lisensi telah berakhir. Akses lihat, backup, ekspor, dan restore data tetap tersedia penuh.',
    };
  }

  const base = LICENSE_TIER_POLICIES[record.tier] ?? LICENSE_TIER_POLICIES.personal;
  return {
    tier: record.tier,
    status: 'active',
    isDegraded: false,
    capabilities: {
      ...base,
      maxBusinesses: Math.max(1, record.max_businesses || base.maxBusinesses),
      maxMembersPerBusiness: Math.max(1, record.max_members || base.maxMembersPerBusiness),
      maxDevices: Math.max(1, record.max_devices || base.maxDevices),
    },
    warningMessage: null,
  };
}

export function evaluateStockAlertSeverity(
  stockQty: number,
  minStockQty: number,
): 'ok' | 'warning' | 'critical' {
  if (stockQty <= 0) return 'critical';
  if (stockQty <= minStockQty) return 'warning';
  return 'ok';
}
