import type { AuditLog, StockAlert, Task } from '@/domain/entities/types';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { calculateProjectProgress, isTaskOverdue } from '@/domain/services/domain-calculators';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { formatDate, formatRupiah, nowIso } from '@/presentation/lib/utils';
import type { CalendarService, UnifiedCalendarItem } from './calendar.service';

export type DashboardPeriodPreset = 'today' | 'week' | 'month' | 'custom' | 'all';

export interface AnalyticsFilter {
  period?: DashboardPeriodPreset;
  startDate?: string;
  endDate?: string;
  projectId?: string | 'all';
  memberId?: string | 'all';
}

export type ReportType =
  | 'individual_productivity'
  | 'team_productivity'
  | 'task_completion'
  | 'overdue_tasks'
  | 'project_performance'
  | 'automation_history'
  | 'operational_activity'
  | 'sales'
  | 'inventory'
  | 'simple_finance';

export interface GeneratedReport {
  reportType: ReportType;
  title: string;
  subtitle: string;
  generatedAt: string;
  columns: { key: string; label: string }[];
  rows: Record<string, string | number>[];
  summary: { label: string; value: string }[];
}

export interface DashboardSnapshot {
  kpis: {
    totalTasks: number;
    completedTasks: number;
    pendingTasks: number;
    overdueTasks: number;
    activeProjects: number;
    avgProjectProgress: number;
    totalSalesIdr: number;
    salesCount: number;
    totalProducts: number;
    lowStockCount: number;
    totalIncomeIdr: number;
    totalExpenseIdr: number;
    netCashflowIdr: number;
    totalCashBalanceIdr: number;
  };
  tasksByStatus: { status: string; label: string; count: number }[];
  cashflowTrend: { label: string; pemasukan: number; pengeluaran: number }[];
  projectProgressList: { id: string; name: string; progress: number; status: string }[];
  teamActivity: { memberId: string; name: string; role: string; open: number; completed: number; overdue: number }[];
  todayAgenda: UnifiedCalendarItem[];
  alerts: { id: string; severity: 'warning' | 'critical'; title: string; detail: string; module: string }[];
  recentActivities: AuditLog[];
  overdueTaskList: Task[];
  stockAlerts: StockAlert[];
}

function resolveDateRange(filter?: AnalyticsFilter): { startMs: number | null; endMs: number | null } {
  const now = new Date();
  const preset = filter?.period ?? 'all';
  if (preset === 'all') return { startMs: null, endMs: null };
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  if (preset === 'week') {
    const start = new Date(now.getTime() - 7 * 86_400_000);
    return { startMs: start.getTime(), endMs: now.getTime() + 86_400_000 };
  }
  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startMs: start.getTime(), endMs: now.getTime() + 86_400_000 };
  }
  const startMs = filter?.startDate ? new Date(`${filter.startDate}T00:00:00`).getTime() : null;
  const endMs = filter?.endDate ? new Date(`${filter.endDate}T23:59:59`).getTime() : null;
  return { startMs, endMs };
}

function inDateRange(iso: string | null | undefined, startMs: number | null, endMs: number | null): boolean {
  if (startMs === null && endMs === null) return true;
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  if (startMs !== null && ts < startMs) return false;
  if (endMs !== null && ts > endMs) return false;
  return true;
}

const STATUS_LABELS: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'Akan Dikerjakan',
  in_progress: 'Sedang Berjalan',
  review: 'Tinjauan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
};

export class AnalyticsService {
  private readonly storage: StorageAdapter;
  private readonly calendarService: CalendarService;

  constructor(storage: StorageAdapter, calendarService: CalendarService) {
    this.storage = storage;
    this.calendarService = calendarService;
  }

