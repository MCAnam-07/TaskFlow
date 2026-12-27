export type DomainErrorCode =
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'TENANT_ISOLATION_VIOLATION'
  | 'NOT_FOUND'
  | 'CONCURRENCY_CONFLICT'
  | 'AUTH_INVALID'
  | 'LICENSE_POLICY_RESTRICTED'
  | 'AUTOMATION_LOOP_DETECTED'
  | 'DUPLICATE_ACTION_PREVENTED'
  | 'INTEGRITY_ERROR'
  | 'STORAGE_ERROR';

export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly details?: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_ERROR', message, details);
    this.name = 'ValidationError';
  }
}

export class PermissionDeniedError extends DomainError {
  constructor(permission: string, role?: string) {
    super(
      'PERMISSION_DENIED',
      `Akses ditolak: peran "${role ?? 'tidak diketahui'}" tidak memiliki izin "${permission}".`,
      { permission, role },
    );
    this.name = 'PermissionDeniedError';
  }
}

export class TenantIsolationError extends DomainError {
  constructor(expectedBusinessId: string, actualBusinessId: string | undefined) {
    super(
      'TENANT_ISOLATION_VIOLATION',
      'Pelanggaran isolasi data usaha: akses lintas usaha tidak diizinkan.',
      { expectedBusinessId, actualBusinessId },
    );
    this.name = 'TenantIsolationError';
  }
}

export class NotFoundError extends DomainError {
  constructor(entity: string, id: string) {
    super('NOT_FOUND', `${entity} dengan ID "${id}" tidak ditemukan.`, { entity, id });
    this.name = 'NotFoundError';
  }
}

export class ConcurrencyConflictError extends DomainError {
  constructor(entity: string, id: string, expectedVersion: number, actualVersion: number) {
    super(
      'CONCURRENCY_CONFLICT',
      `Konflik versi data pada ${entity} (${id}). Muat ulang data lalu coba lagi.`,
      { entity, id, expectedVersion, actualVersion },
    );
    this.name = 'ConcurrencyConflictError';
  }
}

export class AuthError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('AUTH_INVALID', message, details);
    this.name = 'AuthError';
  }
}

export class LicensePolicyError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('LICENSE_POLICY_RESTRICTED', message, details);
    this.name = 'LicensePolicyError';
  }
}

export class AutomationLoopError extends DomainError {
  constructor(ruleId: string, depth: number) {
    super(
      'AUTOMATION_LOOP_DETECTED',
      `Proteksi infinite loop menghentikan aturan otomatisasi (${ruleId}) pada kedalaman ${depth}.`,
      { ruleId, depth },
    );
    this.name = 'AutomationLoopError';
  }
}

export class DuplicateActionError extends DomainError {
  constructor(idempotencyKey: string) {
    super(
      'DUPLICATE_ACTION_PREVENTED',
      `Aksi duplikat dicegah oleh idempotency key: ${idempotencyKey}.`,
      { idempotencyKey },
    );
    this.name = 'DuplicateActionError';
  }
}

export class IntegrityError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('INTEGRITY_ERROR', message, details);
    this.name = 'IntegrityError';
  }
}
