import type {
  Budget,
  CashAccount,
  ExpenseCategory,
  FinancialTransaction,
} from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { createFinanceTxSchema, parseOrThrow } from '@/domain/schemas/validation';
import { assertIntegerIdr } from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { DomainEventBus } from '../events/domain-event-bus';
import type { AuditService } from './audit.service';

export interface SimpleCashflowSummary {
  periodMonth: string;
  totalBalanceIdr: number;
  totalIncomeIdr: number;
  totalExpenseIdr: number;
  netCashflowIdr: number;
  byCategory: { categoryName: string; txType: 'income' | 'expense'; totalIdr: number }[];
  budgetUsage: {
    budget: Budget;
    spentIdr: number;
    remainingIdr: number;
    usagePercent: number;
  }[];
}

/**
 * Simple Finance Overview (Ringkasan Keuangan Sederhana):
 * Tracks cash accounts, income, expenses, budgets, and simple cashflow in integer Rupiah.
 * Explicitly NOT a full double-entry general ledger accounting system.
 */
export class FinanceService {
  private readonly storage: StorageAdapter;
  private readonly cashRepo: TenantRepository<'cash_accounts'>;
  private readonly categoryRepo: TenantRepository<'expense_categories'>;
  private readonly txRepo: TenantRepository<'financial_transactions'>;
  private readonly budgetRepo: TenantRepository<'budgets'>;
  private readonly auditService: AuditService;
  private readonly eventBus: DomainEventBus;

  constructor(
    storage: StorageAdapter,
    auditService: AuditService,
    eventBus: DomainEventBus,
  ) {
    this.storage = storage;
    this.cashRepo = new TenantRepository(storage, 'cash_accounts');
    this.categoryRepo = new TenantRepository(storage, 'expense_categories');
    this.txRepo = new TenantRepository(storage, 'financial_transactions');
    this.budgetRepo = new TenantRepository(storage, 'budgets');
    this.auditService = auditService;
    this.eventBus = eventBus;
  }

  public async listCashAccounts(ctx: AuthContext): Promise<CashAccount[]> {
    assertPermission(ctx, 'finance:read');
    return await this.cashRepo.list(ctx.businessId);
  }

  public async createCashAccount(
    ctx: AuthContext,
    input: { name: string; account_type: CashAccount['account_type']; opening_balance_idr: number },
  ): Promise<CashAccount> {
    assertPermission(ctx, 'finance:write');
    if (!input.name.trim()) throw new ValidationError('Nama akun kas wajib diisi.');
    assertIntegerIdr(input.opening_balance_idr, 'Saldo awal');

    const created = await this.cashRepo.create(ctx.businessId, ctx.userId, {
      name: input.name.trim(),
      account_type: input.account_type,
      opening_balance_idr: input.opening_balance_idr,
      current_balance_idr: input.opening_balance_idr,
      is_active: true,
    });
    await this.auditService.record(ctx, {
      module: 'finance',
      entityType: 'cash_account',
      entityId: created.id,
      action: 'created',
      summary: `Akun kas "${created.name}" dibuat dengan saldo awal Rp ${created.opening_balance_idr.toLocaleString('id-ID')}.`,
    });
    return created;
  }

  public async listCategories(ctx: AuthContext): Promise<ExpenseCategory[]> {
    assertPermission(ctx, 'finance:read');
    return await this.categoryRepo.list(ctx.businessId);
  }

  public async createCategory(
    ctx: AuthContext,
    input: { name: string; tx_type: 'income' | 'expense'; description?: string },
  ): Promise<ExpenseCategory> {
    assertPermission(ctx, 'finance:write');
    if (!input.name.trim()) throw new ValidationError('Nama kategori keuangan wajib diisi.');
    return await this.categoryRepo.create(ctx.businessId, ctx.userId, {
      name: input.name.trim(),
      tx_type: input.tx_type,
      description: input.description?.trim() ?? '',
    });
  }

