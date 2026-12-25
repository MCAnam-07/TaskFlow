import type { AuditLog } from '@/domain/entities/types';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';

const SENSITIVE_KEY_PATTERN = /password|secret|token|pin_hash|private|passphrase/i;

function sanitizeMetadata(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export class AuditService {
  private readonly repo: TenantRepository<'audit_logs'>;

  constructor(storage: StorageAdapter) {
    this.repo = new TenantRepository(storage, 'audit_logs');
  }

  public async record(
    ctx: AuthContext,
    params: {
      module: string;
      entityType: string;
      entityId: string;
      action: string;
      summary: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<AuditLog> {
    return await this.repo.create(ctx.businessId, ctx.userId, {
      actor_user_id: ctx.userId,
      actor_name: ctx.actorName,
      module: params.module,
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      summary: params.summary,
      metadata_json: JSON.stringify(sanitizeMetadata(params.metadata)),
    });
  }

  public async listRecent(ctx: AuthContext, limit = 100): Promise<AuditLog[]> {
    assertPermission(ctx, 'audit:read');
    const all = await this.repo.list(ctx.businessId);
    return all
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  public async listByEntity(
    ctx: AuthContext,
    entityType: string,
    entityId: string,
  ): Promise<AuditLog[]> {
    const all = await this.repo.list(ctx.businessId);
    return all
      .filter((l) => l.entity_type === entityType && l.entity_id === entityId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}