  public async getDashboardSnapshot(
    ctx: AuthContext,
    filter?: AnalyticsFilter,
  ): Promise<DashboardSnapshot> {
    assertPermission(ctx, 'dashboard:read');

    const { startMs, endMs } = resolveDateRange(filter);
    const now = nowIso();

    const [
      allTasks,
      allProjects,
      allMembers,
      allOrders,
      allProducts,
      allAlerts,
      allCashAccounts,
      allFinanceTx,
      allAuditLogs,
      todayAgenda,
    ] = await Promise.all([
      new TenantRepository(this.storage, 'tasks').list(ctx.businessId),
      new TenantRepository(this.storage, 'projects').list(ctx.businessId),
      new TenantRepository(this.storage, 'business_members').list(ctx.businessId),
      new TenantRepository(this.storage, 'sales_orders').list(ctx.businessId),
      new TenantRepository(this.storage, 'products').list(ctx.businessId),
      new TenantRepository(this.storage, 'stock_alerts').list(ctx.businessId),
      new TenantRepository(this.storage, 'cash_accounts').list(ctx.businessId),
      new TenantRepository(this.storage, 'financial_transactions').list(ctx.businessId),
      new TenantRepository(this.storage, 'audit_logs').list(ctx.businessId),
      this.calendarService.getTodayAgenda(ctx),
    ]);

    let tasks = allTasks.filter((t) => inDateRange(t.created_at, startMs, endMs));
    if (filter?.projectId && filter.projectId !== 'all') {
      tasks = tasks.filter((t) => t.project_id === filter.projectId);
    }
    if (filter?.memberId && filter.memberId !== 'all') {
      tasks = tasks.filter((t) => t.assignee_member_id === filter.memberId);
    }

    const activeTasks = tasks.filter((t) => t.status !== 'cancelled');
    const completedTasks = activeTasks.filter((t) => t.status === 'completed').length;
    const overdueTaskList = activeTasks.filter((t) => isTaskOverdue(t, now));
    const pendingTasks = activeTasks.filter((t) => t.status !== 'completed').length;

    const activeProjects = allProjects.filter((p) => p.status === 'active');
    const projectProgressList = allProjects
      .filter((p) => p.status !== 'archived')
      .map((p) => {
        const pTasks = allTasks.filter((t) => t.project_id === p.id);
        const calc = calculateProjectProgress(pTasks);
        return { id: p.id, name: p.name, progress: calc.progressPercent, status: p.status };
      });
    const avgProjectProgress =
      activeProjects.length === 0
        ? 0
        : Math.round(
            projectProgressList
              .filter((p) => p.status === 'active')
              .reduce((sum, p) => sum + p.progress, 0) / activeProjects.length,
          );

    const orders = allOrders.filter(
      (o) => o.status !== 'cancelled' && inDateRange(o.order_date, startMs, endMs),
    );
    const totalSalesIdr = orders.reduce((s, o) => s + o.total_idr, 0);

    const openStockAlerts = allAlerts.filter((a) => a.status === 'open');
    const lowStockCount = allProducts.filter((p) => p.stock_qty <= p.min_stock_qty).length;

    const financeTx = allFinanceTx.filter((tx) => inDateRange(tx.tx_date, startMs, endMs));
    const totalIncomeIdr = financeTx
      .filter((tx) => tx.tx_type === 'income')
      .reduce((s, tx) => s + tx.amount_idr, 0);
    const totalExpenseIdr = financeTx
      .filter((tx) => tx.tx_type === 'expense')
      .reduce((s, tx) => s + tx.amount_idr, 0);
    const totalCashBalanceIdr = allCashAccounts.reduce((s, a) => s + a.current_balance_idr, 0);

    const statusKeys = ['backlog', 'todo', 'in_progress', 'review', 'completed'] as const;
    const tasksByStatus = statusKeys.map((st) => ({
      status: st,
      label: STATUS_LABELS[st],
      count: tasks.filter((t) => t.status === st).length,
    }));

    // Group cashflow by date (last 7 active dates)
    const byDate = new Map<string, { label: string; pemasukan: number; pengeluaran: number }>();
    for (const tx of financeTx) {
      const day = tx.tx_date.slice(0, 10);
      const entry = byDate.get(day) ?? { label: day.slice(5), pemasukan: 0, pengeluaran: 0 };
      if (tx.tx_type === 'income') entry.pemasukan += tx.amount_idr;
      if (tx.tx_type === 'expense') entry.pengeluaran += tx.amount_idr;
      byDate.set(day, entry);
    }
    const cashflowTrend = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([, v]) => v);