  public async listTransactions(
    ctx: AuthContext,
    filter?: { txType?: 'all' | 'income' | 'expense' | 'transfer'; periodMonth?: string },
  ): Promise<FinancialTransaction[]> {
    assertPermission(ctx, 'finance:read');
    let list = await this.txRepo.list(ctx.businessId);
    if (filter?.txType && filter.txType !== 'all') {
      list = list.filter((t) => t.tx_type === filter.txType);
    }
    if (filter?.periodMonth) {
      list = list.filter((t) => t.tx_date.startsWith(filter.periodMonth!));
    }
    return list.sort((a, b) => b.tx_date.localeCompare(a.tx_date));
  }

  public async recordTransaction(
    ctx: AuthContext,
    input: unknown,
  ): Promise<FinancialTransaction> {
    assertPermission(ctx, 'finance:write');
    const data = parseOrThrow(createFinanceTxSchema, input);
    assertIntegerIdr(data.amount_idr, 'Nominal transaksi');

    let created!: FinancialTransaction;

    await this.storage.transaction(
      ['cash_accounts', 'financial_transactions', 'audit_logs'],
      async () => {
        const account = await this.cashRepo.getById(ctx.businessId, data.cash_account_id);
        if (!account) throw new NotFoundError('Akun Kas', data.cash_account_id);

        const delta = data.tx_type === 'income' ? data.amount_idr : -data.amount_idr;
        await this.cashRepo.update(ctx.businessId, account.id, {
          current_balance_idr: account.current_balance_idr + delta,
        });

        created = await this.txRepo.create(ctx.businessId, ctx.userId, {
          cash_account_id: data.cash_account_id,
          category_id: data.category_id,
          category_name: data.category_name,
          tx_type: data.tx_type,
          amount_idr: data.amount_idr,
          tx_date: data.tx_date,
          description: data.description,
          reference_type: data.reference_type,
          reference_id: data.reference_id,
        });

        await this.auditService.record(ctx, {
          module: 'finance',
          entityType: 'financial_transaction',
          entityId: created.id,
          action: data.tx_type,
          summary: `${data.tx_type === 'income' ? 'Pemasukan' : 'Pengeluaran'} Rp ${data.amount_idr.toLocaleString('id-ID')} (${data.category_name}) pada ${account.name}.`,
        });
      },
    );

    if (created.tx_type === 'expense') {
      await this.eventBus.emit({
        triggerType: 'expense_recorded',
        businessId: ctx.businessId,
        entityType: 'financial_transaction',
        entityId: created.id,
        payload: {
          transactionId: created.id,
          category: created.category_name,
          transaction_amount: created.amount_idr,
          date: created.tx_date.slice(0, 10),
          business_id: ctx.businessId,
        },
        context: ctx,
        depth: 0,
        sourceEventKey: `expense_recorded:${created.id}`,
      });
    }

    return created;
  }

  public async deleteTransaction(ctx: AuthContext, txId: string): Promise<void> {
    assertPermission(ctx, 'finance:write');
    await this.storage.transaction(
      ['cash_accounts', 'financial_transactions', 'audit_logs'],
      async () => {
        const tx = await this.txRepo.getById(ctx.businessId, txId);
        if (!tx) throw new NotFoundError('Transaksi Keuangan', txId);

        const account = await this.cashRepo.getById(ctx.businessId, tx.cash_account_id);
        if (account) {
          const reverseDelta = tx.tx_type === 'income' ? -tx.amount_idr : tx.amount_idr;
          await this.cashRepo.update(ctx.businessId, account.id, {
            current_balance_idr: account.current_balance_idr + reverseDelta,
          });
        }

        await this.txRepo.softDelete(ctx.businessId, txId);
        await this.auditService.record(ctx, {
          module: 'finance',
          entityType: 'financial_transaction',
          entityId: txId,
          action: 'deleted',
          summary: `Transaksi keuangan Rp ${tx.amount_idr.toLocaleString('id-ID')} (${tx.category_name}) dibatalkan.`,
        });
      },
    );
  }

