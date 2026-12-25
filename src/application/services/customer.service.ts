import type {
  Customer,
  CustomerInteraction,
  FollowUp,
  SalesOrder,
  Task,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createCustomerSchema, parseOrThrow } from '@/domain/schemas/validation';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { AuditService } from './audit.service';
import type { TaskService } from './task.service';

export interface CustomerDetailsBundle {
  customer: Customer;
  interactions: CustomerInteraction[];
  followUps: FollowUp[];
  linkedTasks: Task[];
  orders: SalesOrder[];
}

export class CustomerService {
  private readonly storage: StorageAdapter;
  private readonly customerRepo: TenantRepository<'customers'>;
  private readonly interactionRepo: TenantRepository<'customer_interactions'>;
  private readonly followUpRepo: TenantRepository<'follow_ups'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly orderRepo: TenantRepository<'sales_orders'>;
  private readonly taskService: TaskService;
  private readonly auditService: AuditService;

  constructor(
    storage: StorageAdapter,
    taskService: TaskService,
    auditService: AuditService,
  ) {
    this.storage = storage;
    this.customerRepo = new TenantRepository(storage, 'customers');
    this.interactionRepo = new TenantRepository(storage, 'customer_interactions');
    this.followUpRepo = new TenantRepository(storage, 'follow_ups');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.orderRepo = new TenantRepository(storage, 'sales_orders');
    this.taskService = taskService;
    this.auditService = auditService;
  }

  public async listCustomers(ctx: AuthContext, search?: string): Promise<Customer[]> {
    assertPermission(ctx, 'customer:read');
    let list = await this.customerRepo.list(ctx.businessId);
    if (search?.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q),
      );
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  public async getCustomerDetails(
    ctx: AuthContext,
    customerId: string,
  ): Promise<CustomerDetailsBundle> {
    assertPermission(ctx, 'customer:read');
    const customer = await this.customerRepo.getById(ctx.businessId, customerId);
    if (!customer) throw new NotFoundError('Pelanggan', customerId);

    const [allInteractions, allFollowUps, allTasks, allOrders] = await Promise.all([
      this.interactionRepo.list(ctx.businessId),
      this.followUpRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
      this.orderRepo.list(ctx.businessId),
    ]);

    return {
      customer,
      interactions: allInteractions
        .filter((i) => i.customer_id === customerId)
        .sort((a, b) => b.interaction_at.localeCompare(a.interaction_at)),
      followUps: allFollowUps
        .filter((f) => f.customer_id === customerId)
        .sort((a, b) => a.due_date.localeCompare(b.due_date)),
      linkedTasks: allTasks.filter(
        (t) => t.linked_entity_type === 'customer' && t.linked_entity_id === customerId,
      ),
      orders: allOrders
        .filter((o) => o.customer_id === customerId)
        .sort((a, b) => b.order_date.localeCompare(a.order_date)),
    };
  }

  public async createCustomer(ctx: AuthContext, input: unknown): Promise<Customer> {
    assertPermission(ctx, 'customer:write');
    const data = parseOrThrow(createCustomerSchema, input);
    const created = await this.customerRepo.create(ctx.businessId, ctx.userId, {
      name: data.name,
      phone: data.phone,
      email: data.email,
      address: data.address,
      segment: data.segment,
      notes: data.notes,
      is_active: true,
    });
    await this.auditService.record(ctx, {
      module: 'customers',
      entityType: 'customer',
      entityId: created.id,
      action: 'created',
      summary: `Pelanggan "${created.name}" ditambahkan.`,
    });
    return created;
  }

  public async updateCustomer(
    ctx: AuthContext,
    customerId: string,
    patch: Partial<Pick<Customer, 'name' | 'phone' | 'email' | 'address' | 'segment' | 'notes' | 'is_active'>>,
  ): Promise<Customer> {
    assertPermission(ctx, 'customer:write');
    const updated = await this.customerRepo.update(ctx.businessId, customerId, patch);
    await this.auditService.record(ctx, {
      module: 'customers',
      entityType: 'customer',
      entityId: customerId,
      action: 'updated',
      summary: `Data pelanggan "${updated.name}" diperbarui.`,
    });
    return updated;
  }

