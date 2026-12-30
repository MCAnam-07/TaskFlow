import { ArrowDownLeft, ArrowUpRight, Info, Plus, Trash2, TrendingUp, Wallet } from 'lucide-react';
import * as React from 'react';
import type { SimpleCashflowSummary } from '@/application/services/finance.service';
import type { CashAccount, ExpenseCategory, FinancialTransaction } from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import {
  ConfirmDialog,
  ErrorBanner,
  LoadingState,
  PageHeader,
  StatCard,
} from '@/presentation/components/ui/feedback';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Modal,
  Select,
} from '@/presentation/components/ui/primitives';
import { formatDate, formatRupiah, todayIsoDate } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const FinancePage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [periodMonth, setPeriodMonth] = React.useState(() => todayIsoDate().slice(0, 7));
  const [accounts, setAccounts] = React.useState<CashAccount[]>([]);
  const [categories, setCategories] = React.useState<ExpenseCategory[]>([]);
  const [transactions, setTransactions] = React.useState<FinancialTransaction[]>([]);
  const [summary, setSummary] = React.useState<SimpleCashflowSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Modals
  const [txModal, setTxModal] = React.useState(false);
  const [txType, setTxType] = React.useState<'income' | 'expense'>('income');
  const [txAccountId, setTxAccountId] = React.useState('');
  const [txCatId, setTxCatId] = React.useState('');
  const [txAmount, setTxAmount] = React.useState(50_000);
  const [txDate, setTxDate] = React.useState(todayIsoDate);
  const [txDesc, setTxDesc] = React.useState('');

  const [accModal, setAccModal] = React.useState(false);
  const [accName, setAccName] = React.useState('');
  const [accType, setAccType] = React.useState<CashAccount['account_type']>('cash');
  const [accOpening, setAccOpening] = React.useState(0);

  const [budgetModal, setBudgetModal] = React.useState(false);
  const [budgetName, setBudgetName] = React.useState('');
  const [budgetLimit, setBudgetLimit] = React.useState(2_000_000);

  const [deleteTx, setDeleteTx] = React.useState<FinancialTransaction | null>(null);
  const canWrite = session ? hasPermission(session.role, 'finance:write') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [accs, cats, txs, sum] = await Promise.all([
        container.finance.listCashAccounts(ctx),
        container.finance.listCategories(ctx),
        container.finance.listTransactions(ctx, { periodMonth }),
        container.finance.getCashflowSummary(ctx, periodMonth),
      ]);
      setAccounts(accs);
      setCategories(cats);
      setTransactions(txs);
      setSummary(sum);
      if (accs.length > 0 && !txAccountId) setTxAccountId(accs[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan keuangan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, periodMonth, txAccountId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const cat = categories.find((c) => c.id === txCatId);
    try {
      await container.finance.recordTransaction(ctx, {
        cash_account_id: txAccountId,
        category_id: cat?.id ?? null,
        category_name: cat?.name || (txType === 'income' ? 'Pemasukan Usaha' : 'Pengeluaran Operasional'),
        tx_type: txType,
        amount_idr: Math.round(txAmount),
        tx_date: txDate,
        description: txDesc,
      });
      setTxModal(false);
      setTxDesc('');
      bumpRevision();
      notify({ type: 'success', title: 'Transaksi kas berhasil dicatat' });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal mencatat transaksi', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    await container.finance.createCashAccount(ctx, {
      name: accName,
      account_type: accType,
      opening_balance_idr: Math.round(accOpening),
    });
    setAccModal(false);
    setAccName('');
    setAccOpening(0);
    bumpRevision();
    notify({ type: 'success', title: 'Akun kas ditambahkan' });
  };

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    await container.finance.createBudget(ctx, {
      name: budgetName,
      period_month: periodMonth,
      limit_idr: Math.round(budgetLimit),
    });
    setBudgetModal(false);
    setBudgetName('');
    bumpRevision();
    notify({ type: 'success', title: 'Anggaran bulanan dibuat' });
  };

  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ringkasan Keuangan Sederhana"
        subtitle="Pencatatan kas masuk, kas keluar, akun kas, dan anggaran bulanan UMKM dalam Rupiah (integer)."
        actions={
          <>
            <Input
              type="month"
              aria-label="Pilih bulan laporan keuangan"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
              className="w-[188px] h-8 sm:h-8 text-xs tabular-nums"
            />
            {canWrite && (
              <>
                <Button size="sm" variant="outline" onClick={() => setAccModal(true)}>
                  + Akun Kas
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setBudgetModal(true)}>
                  + Anggaran
                </Button>
                <Button size="sm" variant="accent" onClick={() => setTxModal(true)}>
                  <Plus className="h-4 w-4" /> Catat Transaksi
                </Button>
              </>
            )}
          </>
        }
      />

      {/* Explicit Separation Notice (Section 10) */}
      <div className="rounded-xl border border-[#20A88A]/30 bg-[#DFF5EF]/60 dark:bg-[#123d35]/40 p-3.5 flex items-start gap-2.5 text-xs leading-relaxed">
        <Info className="h-4 w-4 text-[#137C66] dark:text-[#20A88A] shrink-0 mt-0.5" />
        <p className="text-foreground/90">
          <strong>Catatan Ruang Lingkup:</strong> Modul ini adalah pencatatan arus kas dan anggaran
          operasional sederhana (bukan sistem akuntansi pembukuan double-entry/neraca lengkap). Seluruh
          nominal disimpan dalam angka bulat Rupiah (integer) dengan audit trail.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading || !summary ? (
        <LoadingState message="Menghitung arus kas sederhana..." />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard label="Total Saldo Kas" value={formatRupiah(summary.totalBalanceIdr)} icon={<Wallet className="h-4 w-4" />} tone="navy" />
            <StatCard label="Pemasukan Bulan Ini" value={formatRupiah(summary.totalIncomeIdr)} icon={<ArrowDownLeft className="h-4 w-4" />} tone="teal" />
            <StatCard label="Pengeluaran Bulan Ini" value={formatRupiah(summary.totalExpenseIdr)} icon={<ArrowUpRight className="h-4 w-4" />} tone="amber" />
            <StatCard
              label="Arus Kas Bersih"
              value={formatRupiah(summary.netCashflowIdr)}
              icon={<TrendingUp className="h-4 w-4" />}
              tone={summary.netCashflowIdr >= 0 ? 'teal' : 'danger'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Cash Accounts */}
            <Card>
              <CardHeader><CardTitle>Akun Kas &amp; Bank</CardTitle></CardHeader>
              <CardContent>
                <div className="divide-y divide-border">
                  {accounts.map((acc) => (
                    <div key={acc.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-foreground truncate">{acc.name}</p>
                        <p className="text-muted-foreground uppercase text-[10px] tracking-wider mt-0.5">{acc.account_type}</p>
                      </div>
                      <span className="font-bold tabular-nums text-[#16324F] dark:text-[#6ee7cb] shrink-0">
                        {formatRupiah(acc.current_balance_idr)}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Budgets */}
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle className="tabular-nums">Pemantauan Anggaran ({periodMonth})</CardTitle></CardHeader>
              <CardContent className="space-y-3.5">
                {summary.budgetUsage.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    Belum ada anggaran untuk bulan {periodMonth}.
                  </p>
                ) : (
                  summary.budgetUsage.map((b) => (
                    <div key={b.budget.id} className="space-y-1.5">
                      <div className="flex flex-wrap justify-between gap-2 text-xs tabular-nums">
                        <span className="font-bold text-foreground">{b.budget.name}</span>
                        <span className="text-muted-foreground">
                          <strong className="text-foreground">{formatRupiah(b.spentIdr)}</strong> / {formatRupiah(b.budget.limit_idr)} ({b.usagePercent}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${b.usagePercent > 100 ? 'bg-destructive' : 'bg-[#137C66] dark:bg-[#20A88A]'}`}
                          style={{ width: `${Math.min(100, b.usagePercent)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Transactions Table */}
          <Card className="overflow-hidden">
            <CardHeader><CardTitle className="tabular-nums">Daftar Transaksi ({periodMonth})</CardTitle></CardHeader>
            <CardContent className="p-0">
              {transactions.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-8 px-4">Belum ada transaksi pada bulan ini.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-muted/45 border-y border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Tanggal</th>
                        <th className="py-2.5 px-2.5 whitespace-nowrap">Jenis</th>
                        <th className="py-2.5 px-2.5 whitespace-nowrap">Kategori</th>
                        <th className="py-2.5 px-2.5 whitespace-nowrap">Akun Kas</th>
                        <th className="py-2.5 px-2.5 min-w-[160px]">Keterangan</th>
                        <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Nominal</th>
                        <th className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums">
                      {transactions.map((tx) => (
                        <tr key={tx.id} className="transition-colors hover:bg-muted/35">
                          <td className="py-2.5 pl-4 pr-3 whitespace-nowrap text-muted-foreground">{formatDate(tx.tx_date)}</td>
                          <td className="py-2.5 px-2.5">
                            <Badge variant={tx.tx_type === 'income' ? 'teal' : 'amber'}>
                              {tx.tx_type === 'income' ? 'Masuk' : 'Keluar'}
                            </Badge>
                          </td>
                          <td className="py-2.5 px-2.5 font-semibold text-foreground">{tx.category_name}</td>
                          <td className="py-2.5 px-2.5 text-muted-foreground whitespace-nowrap">{accountMap.get(tx.cash_account_id) ?? '-'}</td>
                          <td className="py-2.5 px-2.5 text-muted-foreground">{tx.description || '-'}</td>
                          <td className={`py-2.5 px-2.5 text-right font-bold whitespace-nowrap ${tx.tx_type === 'income' ? 'text-[#137C66] dark:text-[#20A88A]' : 'text-destructive'}`}>
                            {tx.tx_type === 'income' ? '+' : '-'}{formatRupiah(tx.amount_idr)}
                          </td>
                          <td className="py-2.5 pl-2.5 pr-4 text-right">
                            {canWrite && (
                              <Button size="icon" variant="ghost" aria-label="Batalkan transaksi" onClick={() => setDeleteTx(tx)}>
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Record Transaction Modal */}
      <Modal open={txModal} onOpenChange={setTxModal} title="Catat Transaksi Keuangan">
        <form onSubmit={(e) => void handleRecordTx(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Jenis Transaksi</Label>
              <Select value={txType} onChange={(e) => setTxType(e.target.value as 'income' | 'expense')}>
                <option value="income">Pemasukan</option>
                <option value="expense">Pengeluaran</option>
              </Select>
            </div>
            <div>
              <Label>Tanggal</Label>
              <Input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Akun Kas</Label>
              <Select value={txAccountId} onChange={(e) => setTxAccountId(e.target.value)} required>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </div>
            <div>
              <Label>Kategori</Label>
              <Select value={txCatId} onChange={(e) => setTxCatId(e.target.value)}>
                <option value="">Umum</option>
                {categories.filter((c) => c.tx_type === txType).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <Label>Nominal Rupiah (Integer) *</Label>
            <Input type="number" min={1} step={500} value={txAmount} onChange={(e) => setTxAmount(Number(e.target.value))} required />
          </div>
          <div>
            <Label>Keterangan</Label>
            <Input value={txDesc} onChange={(e) => setTxDesc(e.target.value)} placeholder="Contoh: Pembelian kemasan 200 pcs" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTxModal(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Transaksi</Button>
          </div>
        </form>
      </Modal>

      {/* Cash Account Modal */}
      <Modal open={accModal} onOpenChange={setAccModal} title="Tambah Akun Kas">
        <form onSubmit={(e) => void handleCreateAccount(e)} className="space-y-3">
          <div><Label>Nama Akun *</Label><Input value={accName} onChange={(e) => setAccName(e.target.value)} placeholder="Contoh: Dompet QRIS Usaha" required /></div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Tipe</Label>
              <Select value={accType} onChange={(e) => setAccType(e.target.value as CashAccount['account_type'])}>
                <option value="cash">Kas Tunai</option>
                <option value="bank">Rekening Bank</option>
                <option value="ewallet">E-Wallet / QRIS</option>
              </Select>
            </div>
            <div><Label>Saldo Awal (Rp)</Label><Input type="number" step={1000} value={accOpening} onChange={(e) => setAccOpening(Number(e.target.value))} required /></div>
          </div>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setAccModal(false)}>Batal</Button><Button type="submit" variant="accent">Simpan</Button></div>
        </form>
      </Modal>

      {/* Budget Modal */}
      <Modal open={budgetModal} onOpenChange={setBudgetModal} title={`Buat Anggaran (${periodMonth})`}>
        <form onSubmit={(e) => void handleCreateBudget(e)} className="space-y-3">
          <div><Label>Nama Anggaran *</Label><Input value={budgetName} onChange={(e) => setBudgetName(e.target.value)} placeholder="Contoh: Biaya Operasional & Bahan" required /></div>
          <div><Label>Batas Pengeluaran (Rp) *</Label><Input type="number" min={1000} step={50000} value={budgetLimit} onChange={(e) => setBudgetLimit(Number(e.target.value))} required /></div>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setBudgetModal(false)}>Batal</Button><Button type="submit" variant="accent">Simpan</Button></div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTx)}
        onOpenChange={(o) => { if (!o) setDeleteTx(null); }}
        title="Batalkan Transaksi?"
        description="Saldo akun kas akan dikembalikan secara atomik dan perubahan dicatat di audit trail."
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !deleteTx) return;
          await container.finance.deleteTransaction(ctx, deleteTx.id);
          bumpRevision();
          notify({ type: 'success', title: 'Transaksi dibatalkan & saldo dikembalikan' });
        }}
      />
    </div>
  );
};
