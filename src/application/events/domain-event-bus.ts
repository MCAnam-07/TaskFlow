import type { AutomationTriggerType } from '@/domain/entities/types';
import type { AuthContext } from '@/domain/permissions/rbac';

export interface DomainEvent {
  triggerType: AutomationTriggerType;
  businessId: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  context: AuthContext;
  /** Depth counter used to prevent infinite automation loops */
  depth: number;
  /** Source event correlation key for idempotency */
  sourceEventKey: string;
}

export type DomainEventListener = (event: DomainEvent) => Promise<void>;

/**
 * Synchronous-dispatch in-process domain event bus so operational modules
 * (Tasks, Projects, Sales, Inventory, Procurement, Finance) can trigger
 * the Automation Engine cleanly without tight coupling.
 */
export class DomainEventBus {
  private readonly listeners = new Set<DomainEventListener>();

  public subscribe(listener: DomainEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async emit(event: DomainEvent): Promise<void> {
    for (const listener of this.listeners) {
      await listener(event);
    }
  }
}