  public async deleteCustomer(ctx: AuthContext, customerId: string): Promise<void> {
    assertPermission(ctx, 'customer:write');
    const deleted = await this.customerRepo.softDelete(ctx.businessId, customerId);
    await this.auditService.record(ctx, {
      module: 'customers',
      entityType: 'customer',
      entityId: customerId,
      action: 'deleted',
      summary: `Pelanggan "${deleted.name}" dihapus.`,
    });
  }

  public async addInteraction(
    ctx: AuthContext,
    input: {
      customer_id: string;
      channel: CustomerInteraction['channel'];
      summary: string;
      interaction_at?: string;
    },
  ): Promise<CustomerInteraction> {
    assertPermission(ctx, 'customer:write');
    if (!input.summary.trim()) throw new ValidationError('Ringkasan interaksi wajib diisi.');
    const customer = await this.customerRepo.getById(ctx.businessId, input.customer_id);
    if (!customer) throw new NotFoundError('Pelanggan', input.customer_id);

    return await this.interactionRepo.create(ctx.businessId, ctx.userId, {
      customer_id: input.customer_id,
      channel: input.channel,
      summary: input.summary.trim(),
      interaction_at: input.interaction_at || nowIso(),
      handled_by_member_id: ctx.memberId,
    });
  }

  public async listAllFollowUps(ctx: AuthContext): Promise<FollowUp[]> {
    assertPermission(ctx, 'customer:read');
    const list = await this.followUpRepo.list(ctx.businessId);
    return list.sort((a, b) => a.due_date.localeCompare(b.due_date));
  }

  /**
   * Creates a customer follow-up AND automatically creates a linked task in Productivity Center.
   */
  public async createFollowUp(
    ctx: AuthContext,
    input: {
      customer_id: string;
      title: string;
      notes?: string;
      due_date: string;
      assigned_member_id?: string | null;
      createLinkedTask?: boolean;
    },
  ): Promise<{ followUp: FollowUp; linkedTask: Task | null }> {
    assertPermission(ctx, 'customer:write');
    if (!input.title.trim()) throw new ValidationError('Judul follow-up wajib diisi.');
    const customer = await this.customerRepo.getById(ctx.businessId, input.customer_id);
    if (!customer) throw new NotFoundError('Pelanggan', input.customer_id);

    let linkedTask: Task | null = null;
    if (input.createLinkedTask !== false) {
      linkedTask = await this.taskService.createTask(ctx, {
        title: `Follow-up ${customer.name}: ${input.title.trim()}`,
        description: input.notes?.trim() || `Hubungi pelanggan ${customer.name} (${customer.phone || '-'}).`,
        priority: 'normal',
        status: 'todo',
        assignee_member_id: input.assigned_member_id ?? ctx.memberId,
        due_date: input.due_date,
        start_date: nowIso(),
        linked_entity_type: 'customer',
        linked_entity_id: customer.id,
      });
    }

    const followUp = await this.followUpRepo.create(ctx.businessId, ctx.userId, {
      customer_id: customer.id,
      title: input.title.trim(),
      notes: input.notes?.trim() ?? '',
      due_date: input.due_date,
      status: 'pending',
      assigned_member_id: input.assigned_member_id ?? ctx.memberId,
      linked_task_id: linkedTask?.id ?? null,
    });

    await this.auditService.record(ctx, {
      module: 'customers',
      entityType: 'follow_up',
      entityId: followUp.id,
      action: 'created',
      summary: `Follow-up "${followUp.title}" untuk ${customer.name} dibuat.`,
    });

    return { followUp, linkedTask };
  }

  public async completeFollowUp(ctx: AuthContext, followUpId: string): Promise<FollowUp> {
    assertPermission(ctx, 'customer:write');
    const existing = await this.followUpRepo.getById(ctx.businessId, followUpId);
    if (!existing) throw new NotFoundError('Follow-up', followUpId);

    let updated!: FollowUp;
    await this.storage.transaction(['follow_ups', 'audit_logs'], async () => {
      updated = await this.followUpRepo.update(ctx.businessId, followUpId, { status: 'completed' });
      await this.auditService.record(ctx, {
        module: 'customers',
        entityType: 'follow_up',
        entityId: followUpId,
        action: 'completed',
        summary: `Follow-up "${updated.title}" selesai.`,
      });
    });

    if (existing.linked_task_id) {
      try {
        await this.taskService.changeStatus(ctx, existing.linked_task_id, 'completed');
      } catch {
        // Linked task may already have been deleted or completed
      }
    }

    return updated;
  }
}
