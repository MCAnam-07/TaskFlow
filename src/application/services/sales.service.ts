import type {
  SalesActivity,
  SalesOrder,
  SalesOrderItem,
  SalesOrderStatus,
} from '@/domain/entities/types';
import { NotFoundError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createSalesOrderSchema, parseOrThrow } from '@/domain/schemas/validation';
import { assertIntegerIdr } from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';
import type { FinanceService } from './finance.service';
import type { InventoryService } from './inventory.service';
import type { TaskService } from './task.service';

export interface SalesOrderBundle {
  order: SalesOrder;
  items: SalesOrderItem[];
  activities: SalesActivity[];
}

export class SalesService {
  private readonly storage: StorageAdapter;
  private readonly orderRepo: TenantRepository<'sales_orders'>;
  private readonly itemRepo: TenantRepository<'sales_order_items'>;
  private readonly activityRepo: TenantRepository<'sales_activities'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly inventoryService: InventoryService;
  private readonly financeService: FinanceService;
  private readonly taskService: TaskService;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;

  constructor(
    storage: StorageAdapter,
    inventoryService: InventoryService,
    financeService: FinanceService,
    taskService: TaskService,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.orderRepo = new TenantRepository(storage, 'sales_orders');
    this.itemRepo = new TenantRepository(storage, 'sales_order_items');
    this.activityRepo = new TenantRepository(storage, 'sales_activities');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.inventoryService = inventoryService;
    this.financeService = financeService;
    this.taskService = taskService;
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  public async listOrders(ctx: AuthContext): Promise<SalesOrderBundle[]> {
    assertPermission(ctx, 'sales:read');
    const [orders, items, activities] = await Promise.all([
      this.orderRepo.list(ctx.businessId),
      this.itemRepo.list(ctx.businessId),
      this.activityRepo.list(ctx.businessId),
    ]);

    return orders
      .map((order) => ({
        order,
        items: items.filter((i) => i.sales_order_id === order.id),
        activities: activities
          .filter((a) => a.sales_order_id === order.id)
          .sort((a, b) => b.activity_at.localeCompare(a.activity_at)),
      }))
      .sort((a, b) => b.order.order_date.localeCompare(a.order.order_date));
  }

  public async createOrder(
    ctx: AuthContext,
    input: unknown,
    options?: {
      deductStock?: boolean;
      recordPaymentCashAccountId?: string | null;
    },
  ): Promise<SalesOrderBundle> {
    assertPermission(ctx, 'sales:write');
    const data = parseOrThrow(createSalesOrderSchema, input);

    const subtotalIdr = data.items.reduce((sum, item) => {
      assertIntegerIdr(item.unit_price_idr, 'Harga satuan');
      return sum + item.quantity * item.unit_price_idr;
    }, 0);
    assertIntegerIdr(data.discount_idr, 'Diskon');
    const totalIdr = Math.max(0, subtotalIdr - data.discount_idr);

    const orderId = generateUuid();
    const existingCount = (await this.orderRepo.list(ctx.businessId)).length;
    const orderNumber = `SO-${nowIso().slice(0, 10).replace(/-/g, '')}-${String(existingCount + 1).padStart(3, '0')}`;

    let createdOrder!: SalesOrder;
    const createdItems: SalesOrderItem[] = [];
    const createdActivities: SalesActivity[] = [];

    await this.storage.transaction(
      ['sales_orders', 'sales_order_items', 'sales_activities', 'audit_logs'],
      async () => {
        createdOrder = await this.orderRepo.create(ctx.businessId, ctx.userId, {
          id: orderId,
          order_number: orderNumber,
          customer_id: data.customer_id,
          customer_name: data.customer_name,
          order_date: data.order_date,
          status: 'confirmed',
          subtotal_idr: subtotalIdr,
          discount_idr: data.discount_idr,
          total_idr: totalIdr,
          payment_status: data.payment_status,
          processing_notes: data.processing_notes,
          linked_task_id: null,
        });

        for (const item of data.items) {
          const lineTotal = item.quantity * item.unit_price_idr;
          createdItems.push(
            await this.itemRepo.create(ctx.businessId, ctx.userId, {
              sales_order_id: orderId,
              product_id: item.product_id,
              product_name: item.product_name,
              sku: item.sku,
              quantity: item.quantity,
              unit: item.unit,
              unit_price_idr: item.unit_price_idr,
              line_total_idr: lineTotal,
            }),
          );
        }

        createdActivities.push(
          await this.activityRepo.create(ctx.businessId, ctx.userId, {
            sales_order_id: orderId,
            activity_type: 'created',
            description: `Pesanan ${orderNumber} dibuat untuk ${data.customer_name} (Total Rp ${totalIdr.toLocaleString('id-ID')}).`,
            actor_name: ctx.actorName,
            activity_at: nowIso(),
          }),
        );

        await this.auditService.record(ctx, {
          module: 'sales',
          entityType: 'sales_order',
          entityId: orderId,
          action: 'created',
          summary: `Pesanan ${orderNumber} dibuat untuk ${data.customer_name} sebesar Rp ${totalIdr.toLocaleString('id-ID')}.`,
        });
      },
    );

    // Deduct stock for linked inventory products (automatically triggers low-stock restock rule if below min)
    if (options?.deductStock !== false) {
      for (const item of createdItems) {
        if (!item.product_id) continue;
        await this.inventoryService.adjustStock(ctx, {
          productId: item.product_id,
          movementType: 'out',
          quantityDelta: -item.quantity,
          referenceType: 'sales_order',
          referenceId: orderNumber,
          notes: `Penjualan ${orderNumber} (${data.customer_name})`,
        });
      }
    }

    // Record income in simple finance if already paid and cash account provided
    if (data.payment_status === 'paid' && options?.recordPaymentCashAccountId && totalIdr > 0) {
      await this.financeService.recordTransaction(ctx, {
        cash_account_id: options.recordPaymentCashAccountId,
        category_id: null,
        category_name: 'Penjualan Produk/Jasa',
        tx_type: 'income',
        amount_idr: totalIdr,
        tx_date: data.order_date,
        description: `Pembayaran pesanan ${orderNumber} (${data.customer_name})`,
        reference_type: 'sales_order',
        reference_id: orderId,
      });
    }

    // Emit Automation Engine event (creates preparation task & follow-up if rules active)
    await this.eventBus.emit({
      triggerType: 'new_order_created',
      businessId: ctx.businessId,
      entityType: 'sales_order',
      entityId: orderId,
      payload: {
        orderId,
        orderNumber,
        customerId: data.customer_id,
        customerName: data.customer_name,
        transaction_amount: totalIdr,
        status: createdOrder.status,
        business_id: ctx.businessId,
      },
      context: ctx,
      depth: 0,
      sourceEventKey: `new_order_created:${orderId}`,
    });

    // Link either the automation-created task or create a guaranteed operational order-prep task
    const linkedAutoTasks = (await this.taskRepo.list(ctx.businessId)).filter(
      (t) => t.linked_entity_id === orderId,
    );
    let linkedTaskId = linkedAutoTasks[0]?.id ?? null;

    if (!linkedTaskId) {
      const task = await this.taskService.createTask(
        ctx,
        {
          title: `Proses pesanan ${orderNumber} — ${data.customer_name}`,
          description: `Siapkan ${createdItems.length} item pesanan ${orderNumber}. Catatan: ${data.processing_notes || '-'}`,
          priority: 'high',
          status: 'todo',
          assignee_member_id: ctx.memberId,
          due_date: new Date(Date.now() + 12 * 3_600_000).toISOString(),
          linked_entity_type: 'sales_order',
          linked_entity_id: orderId,
        },
        { skipAutomationEmit: true },
      );
      linkedTaskId = task.id;
    }

    createdOrder = await this.orderRepo.update(ctx.businessId, orderId, {
      linked_task_id: linkedTaskId,
    });

    return { order: createdOrder, items: createdItems, activities: createdActivities };
  }

  public async updateOrderStatus(
    ctx: AuthContext,
    orderId: string,
    status: SalesOrderStatus,
    paymentStatus?: SalesOrder['payment_status'],
  ): Promise<SalesOrder> {
    assertPermission(ctx, 'sales:write');
    const existing = await this.orderRepo.getById(ctx.businessId, orderId);
    if (!existing) throw new NotFoundError('Pesanan Penjualan', orderId);

    let updated!: SalesOrder;
    await this.storage.transaction(['sales_orders', 'sales_activities', 'audit_logs'], async () => {
      updated = await this.orderRepo.update(ctx.businessId, orderId, {
        status,
        payment_status: paymentStatus ?? existing.payment_status,
      });

      await this.activityRepo.create(ctx.businessId, ctx.userId, {
        sales_order_id: orderId,
        activity_type: 'status_changed',
        description: `Status pesanan diubah menjadi "${status}"${paymentStatus ? ` (pembayaran: ${paymentStatus})` : ''}.`,
        actor_name: ctx.actorName,
        activity_at: nowIso(),
      });

      await this.auditService.record(ctx, {
        module: 'sales',
        entityType: 'sales_order',
        entityId: orderId,
        action: 'status_updated',
        summary: `Pesanan ${updated.order_number} diperbarui ke status ${status}.`,
      });
    });

    if (status === 'completed' && existing.linked_task_id) {
      try {
        await this.taskService.changeStatus(ctx, existing.linked_task_id, 'completed');
      } catch {
        // Ignore if task already removed
      }
    }

    return updated;
  }
}
