import { describe, expect, it } from 'vitest';
import { DomainEventBus } from '@/application/events/domain-event-bus';
import { AuditService } from '@/application/services/audit.service';
import { AuthService } from '@/application/services/auth.service';
import { AutomationService } from '@/application/services/automation.service';
import { CalendarService } from '@/application/services/calendar.service';
import { CustomerService } from '@/application/services/customer.service';
import { FinanceService } from '@/application/services/finance.service';
import { InventoryService } from '@/application/services/inventory.service';
import { ProcurementService } from '@/application/services/procurement.service';
import { ProjectService } from '@/application/services/project.service';
import { SalesService } from '@/application/services/sales.service';
import { SeedService } from '@/application/services/seed.service';
import { TaskService } from '@/application/services/task.service';
import { DefaultPlatformAdapter } from '@/infrastructure/platform/platform.adapter';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { generateUuid, nowIso } from '@/presentation/lib/utils';

async function setupBusinessIntegration() {
  const storage = new DexieStorageAdapter(`tf_biz_${generateUuid()}`);
  await storage.init();
  const eventBus = new DomainEventBus();
  const platform = new DefaultPlatformAdapter();
  const seedService = new SeedService(storage);
  const auditService = new AuditService(storage);
  const authService = new AuthService(storage, seedService, auditService);
  const projectService = new ProjectService(storage, auditService, eventBus);
  const taskService = new TaskService(storage, projectService, auditService, eventBus);
  const calendarService = new CalendarService(storage, auditService, platform);
  const automationService = new AutomationService(
    storage,
    taskService,
    calendarService,
    auditService,
    platform,
    eventBus,
  );
  const customerService = new CustomerService(storage, taskService, auditService);
  const inventoryService = new InventoryService(storage, auditService, eventBus);
  const financeService = new FinanceService(storage, auditService, eventBus);
  const salesService = new SalesService(
    storage,
    inventoryService,
    financeService,
    taskService,
    auditService,
    eventBus,
  );
  const procurementService = new ProcurementService(
    storage,
    inventoryService,
    taskService,
    auditService,
    eventBus,
  );

  const reg = await authService.registerOwnerAndBusiness({
    fullName: 'Hendra Putra',
    username: 'hendra.owner',
    email: 'hendra@umkm.id',
    phone: '081234',
    password: 'Password123',
    businessName: 'Kedai Kopi Hendra',
    businessCategory: 'kuliner',
    timezone: 'Asia/Makassar',
  });
  const ctx = authService.toAuthContext(reg.session);
  return {
    storage,
    ctx,
    taskService,
    automationService,
    customerService,
    inventoryService,
    salesService,
    procurementService,
    financeService,
  };
}

describe('Phase 4 Integrated Business: Customer, Sales, Inventory, Procurement & Finance', () => {
  it('connects sales orders -> stock deduction -> low-stock restock task -> procurement receipt -> stock recovery -> finance summary', async () => {
    const env = await setupBusinessIntegration();

    // 1. Create customer & follow-up -> automatically creates linked task
    const customer = await env.customerService.createCustomer(env.ctx, {
      name: 'Ibu Ani Catering',
      phone: '0812998877',
      segment: 'vip',
    });
    const fu = await env.customerService.createFollowUp(env.ctx, {
      customer_id: customer.id,
      title: 'Tawarkan paket kopi literan',
      due_date: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(fu.linkedTask).not.toBeNull();
    expect(fu.followUp.linked_task_id).toBe(fu.linkedTask!.id);

    // 2. Create product with stock 10, min_stock 5
    const product = await env.inventoryService.createProduct(env.ctx, {
      sku: 'KOPI-ARABIKA-1KG',
      name: 'Biji Kopi Arabika Toraja 1kg',
      unit: 'pack',
      stock_qty: 10,
      min_stock_qty: 5,
      cost_price_idr: 120_000,
      sell_price_idr: 185_000,
    });

    // 3. Create paid Sales Order for 7 packs => stock drops to 3 (<= min 5)!
    const accounts = await env.financeService.listCashAccounts(env.ctx);
    const orderBundle = await env.salesService.createOrder(
      env.ctx,
      {
        customer_id: customer.id,
        customer_name: customer.name,
        order_date: nowIso().slice(0, 10),
        discount_idr: 45_000,
        payment_status: 'paid',
        items: [
          {
            product_id: product.id,
            product_name: product.name,
            sku: product.sku,
            quantity: 7,
            unit: product.unit,
            unit_price_idr: product.sell_price_idr,
          },
        ],
      },
      { recordPaymentCashAccountId: accounts[0].id },
    );

    expect(orderBundle.order.total_idr).toBe(7 * 185_000 - 45_000);
    expect(orderBundle.order.linked_task_id).toBeTruthy();

    // Verify stock deducted to 3 AND stock alert opened AND Automation Engine created Restock Task!
    const updatedProducts = await env.inventoryService.listProducts(env.ctx);
    expect(updatedProducts[0].stock_qty).toBe(3);

    const openAlerts = await env.inventoryService.listAlerts(env.ctx, true);
    expect(openAlerts.length).toBe(1);

    const allTasks = await env.taskService.listTasks(env.ctx);
    expect(allTasks.some((t) => t.title.includes('Restock:'))).toBe(true);
    expect(allTasks.some((t) => t.title.includes(orderBundle.order.order_number))).toBe(true);

    // 4. Procurement: Create Supplier, PO, and Receive Goods => stock increases back to 13 & alert resolves!
    const supplier = await env.procurementService.createSupplier(env.ctx, {
      name: 'Roastery Toraja Sejahtera',
      phone: '0852112233',
    });

    const po = await env.procurementService.createPurchaseOrder(env.ctx, {
      supplier_id: supplier.id,
      supplier_name: supplier.name,
      order_date: nowIso().slice(0, 10),
      items: [
        {
          product_id: product.id,
          product_name: product.name,
          sku: product.sku,
          quantity: 10,
          unit: product.unit,
          unit_cost_idr: 120_000,
        },
      ],
    });
    expect(po.linked_task_id).toBeTruthy();

    await env.procurementService.receiveGoods(env.ctx, po.id, 'Diterima kondisi baik');
    const afterReceiptProducts = await env.inventoryService.listProducts(env.ctx);
    expect(afterReceiptProducts[0].stock_qty).toBe(13);

    const remainingAlerts = await env.inventoryService.listAlerts(env.ctx, true);
    expect(remainingAlerts.length).toBe(0);

    // Stock movements have full reference audit trail (initial + sales out + goods receipt in)
    const movements = await env.inventoryService.listMovements(env.ctx, product.id);
    expect(movements.length).toBe(3);

    // 5. Finance overview reflects integer Rupiah income & expense accurately
    await env.financeService.recordTransaction(env.ctx, {
      cash_account_id: accounts[0].id,
      category_name: 'Operasional & Utilitas',
      tx_type: 'expense',
      amount_idr: 250_000,
      tx_date: nowIso().slice(0, 10),
      description: 'Token listrik toko',
    });

    const cashflow = await env.financeService.getCashflowSummary(env.ctx);
    expect(cashflow.totalIncomeIdr).toBe(1_250_000);
    expect(cashflow.totalExpenseIdr).toBe(250_000);
    expect(cashflow.netCashflowIdr).toBe(1_000_000);
    expect(cashflow.totalBalanceIdr).toBe(1_000_000);

    await env.storage.close();
  });
});