  // ===== BUDGETS =====
  public async listBudgets(ctx: AuthContext): Promise<Budget[]> {
    assertPermission(ctx, 'finance:read');
    return (await this.budgetRepo.list(ctx.businessId)).sort((a, b) =>
      b.period_month.localeCompare(a.period_month),
    );
  }

  public async createBudget(
    ctx: AuthContext,
    input: {
      name: string;
      category_id?: string | null;
      period_month: string;
      limit_idr: number;
      notes?: string;
    },
  ): Promise<Budget> {
    assertPermission(ctx, 'finance:write');
    if (!input.name.trim()) throw new ValidationError('Nama anggaran wajib diisi.');
    if (!/^\d{4}-\d{2}$/.test(input.period_month)) {
      throw new ValidationError('Periode anggaran harus berformat YYYY-MM.');
    }
    assertIntegerIdr(input.limit_idr, 'Batas anggaran');

    return await this.budgetRepo.create(ctx.businessId, ctx.userId, {
      name: input.name.trim(),
      category_id: input.category_id ?? null,
      period_month: input.period_month,
      limit_idr: input.limit_idr,
      notes: input.notes?.trim() ?? '',
    });
  }

  public async deleteBudget(ctx: AuthContext, budgetId: string): Promise<void> {
    assertPermission(ctx, 'finance:write');
    await this.budgetRepo.softDelete(ctx.businessId, budgetId);
  }

  public async getCashflowSummary(
    ctx: AuthContext,
    periodMonth: string = nowIso().slice(0, 7),
  ): Promise<SimpleCashflowSummary> {
    assertPermission(ctx, 'finance:read');
    const [accounts, txs, budgets] = await Promise.all([
      this.cashRepo.list(ctx.businessId),
      this.txRepo.list(ctx.businessId),
      this.budgetRepo.list(ctx.businessId),
    ]);

    const periodTxs = txs.filter((t) => t.tx_date.startsWith(periodMonth));
    const totalBalanceIdr = accounts.reduce((sum, a) => sum + a.current_balance_idr, 0);
    const totalIncomeIdr = periodTxs
      .filter((t) => t.tx_type === 'income')
      .reduce((sum, t) => sum + t.amount_idr, 0);
    const totalExpenseIdr = periodTxs
      .filter((t) => t.tx_type === 'expense')
      .reduce((sum, t) => sum + t.amount_idr, 0);

    const catMap = new Map<string, { categoryName: string; txType: 'income' | 'expense'; totalIdr: number }>();
    for (const tx of periodTxs) {
      if (tx.tx_type === 'transfer') continue;
      const key = `${tx.tx_type}:${tx.category_name}`;
      const existing = catMap.get(key);
      if (existing) {
        existing.totalIdr += tx.amount_idr;
      } else {
        catMap.set(key, {
          categoryName: tx.category_name,
          txType: tx.tx_type,
          totalIdr: tx.amount_idr,
        });
      }
    }

    const monthBudgets = budgets.filter((b) => b.period_month === periodMonth);
    const budgetUsage = monthBudgets.map((budget) => {
      const spentIdr = periodTxs
        .filter(
          (t) =>
            t.tx_type === 'expense' &&
            (budget.category_id ? t.category_id === budget.category_id : true),
        )
        .reduce((sum, t) => sum + t.amount_idr, 0);
      const remainingIdr = budget.limit_idr - spentIdr;
      const usagePercent =
        budget.limit_idr <= 0 ? 0 : Math.round((spentIdr / budget.limit_idr) * 100);
      return { budget, spentIdr, remainingIdr, usagePercent };
    });

    return {
      periodMonth,
      totalBalanceIdr,
      totalIncomeIdr,
      totalExpenseIdr,
      netCashflowIdr: totalIncomeIdr - totalExpenseIdr,
      byCategory: Array.from(catMap.values()).sort((a, b) => b.totalIdr - a.totalIdr),
      budgetUsage,
    };
  }
}
