import type {
  Product,
  ProductCategory,
  StockAlert,
  StockMovement,
  StockMovementType,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createProductSchema, parseOrThrow } from '@/domain/schemas/validation';
import {
  assertIntegerIdr,
  evaluateStockAlertSeverity,
} from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';

export class InventoryService {
  private readonly storage: StorageAdapter;
  private readonly productRepo: TenantRepository<'products'>;
  private readonly categoryRepo: TenantRepository<'product_categories'>;
  private readonly movementRepo: TenantRepository<'stock_movements'>;
  private readonly alertRepo: TenantRepository<'stock_alerts'>;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;

  constructor(
    storage: StorageAdapter,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.productRepo = new TenantRepository(storage, 'products');
    this.categoryRepo = new TenantRepository(storage, 'product_categories');
    this.movementRepo = new TenantRepository(storage, 'stock_movements');
    this.alertRepo = new TenantRepository(storage, 'stock_alerts');
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  public async listCategories(ctx: AuthContext): Promise<ProductCategory[]> {
    assertPermission(ctx, 'inventory:read');
    return (await this.categoryRepo.list(ctx.businessId)).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  public async createCategory(
    ctx: AuthContext,
    name: string,
    description = '',
  ): Promise<ProductCategory> {
    assertPermission(ctx, 'inventory:write');
    if (!name.trim()) throw new ValidationError('Nama kategori produk wajib diisi.');
    return await this.categoryRepo.create(ctx.businessId, ctx.userId, {
      name: name.trim(),
      description: description.trim(),
    });
  }

  public async listProducts(ctx: AuthContext, search?: string): Promise<Product[]> {
    assertPermission(ctx, 'inventory:read');
    let list = await this.productRepo.list(ctx.businessId);
    if (search?.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
      );
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  public async listMovements(ctx: AuthContext, productId?: string): Promise<StockMovement[]> {
    assertPermission(ctx, 'inventory:read');
    let list = await this.movementRepo.list(ctx.businessId);
    if (productId) {
      list = list.filter((m) => m.product_id === productId);
    }
    return list.sort((a, b) => b.movement_at.localeCompare(a.movement_at));
  }

  public async listAlerts(ctx: AuthContext, openOnly = true): Promise<StockAlert[]> {
    assertPermission(ctx, 'inventory:read');
    let list = await this.alertRepo.list(ctx.businessId);
    if (openOnly) {
      list = list.filter((a) => a.status === 'open');
    }
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public async createProduct(ctx: AuthContext, input: unknown): Promise<Product> {
    assertPermission(ctx, 'inventory:write');
    const data = parseOrThrow(createProductSchema, input);
    assertIntegerIdr(data.cost_price_idr, 'Harga beli');
    assertIntegerIdr(data.sell_price_idr, 'Harga jual');

    const existing = await this.productRepo.list(ctx.businessId);
    const skuNorm = data.sku.trim().toUpperCase();
    if (existing.some((p) => p.sku.toUpperCase() === skuNorm)) {
      throw new ValidationError(`SKU "${skuNorm}" sudah terdaftar di usaha ini.`);
    }

    const productId = generateUuid();
    let created!: Product;

    await this.storage.transaction(
      ['products', 'stock_movements', 'stock_alerts', 'audit_logs'],
      async () => {
        created = await this.productRepo.create(ctx.businessId, ctx.userId, {
          id: productId,
          category_id: data.category_id,
          sku: skuNorm,
          name: data.name,
          unit: data.unit,
          stock_qty: data.stock_qty,
          min_stock_qty: data.min_stock_qty,
          cost_price_idr: data.cost_price_idr,
          sell_price_idr: data.sell_price_idr,
          is_active: true,
        });

        if (data.stock_qty > 0) {
          await this.movementRepo.create(ctx.businessId, ctx.userId, {
            product_id: productId,
            movement_type: 'in',
            quantity_delta: data.stock_qty,
            stock_before: 0,
            stock_after: data.stock_qty,
            reference_type: 'manual_adjustment',
            reference_id: productId,
            notes: 'Stok awal produk',
            movement_at: nowIso(),
          });
        }

        await this.syncAlertInsideTx(ctx, created);

        await this.auditService.record(ctx, {
          module: 'inventory',
          entityType: 'product',
          entityId: productId,
          action: 'created',
          summary: `Produk "${created.name}" (${created.sku}) ditambahkan dengan stok ${created.stock_qty} ${created.unit}.`,
        });
      },
    );

    if (created.stock_qty <= created.min_stock_qty) {
      await this.emitLowStockEvent(ctx, created, `init:${created.id}`);
    }

    return created;
  }

  public async updateProduct(
    ctx: AuthContext,
    productId: string,
    patch: Partial<
      Pick<Product, 'category_id' | 'name' | 'unit' | 'min_stock_qty' | 'cost_price_idr' | 'sell_price_idr' | 'is_active'>
    >,
  ): Promise<Product> {
    assertPermission(ctx, 'inventory:write');
    if (patch.cost_price_idr !== undefined) assertIntegerIdr(patch.cost_price_idr, 'Harga beli');
    if (patch.sell_price_idr !== undefined) assertIntegerIdr(patch.sell_price_idr, 'Harga jual');

    let updated!: Product;
    await this.storage.transaction(['products', 'stock_alerts', 'audit_logs'], async () => {
      updated = await this.productRepo.update(ctx.businessId, productId, patch);
      await this.syncAlertInsideTx(ctx, updated);
      await this.auditService.record(ctx, {
        module: 'inventory',
        entityType: 'product',
        entityId: productId,
        action: 'updated',
        summary: `Detail produk "${updated.name}" diperbarui.`,
      });
    });

    if (updated.stock_qty <= updated.min_stock_qty) {
      await this.emitLowStockEvent(ctx, updated, `update:${updated.id}:${updated.version}`);
    }
    return updated;
  }

  /**
   * Transactional stock mutation with mandatory reference_type, reference_id, movement log,
   * audit trail, stock alert sync, and Automation Engine trigger when stock falls <= min_stock_qty.
   */
  public async adjustStock(
    ctx: AuthContext,
    params: {
      productId: string;
      movementType: StockMovementType;
      quantityDelta: number;
      referenceType: StockMovement['reference_type'];
      referenceId: string;
      notes: string;
    },
  ): Promise<{ product: Product; movement: StockMovement }> {
    assertPermission(ctx, params.movementType === 'opname' ? 'inventory:opname' : 'inventory:write');
    if (!Number.isInteger(params.quantityDelta)) {
      throw new ValidationError('Perubahan jumlah stok harus berupa bilangan bulat.');
    }
    if (!params.referenceId.trim()) {
      throw new ValidationError('Referensi transaksi wajib diisi untuk setiap perubahan stok.');
    }

    let updatedProduct!: Product;
    let movement!: StockMovement;

    await this.storage.transaction(
      ['products', 'stock_movements', 'stock_alerts', 'audit_logs'],
      async () => {
        const current = await this.productRepo.getById(ctx.businessId, params.productId);
        if (!current) throw new NotFoundError('Produk', params.productId);

        const nextQty = current.stock_qty + params.quantityDelta;
        if (nextQty < 0) {
          throw new ValidationError(
            `Stok "${current.name}" tidak mencukupi (tersedia ${current.stock_qty}, diminta ${Math.abs(params.quantityDelta)}).`,
          );
        }

        updatedProduct = await this.productRepo.update(ctx.businessId, current.id, {
          stock_qty: nextQty,
        });

        movement = await this.movementRepo.create(ctx.businessId, ctx.userId, {
          product_id: current.id,
          movement_type: params.movementType,
          quantity_delta: params.quantityDelta,
          stock_before: current.stock_qty,
          stock_after: nextQty,
          reference_type: params.referenceType,
          reference_id: params.referenceId,
          notes: params.notes,
          movement_at: nowIso(),
        });

        await this.syncAlertInsideTx(ctx, updatedProduct);

        await this.auditService.record(ctx, {
          module: 'inventory',
          entityType: 'stock_movement',
          entityId: movement.id,
          action: params.movementType,
          summary: `Stok "${current.name}" (${current.sku}): ${current.stock_qty} -> ${nextQty} (${params.quantityDelta >= 0 ? '+' : ''}${params.quantityDelta}) [${params.referenceType}:${params.referenceId}].`,
        });
      },
    );

    if (updatedProduct.stock_qty <= updatedProduct.min_stock_qty) {
      await this.emitLowStockEvent(ctx, updatedProduct, `mov:${movement.id}`);
    }

    return { product: updatedProduct, movement };
  }

  public async performStockOpname(
    ctx: AuthContext,
    productId: string,
    physicalCount: number,
    notes: string,
  ): Promise<{ product: Product; movement: StockMovement }> {
    assertPermission(ctx, 'inventory:opname');
    if (!Number.isInteger(physicalCount) || physicalCount < 0) {
      throw new ValidationError('Hasil hitung stok fisik harus bilangan bulat >= 0.');
    }
    const product = await this.productRepo.getById(ctx.businessId, productId);
    if (!product) throw new NotFoundError('Produk', productId);

    const delta = physicalCount - product.stock_qty;
    return await this.adjustStock(ctx, {
      productId,
      movementType: 'opname',
      quantityDelta: delta,
      referenceType: 'stock_opname',
      referenceId: `OPN-${nowIso().slice(0, 10)}`,
      notes: notes.trim() || `Stock opname fisik: ${physicalCount} ${product.unit}`,
    });
  }

  private async syncAlertInsideTx(ctx: AuthContext, product: Product): Promise<void> {
    const severity = evaluateStockAlertSeverity(product.stock_qty, product.min_stock_qty);
    const existingAlerts = (await this.alertRepo.list(ctx.businessId)).filter(
      (a) => a.product_id === product.id && a.status === 'open',
    );

    if (severity === 'ok') {
      for (const alert of existingAlerts) {
        await this.alertRepo.update(ctx.businessId, alert.id, {
          status: 'resolved',
          current_qty: product.stock_qty,
          resolved_at: nowIso(),
        });
      }
      return;
    }

    if (existingAlerts.length > 0) {
      await this.alertRepo.update(ctx.businessId, existingAlerts[0].id, {
        current_qty: product.stock_qty,
        min_stock_qty: product.min_stock_qty,
        severity,
      });
    } else {
      await this.alertRepo.create(ctx.businessId, ctx.userId, {
        product_id: product.id,
        product_name: product.name,
        current_qty: product.stock_qty,
        min_stock_qty: product.min_stock_qty,
        severity,
        status: 'open',
        linked_task_id: null,
        resolved_at: null,
      });
    }
  }

  private async emitLowStockEvent(
    ctx: AuthContext,
    product: Product,
    eventSuffix: string,
  ): Promise<void> {
    await this.eventBus.emit({
      triggerType: 'stock_below_minimum',
      businessId: ctx.businessId,
      entityType: 'product',
      entityId: product.id,
      payload: {
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        unit: product.unit,
        currentQty: product.stock_qty,
        minStockQty: product.min_stock_qty,
        stock_value: product.stock_qty,
        business_id: ctx.businessId,
      },
      context: ctx,
      depth: 0,
      sourceEventKey: `stock_below_minimum:${product.id}:${eventSuffix}`,
    });
  }
}