    const teamActivity = allMembers.map((m) => {
      const mTasks = tasks.filter((t) => t.assignee_member_id === m.id && t.status !== 'cancelled');
      return {
        memberId: m.id,
        name: m.full_name,
        role: m.role_code,
        open: mTasks.filter((t) => t.status !== 'completed').length,
        completed: mTasks.filter((t) => t.status === 'completed').length,
        overdue: mTasks.filter((t) => isTaskOverdue(t, now)).length,
      };
    });

    const alerts: DashboardSnapshot['alerts'] = [
      ...openStockAlerts.map((a) => ({
        id: `stk-${a.id}`,
        severity: a.severity,
        title: `Stok menipis: ${a.product_name}`,
        detail: `Tersisa ${a.current_qty} (minimum ${a.min_stock_qty})`,
        module: 'inventory',
      })),
      ...overdueTaskList.slice(0, 5).map((t) => ({
        id: `tsk-${t.id}`,
        severity: (t.priority === 'urgent' ? 'critical' : 'warning') as 'warning' | 'critical',
        title: `Tugas terlambat: ${t.title}`,
        detail: `Tenggat ${formatDate(t.due_date)}`,
        module: 'productivity',
      })),
    ];

    const recentActivities = allAuditLogs
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 12);

    return {
      kpis: {
        totalTasks: activeTasks.length,
        completedTasks,
        pendingTasks,
        overdueTasks: overdueTaskList.length,
        activeProjects: activeProjects.length,
        avgProjectProgress,
        totalSalesIdr,
        salesCount: orders.length,
        totalProducts: allProducts.length,
        lowStockCount,
        totalIncomeIdr,
        totalExpenseIdr,
        netCashflowIdr: totalIncomeIdr - totalExpenseIdr,
        totalCashBalanceIdr,
      },
      tasksByStatus,
      cashflowTrend,
      projectProgressList,
      teamActivity,
      todayAgenda,
      alerts,
      recentActivities,
      overdueTaskList,
      stockAlerts: openStockAlerts,
    };
  }

  /**
   * Generates all 10 live reports directly from the local database (zero static dummy data).
   */
  public async generateReport(
    ctx: AuthContext,
    reportType: ReportType,
    filter?: AnalyticsFilter,
  ): Promise<GeneratedReport> {
    assertPermission(ctx, 'report:read');
    const { startMs, endMs } = resolveDateRange(filter);
    const now = nowIso();

    const [tasks, projects, members, logs, audits, orders, products, financeTx] = await Promise.all([
      new TenantRepository(this.storage, 'tasks').list(ctx.businessId),
      new TenantRepository(this.storage, 'projects').list(ctx.businessId),
      new TenantRepository(this.storage, 'business_members').list(ctx.businessId),
      new TenantRepository(this.storage, 'automation_logs').list(ctx.businessId),
      new TenantRepository(this.storage, 'audit_logs').list(ctx.businessId),
      new TenantRepository(this.storage, 'sales_orders').list(ctx.businessId),
      new TenantRepository(this.storage, 'products').list(ctx.businessId),
      new TenantRepository(this.storage, 'financial_transactions').list(ctx.businessId),
    ]);

    const memberMap = new Map(members.map((m) => [m.id, m.full_name]));
    const projectMap = new Map(projects.map((p) => [p.id, p.name]));

    let filteredTasks = tasks.filter((t) => inDateRange(t.created_at, startMs, endMs));
    if (filter?.projectId && filter.projectId !== 'all') {
      filteredTasks = filteredTasks.filter((t) => t.project_id === filter.projectId);
    }
    if (filter?.memberId && filter.memberId !== 'all') {
      filteredTasks = filteredTasks.filter((t) => t.assignee_member_id === filter.memberId);
    }

    switch (reportType) {
      case 'individual_productivity': {
        const targetId =
          filter?.memberId && filter.memberId !== 'all' ? filter.memberId : ctx.memberId;
        const mine = filteredTasks.filter((t) => t.assignee_member_id === targetId);
        const done = mine.filter((t) => t.status === 'completed').length;
        const overdue = mine.filter((t) => isTaskOverdue(t, now)).length;
        return {
          reportType,
          title: 'Laporan Produktivitas Individu',
          subtitle: `Anggota: ${memberMap.get(targetId) ?? ctx.actorName}`,
          generatedAt: now,
          columns: [
            { key: 'judul', label: 'Judul Tugas' },
            { key: 'proyek', label: 'Proyek' },
            { key: 'prioritas', label: 'Prioritas' },
            { key: 'status', label: 'Status' },
            { key: 'tenggat', label: 'Tenggat' },
          ],
          rows: mine.map((t) => ({
            judul: t.title,
            proyek: t.project_id ? projectMap.get(t.project_id) ?? '-' : '-',
            prioritas: t.priority,
            status: STATUS_LABELS[t.status] ?? t.status,
            tenggat: formatDate(t.due_date),
          })),
          summary: [
            { label: 'Total Tugas', value: String(mine.length) },
            { label: 'Selesai', value: String(done) },
            { label: 'Terlambat', value: String(overdue) },
            {
              label: 'Rasio Penyelesaian',
              value: `${mine.length === 0 ? 0 : Math.round((done / mine.length) * 100)}%`,
            },
          ],
        };
      }

      case 'team_productivity': {
        const rows = members.map((m) => {
          const mTasks = filteredTasks.filter(
            (t) => t.assignee_member_id === m.id && t.status !== 'cancelled',
          );
          const done = mTasks.filter((t) => t.status === 'completed').length;
          const overdue = mTasks.filter((t) => isTaskOverdue(t, now)).length;
          const rate = mTasks.length === 0 ? 0 : Math.round((done / mTasks.length) * 100);
          return {
            anggota: m.full_name,
            jabatan: m.job_title || m.role_code,
            total: mTasks.length,
            selesai: done,
            terlambat: overdue,
            rasio: `${rate}%`,
          };
        });
        return {
          reportType,
          title: 'Laporan Produktivitas Tim',
          subtitle: 'Perbandingan beban kerja dan penyelesaian seluruh anggota usaha',
          generatedAt: now,
          columns: [
            { key: 'anggota', label: 'Nama Anggota' },
            { key: 'jabatan', label: 'Jabatan / Peran' },
            { key: 'total', label: 'Total Tugas' },
            { key: 'selesai', label: 'Selesai' },
            { key: 'terlambat', label: 'Terlambat' },
            { key: 'rasio', label: 'Penyelesaian' },
          ],
          rows,
          summary: [
            { label: 'Jumlah Anggota', value: String(members.length) },
            { label: 'Total Tugas Tim', value: String(filteredTasks.length) },
          ],
        };
      }

      case 'task_completion': {
        const rows = filteredTasks.map((t) => ({
          judul: t.title,
          penanggung_jawab: t.assignee_member_id ? memberMap.get(t.assignee_member_id) ?? '-' : 'Belum ditugaskan',
          status: STATUS_LABELS[t.status] ?? t.status,
          prioritas: t.priority,
          selesai_pada: formatDate(t.completed_at),
        }));
        const done = filteredTasks.filter((t) => t.status === 'completed').length;
        return {
          reportType,
          title: 'Laporan Penyelesaian Tugas',
          subtitle: 'Rekap status penyelesaian tugas usaha',
          generatedAt: now,
          columns: [
            { key: 'judul', label: 'Tugas' },
            { key: 'penanggung_jawab', label: 'Penanggung Jawab' },
            { key: 'status', label: 'Status' },
            { key: 'prioritas', label: 'Prioritas' },
            { key: 'selesai_pada', label: 'Tanggal Selesai' },
          ],
          rows,
          summary: [
            { label: 'Total Tugas', value: String(filteredTasks.length) },
            { label: 'Selesai', value: String(done) },
            {
              label: 'Persentase Selesai',
              value: `${filteredTasks.length === 0 ? 0 : Math.round((done / filteredTasks.length) * 100)}%`,
            },
          ],
        };
      }

      case 'overdue_tasks': {
        const overdue = filteredTasks.filter((t) => isTaskOverdue(t, now));
        return {
          reportType,
          title: 'Laporan Tugas Terlambat',
          subtitle: 'Daftar tugas melewati tenggat waktu yang perlu segera ditindaklanjuti',
          generatedAt: now,
          columns: [
            { key: 'judul', label: 'Judul Tugas' },
            { key: 'penanggung_jawab', label: 'Penanggung Jawab' },
            { key: 'prioritas', label: 'Prioritas' },
            { key: 'status', label: 'Status' },
            { key: 'tenggat', label: 'Tenggat' },
          ],
          rows: overdue.map((t) => ({
            judul: t.title,
            penanggung_jawab: t.assignee_member_id ? memberMap.get(t.assignee_member_id) ?? '-' : '-',
            prioritas: t.priority,
            status: STATUS_LABELS[t.status] ?? t.status,
            tenggat: formatDate(t.due_date),
          })),
          summary: [{ label: 'Total Terlambat', value: String(overdue.length) }],
        };
      }

      case 'project_performance': {
        const rows = projects.map((p) => {
          const pTasks = tasks.filter((t) => t.project_id === p.id);
          const calc = calculateProjectProgress(pTasks);
          return {
            proyek: p.name,
            status: p.status,
            tugas_selesai: `${calc.completedCount}/${calc.eligibleCount}`,
            progres: `${calc.progressPercent}%`,
            anggaran: p.budget_idr !== null ? formatRupiah(p.budget_idr) : '-',
            target_selesai: formatDate(p.end_date),
          };
        });
        return {
          reportType,
          title: 'Laporan Performa Proyek',
          subtitle: 'Progres proyek dihitung otomatis: (Tugas Selesai / Tugas Aktif Non-Batal) x 100%',
          generatedAt: now,
          columns: [
            { key: 'proyek', label: 'Nama Proyek' },
            { key: 'status', label: 'Status' },
            { key: 'tugas_selesai', label: 'Tugas Selesai' },
            { key: 'progres', label: 'Progres' },
            { key: 'anggaran', label: 'Anggaran' },
            { key: 'target_selesai', label: 'Target Selesai' },
          ],
          rows,
          summary: [
            { label: 'Total Proyek', value: String(projects.length) },
            {
              label: 'Proyek Aktif',
              value: String(projects.filter((p) => p.status === 'active').length),
            },
          ],
        };
      }

      case 'automation_history': {
        const filteredLogs = logs
          .filter((l) => inDateRange(l.executed_at, startMs, endMs))
          .sort((a, b) => b.executed_at.localeCompare(a.executed_at));
        const okCount = filteredLogs.filter((l) => l.status === 'success').length;
        return {
          reportType,
          title: 'Laporan Riwayat Otomatisasi',
          subtitle: 'Log eksekusi rule engine lokal termasuk pencegahan duplikasi & loop',
          generatedAt: now,
          columns: [
            { key: 'waktu', label: 'Waktu' },
            { key: 'aturan', label: 'Nama Aturan' },
            { key: 'pemicu', label: 'Trigger' },
            { key: 'status', label: 'Status' },
            { key: 'ringkasan', label: 'Hasil' },
          ],
          rows: filteredLogs.map((l) => ({
            waktu: formatDate(l.executed_at),
            aturan: l.rule_name,
            pemicu: l.trigger_type,
            status: l.status,
            ringkasan: l.result_summary,
          })),
          summary: [
            { label: 'Total Eksekusi', value: String(filteredLogs.length) },
            { label: 'Berhasil', value: String(okCount) },
          ],
        };
      }

      case 'operational_activity': {
        const filteredAudits = audits
          .filter((a) => inDateRange(a.created_at, startMs, endMs))
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 200);
        return {
          reportType,
          title: 'Laporan Aktivitas Operasional',
          subtitle: 'Jejak audit lintas modul usaha (Tugas, Penjualan, Stok, Pembelian, Keuangan)',
          generatedAt: now,
          columns: [
            { key: 'waktu', label: 'Tanggal' },
            { key: 'pelaku', label: 'Pengguna' },
            { key: 'modul', label: 'Modul' },
            { key: 'aksi', label: 'Aksi' },
            { key: 'ringkasan', label: 'Keterangan' },
          ],
          rows: filteredAudits.map((a) => ({
            waktu: formatDate(a.created_at),
            pelaku: a.actor_name,
            modul: a.module,
            aksi: a.action,
            ringkasan: a.summary,
          })),
          summary: [{ label: 'Total Aktivitas Tercatat', value: String(filteredAudits.length) }],
        };
      }

      case 'sales': {
        const filteredOrders = orders
          .filter((o) => inDateRange(o.order_date, startMs, endMs))
          .sort((a, b) => b.order_date.localeCompare(a.order_date));
        const totalRevenue = filteredOrders
          .filter((o) => o.status !== 'cancelled')
          .reduce((s, o) => s + o.total_idr, 0);
        return {
          reportType,
          title: 'Laporan Penjualan',
          subtitle: 'Rekap pesanan pelanggan dan nilai penjualan (Rupiah)',
          generatedAt: now,
          columns: [
            { key: 'nomor', label: 'No. Pesanan' },
            { key: 'tanggal', label: 'Tanggal' },
            { key: 'pelanggan', label: 'Pelanggan' },
            { key: 'status', label: 'Status' },
            { key: 'pembayaran', label: 'Pembayaran' },
            { key: 'total', label: 'Total' },
          ],
          rows: filteredOrders.map((o) => ({
            nomor: o.order_number,
            tanggal: formatDate(o.order_date),
            pelanggan: o.customer_name,
            status: o.status,
            pembayaran: o.payment_status,
            total: formatRupiah(o.total_idr),
          })),
          summary: [
            { label: 'Jumlah Pesanan', value: String(filteredOrders.length) },
            { label: 'Total Penjualan', value: formatRupiah(totalRevenue) },
          ],
        };
      }

      case 'inventory': {
        const totalAssetCost = products.reduce(
          (sum, p) => sum + p.stock_qty * p.cost_price_idr,
          0,
        );
        const lowCount = products.filter((p) => p.stock_qty <= p.min_stock_qty).length;
        return {
          reportType,
          title: 'Laporan Persediaan Barang',
          subtitle: 'Posisi stok produk, batas minimum, dan nilai persediaan lokal',
          generatedAt: now,
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'produk', label: 'Nama Produk' },
            { key: 'stok', label: 'Stok' },
            { key: 'min_stok', label: 'Stok Min' },
            { key: 'harga_jual', label: 'Harga Jual' },
            { key: 'status', label: 'Kondisi' },
          ],
          rows: products.map((p) => ({
            sku: p.sku,
            produk: p.name,
            stok: `${p.stock_qty} ${p.unit}`,
            min_stok: `${p.min_stock_qty} ${p.unit}`,
            harga_jual: formatRupiah(p.sell_price_idr),
            status: p.stock_qty <= 0 ? 'Habis' : p.stock_qty <= p.min_stock_qty ? 'Menipis' : 'Aman',
          })),
          summary: [
            { label: 'Total SKU', value: String(products.length) },
            { label: 'Stok Menipis/Habis', value: String(lowCount) },
            { label: 'Nilai Modal Persediaan', value: formatRupiah(totalAssetCost) },
          ],
        };
      }

      case 'simple_finance': {
        const filteredTx = financeTx
          .filter((tx) => inDateRange(tx.tx_date, startMs, endMs))
          .sort((a, b) => b.tx_date.localeCompare(a.tx_date));
        const income = filteredTx
          .filter((t) => t.tx_type === 'income')
          .reduce((s, t) => s + t.amount_idr, 0);
        const expense = filteredTx
          .filter((t) => t.tx_type === 'expense')
          .reduce((s, t) => s + t.amount_idr, 0);
        return {
          reportType,
          title: 'Laporan Keuangan Sederhana (Arus Kas)',
          subtitle: 'Pencatatan kas masuk & keluar operasional (bukan sistem akuntansi double-entry)',
          generatedAt: now,
          columns: [
            { key: 'tanggal', label: 'Tanggal' },
            { key: 'jenis', label: 'Jenis' },
            { key: 'kategori', label: 'Kategori' },
            { key: 'keterangan', label: 'Keterangan' },
            { key: 'nominal', label: 'Nominal' },
          ],
          rows: filteredTx.map((t) => ({
            tanggal: formatDate(t.tx_date),
            jenis: t.tx_type === 'income' ? 'Pemasukan' : 'Pengeluaran',
            kategori: t.category_name,
            keterangan: t.description || '-',
            nominal: formatRupiah(t.amount_idr),
          })),
          summary: [
            { label: 'Total Pemasukan', value: formatRupiah(income) },
            { label: 'Total Pengeluaran', value: formatRupiah(expense) },
            { label: 'Arus Kas Bersih', value: formatRupiah(income - expense) },
          ],
        };
      }
    }
  }
}
