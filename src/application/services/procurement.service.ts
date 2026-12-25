import type {
  GoodsReceipt,
  PurchaseLineItem,
  PurchaseOrder,
  PurchaseRequest,
  Supplier,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { assertIntegerIdr } from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';
import type { InventoryService } from './inventory.service';
import type { TaskService } from './task.service';

export class ProcurementService {
  private readonly storage: StorageAdapter;
  private readonly supplierRepo: TenantRepository<'suppliers'>;
  private readonly prRepo: TenantRepository<'purchase_requests'>;
  private readonly poRepo: TenantRepository<'purchase_orders'>;
  private readonly receiptRepo: TenantRepository<'goods_receipts'>;
  private readonly inventoryService: InventoryService;
  private readonly taskService: TaskService;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;

  constructor(
    storage: StorageAdapter,
    inventoryService: InventoryService,
    taskService: TaskService,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.supplierRepo = new TenantRepository(storage, 'suppliers');
    this.prRepo = new TenantRepository(storage, 'purchase_requests');
    this.poRepo = new TenantRepository(storage, 'purchase_orders');
    this.receiptRepo = new TenantRepository(storage, 'goods_receipts');
    this.inventoryService = inventoryService;
    this.taskService = taskService;
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  // ===== SUPPLIERS =====
  public async listSuppliers(ctx: AuthContext): Promise<Supplier[]> {
    assertPermission(ctx, 'procurement:read');
    return (await this.supplierRepo.list(ctx.businessId)).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  public async createSupplier(
    ctx: AuthContext,
    input: {
      name: string;
      contact_person?: string;
      phone?: string;
      email?: string;
      address?: string;
      notes?: string;
    },
  ): Promise<Supplier> {
    assertPermission(ctx, 'procurement:write');
    if (!input.name.trim()) throw new ValidationError('Nama pemasok wajib diisi.');
    const created = await this.supplierRepo.create(ctx.businessId, ctx.userId, {
      name: input.name.trim(),
      contact_person: input.contact_person?.trim() ?? '',
      phone: input.phone?.trim() ?? '',
      email: input.email?.trim() ?? '',
      address: input.address?.trim() ?? '',
      notes: input.notes?.trim() ?? '',
      is_active: true,
    });
    await this.auditService.record(ctx, {
      module: 'procurement',
      entityType: 'supplier',
      entityId: created.id,
      action: 'created',
      summary: `Pemasok "${created.name}" ditambahkan.`,
    });
    return created;
  }

  public async deleteSupplier(ctx: AuthContext, supplierId: string): Promise<void> {
    assertPermission(ctx, 'procurement:write');
    await this.supplierRepo.softDelete(ctx.businessId, supplierId);
  }

  // ===== PURCHASE REQUESTS =====
  public async listPurchaseRequests(ctx: AuthContext): Promise<PurchaseRequest[]> {
    assertPermission(ctx, 'procurement:read');
    return (await this.prRepo.list(ctx.businessId)).sort((a, b) =>
      b.created_at.localeCompare(a.created_at),
    );
  }

  public async createPurchaseRequest(
    ctx: AuthContext,
    input: {
      title: string;
      product_id?: string | null;
      product_name: string;
      quantity: number;
      estimated_cost_idr: number;
      needed_by?: string | null;
      notes?: string;
    },
  ): Promise<PurchaseRequest> {
    assertPermission(ctx, 'procurement:write');
    if (!input.title.trim() || !input.product_name.trim()) {
      throw new ValidationError('Judul dan nama produk permintaan pembelian wajib diisi.');
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new ValidationError('Jumlah pembelian harus bilangan bulat > 0.');
    }
    assertIntegerIdr(input.estimated_cost_idr, 'Estimasi biaya');

    const count = (await this.prRepo.list(ctx.businessId)).length;
    const reqNum = `PR-${nowIso().slice(0, 10).replace(/-/g, '')}-${String(count + 1).padStart(3, '0')}`;
    const created = await this.prRepo.create(ctx.businessId, ctx.userId, {
      request_number: reqNum,
      title: input.title.trim(),
      product_id: input.product_id ?? null,
      product_name: input.product_name.trim(),
      quantity: input.quantity,
      estimated_cost_idr: input.estimated_cost_idr,
      needed_by: input.needed_by ?? null,
      status: 'requested',
      notes: input.notes?.trim() ?? '',
    });

    await this.auditService.record(ctx, {
      module: 'procurement',
      entityType: 'purchase_request',
      entityId: created.id,
      action: 'created',
      summary: `Purchase Request ${reqNum} dibuat (${input.product_name} x${input.quantity}).`,
    });

    return created;
  }

  public async approvePurchaseRequest(ctx: AuthContext, prId: string): Promise<PurchaseRequest> {
    assertPermission(ctx, 'procurement:write');
    return await this.prRepo.update(ctx.businessId, prId, { status: 'approved' });
  }

  // ===== PURCHASE ORDERS =====
  public async listPurchaseOrders(ctx: AuthContext): Promise<PurchaseOrder[]> {
    assertPermission(ctx, 'procurement:read');
    return (await this.poRepo.list(ctx.businessId)).sort((a, b) =>
      b.order_date.localeCompare(a.order_date),
    );
  }

  public async createPurchaseOrder(
    ctx: AuthContext,
    input: {
      supplier_id?: string | null;
      supplier_name: string;
      purchase_request_id?: string | null;
      order_date: string;
      expected_date?: string | null;
      items: Omit<PurchaseLineItem, 'line_total_idr'>[];
      notes?: string;
    },
  ): Promise<PurchaseOrder> {
    assertPermission(ctx, 'procurement:write');
    if (!input.supplier_name.trim()) throw new ValidationError('Nama pemasok wajib diisi.');
    if (input.items.length === 0) throw new ValidationError('PO harus memiliki minimal 1 item.');

    const lineItems: PurchaseLineItem[] = input.items.map((item) => {
      assertIntegerIdr(item.unit_cost_idr, 'Harga beli satuan');
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ValidationError('Jumlah item PO harus bilangan bulat > 0.');
      }
      return {
        ...item,
        line_total_idr: item.quantity * item.unit_cost_idr,
      };
    });
    const totalIdr = lineItems.reduce((sum, i) => sum + i.line_total_idr, 0);

    const count = (await this.poRepo.list(ctx.businessId)).length;
    const poNumber = `PO-${nowIso().slice(0, 10).replace(/-/g, '')}-${String(count + 1).padStart(3, '0')}`;

    const receivingTask = await this.taskService.createTask(ctx, {
      title: `Terima barang ${poNumber} dari ${input.supplier_name.trim()}`,
      description: `Verifikasi ${lineItems.length} item sesuai SOP Penerimaan Barang dan catat Goods Receipt.`,
      priority: 'normal',
      status: 'todo',
      assignee_member_id: ctx.memberId,
      due_date: input.expected_date ?? new Date(Date.now() + 3 * 86_400_000).toISOString(),
      linked_entity_type: 'purchase_order',
      linked_entity_id: poNumber,
    });

    let created!: PurchaseOrder;
    await this.storage.transaction(['purchase_orders', 'purchase_requests', 'audit_logs'], async () => {
      created = await this.poRepo.create(ctx.businessId, ctx.userId, {
        po_number: poNumber,
        supplier_id: input.supplier_id ?? null,
        supplier_name: input.supplier_name.trim(),
        purchase_request_id: input.purchase_request_id ?? null,
        order_date: input.order_date,
        expected_date: input.expected_date ?? null,
        status: 'ordered',
        items_json: JSON.stringify(lineItems),
        total_idr: totalIdr,
        notes: input.notes?.trim() ?? '',
        linked_task_id: receivingTask.id,
      });

      if (input.purchase_request_id) {
        try {
          await this.prRepo.update(ctx.businessId, input.purchase_request_id, {
            status: 'converted',
          });
        } catch {
          // Ignore if PR missing
        }
      }

      await this.auditService.record(ctx, {
        module: 'procurement',
        entityType: 'purchase_order',
        entityId: created.id,
        action: 'created',
        summary: `Purchase Order ${poNumber} ke ${created.supplier_name} sebesar Rp ${totalIdr.toLocaleString('id-ID')}.`,
      });
    });

    return created;
  }

  // ===== GOODS RECEIPTS =====
  public async listGoodsReceipts(ctx: AuthContext): Promise<GoodsReceipt[]> {
    assertPermission(ctx, 'procurement:read');
    return (await this.receiptRepo.list(ctx.businessId)).sort((a, b) =>
      b.received_at.localeCompare(a.received_at),
    );
  }

  /**
   * Receives goods against a Purchase Order, updates stock atomically via InventoryService
   * (with full movement reference & audit trail), closes linked receiving task, and emits
   * `purchase_received` to the Automation Engine.
   */
  public async receiveGoods(
    ctx: AuthContext,
    purchaseOrderId: string,
    notes = '',
  ): Promise<GoodsReceipt> {
    assertPermission(ctx, 'procurement:receive');
    const po = await this.poRepo.getById(ctx.businessId, purchaseOrderId);
    if (!po) throw new NotFoundError('Purchase Order', purchaseOrderId);
    if (po.status === 'received') {
      throw new ValidationError(`PO ${po.po_number} sudah pernah diterima.`);
    }
    if (po.status === 'cancelled') {
      throw new ValidationError(`PO ${po.po_number} berstatus dibatalkan.`);
    }

    const lineItems = JSON.parse(po.items_json) as PurchaseLineItem[];
    const count = (await this.receiptRepo.list(ctx.businessId)).length;
    const receiptNumber = `GR-${nowIso().slice(0, 10).replace(/-/g, '')}-${String(count + 1).padStart(3, '0')}`;

    let receipt!: GoodsReceipt;
    await this.storage.transaction(['goods_receipts', 'purchase_orders', 'audit_logs'], async () => {
      receipt = await this.receiptRepo.create(ctx.businessId, ctx.userId, {
        receipt_number: receiptNumber,
        purchase_order_id: po.id,
        supplier_id: po.supplier_id,
        received_at: nowIso(),
        received_by_name: ctx.actorName,
        items_json: po.items_json,
        notes: notes.trim() || `Penerimaan penuh untuk ${po.po_number}`,
        linked_task_id: po.linked_task_id,
      });

      await this.poRepo.update(ctx.businessId, po.id, { status: 'received' });

      await this.auditService.record(ctx, {
        module: 'procurement',
        entityType: 'goods_receipt',
        entityId: receipt.id,
        action: 'received',
        summary: `Penerimaan barang ${receiptNumber} untuk ${po.po_number} (${po.supplier_name}) dicatat.`,
      });
    });

    // Update stock for each linked product with goods_receipt reference
    for (const item of lineItems) {
      if (!item.product_id) continue;
      await this.inventoryService.adjustStock(ctx, {
        productId: item.product_id,
        movementType: 'in',
        quantityDelta: item.quantity,
        referenceType: 'goods_receipt',
        referenceId: receiptNumber,
        notes: `Barang masuk dari ${po.po_number} (${po.supplier_name})`,
      });
    }

    // Complete linked receiving task
    if (po.linked_task_id) {
      try {
        await this.taskService.changeStatus(ctx, po.linked_task_id, 'completed');
      } catch {
        // Safe ignore
      }
    }

    await this.eventBus.emit({
      triggerType: 'purchase_received',
      businessId: ctx.businessId,
      entityType: 'goods_receipt',
      entityId: receipt.id,
      payload: {
        receiptNumber,
        poNumber: po.po_number,
        supplierName: po.supplier_name,
        transaction_amount: po.total_idr,
        business_id: ctx.businessId,
      },
      context: ctx,
      depth: 0,
      sourceEventKey: `purchase_received:${receipt.id}`,
    });

    return receipt;
  }
}
