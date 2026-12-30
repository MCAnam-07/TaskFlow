import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  FolderKanban,
  Package,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react';
import * as React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DashboardPeriodPreset,
  DashboardSnapshot,
} from '@/application/services/analytics.service';
import type { AccountSecurityStatus } from '@/application/services/auth.service';
import type { BusinessMember, Project } from '@/domain/entities/types';
import {
  EmptyState,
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
  CardDescription,
  CardHeader,
  CardTitle,
  Select,
} from '@/presentation/components/ui/primitives';
import { formatDateTime, formatRupiah } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const DashboardPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const theme = useAppStore((s) => s.theme);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const setRoute = useAppStore((s) => s.setRoute);
  const openSettingsTab = useAppStore((s) => s.openSettingsTab);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

  const [period, setPeriod] = React.useState<DashboardPeriodPreset>('all');
  const [projectId, setProjectId] = React.useState<string>('all');
  const [memberId, setMemberId] = React.useState<string>('all');

  const [snapshot, setSnapshot] = React.useState<DashboardSnapshot | null>(null);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [members, setMembers] = React.useState<BusinessMember[]>([]);
  const [securityStatus, setSecurityStatus] = React.useState<AccountSecurityStatus | null>(null);
  const [dismissedSecBanner, setDismissedSecBanner] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [snap, projs, mems, sec] = await Promise.all([
        container.analytics.getDashboardSnapshot(ctx, { period, projectId, memberId }),
        container.projects.listProjects(ctx),
        container.team.listMembers(ctx),
        container.auth.getAccountSecurityStatus(ctx.userId).catch(() => null),
      ]);
      setSnapshot(snap);
      setProjects(projs);
      setMembers(mems);
      setSecurityStatus(sec);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat dashboard.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, period, projectId, memberId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';
  const hasActiveFilter = period !== 'all' || projectId !== 'all' || memberId !== 'all';

  const isDark = theme === 'dark';
  const chartGridColor = isDark ? 'rgba(159, 181, 202, 0.14)' : 'rgba(82, 103, 125, 0.16)';
  const chartTickColor = isDark ? '#9FB5CA' : '#52677D';
  const chartBarPrimary = isDark ? '#2DD4BF' : '#16324F';
  const chartBarIncome = isDark ? '#20A88A' : '#137C66';
  const chartCursorFill = isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(16, 45, 70, 0.04)';
  const tooltipStyle: React.CSSProperties = {
    backgroundColor: isDark ? '#132940' : '#FFFFFF',
    border: `1px solid ${isDark ? '#1E3A56' : '#DCE4EC'}`,
    borderRadius: '10px',
    color: isDark ? '#F1F5F9' : '#102D46',
    fontSize: '12px',
    boxShadow: isDark
      ? '0 10px 28px -6px rgba(0, 0, 0, 0.5)'
      : '0 8px 24px -6px rgba(16, 45, 70, 0.16)',
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard Operasional"
        subtitle="Pantau tugas, proyek, otomatisasi, stok, penjualan, dan arus kas usaha secara langsung dari database lokal."
        actions={
          <>
            <Button size="sm" variant="accent" onClick={() => setRoute('productivity')}>
              <Plus className="h-4 w-4" /> Tugas Baru
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setRoute('sales')}>
              <ShoppingBag className="h-4 w-4" /> Catat Pesanan
            </Button>
            <Button size="sm" variant="outline" onClick={() => setRoute('automation')}>
              <Zap className="h-4 w-4" /> Otomatisasi
            </Button>
          </>
        }
      />

      {session?.role === 'owner' &&
        securityStatus?.needsSecurityAttention &&
        !dismissedSecBanner && (
          <div
            data-testid="dashboard-security-banner"
            className="rounded-xl border border-amber-300/90 bg-amber-50/90 dark:border-amber-700/60 dark:bg-amber-950/35 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold text-amber-950 dark:text-amber-200 leading-snug">
                  {!securityStatus.email
                    ? 'Lengkapi Email Pemilik & 2FAS Auth (Authenticator)'
                    : 'Rekomendasi Keamanan: Aktifkan 2FAS Auth (Authenticator TOTP)'}
                </p>
                <p className="text-[11px] text-amber-900/85 dark:text-amber-300/90 mt-0.5 leading-relaxed">
                  {!securityStatus.email
                    ? 'Usaha ini dibuat sebelum kewajiban email. Tambahkan email & 2FAS Auth agar password dapat dipulihkan sewaktu-waktu.'
                    : 'Hubungkan 2FAS Auth (bebas ekosistem Google) atau aplikasi TOTP lainnya agar akun usaha lebih aman dan bisa pulih 100% offline.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="accent"
                onClick={() => openSettingsTab('security')}
              >
                Atur Email &amp; 2FA
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDismissedSecBanner(true)}
              >
                Nanti
              </Button>
            </div>
          </div>
        )}

      {/* Compact Inline Filter Bar */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2">
        <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mr-0.5">
          <SlidersHorizontal className="h-3.5 w-3.5" /> Filter:
        </span>
        <div className="sm:w-40">
          <Select
            aria-label="Filter periode"
            value={period}
            onChange={(e) => setPeriod(e.target.value as DashboardPeriodPreset)}
          >
            <option value="all">Semua Periode</option>
            <option value="today">Hari Ini</option>
            <option value="week">7 Hari Terakhir</option>
            <option value="month">Bulan Ini</option>
          </Select>
        </div>
        <div className="sm:w-48">
          <Select
            aria-label="Filter proyek"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="all">Semua Proyek</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="col-span-2 sm:w-48">
          <Select
            aria-label="Filter anggota"
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
          >
            <option value="all">Semua Anggota</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name}
              </option>
            ))}
          </Select>
        </div>
        {hasActiveFilter && (
          <Button
            size="sm"
            variant="ghost"
            className="col-span-2 sm:col-span-1 justify-self-start"
            onClick={() => {
              setPeriod('all');
              setProjectId('all');
              setMemberId('all');
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </Button>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading || !snapshot ? (
        <LoadingState message="Menghitung ringkasan KPI lokal..." />
      ) : (
        <>
          {/* KPI Row 1: Productivity */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard
              label="Total Tugas Aktif"
              value={snapshot.kpis.totalTasks}
              sublabel={`${snapshot.kpis.pendingTasks} masih berjalan`}
              icon={<Clock className="h-4 w-4" />}
              tone="navy"
            />
            <StatCard
              label="Tugas Selesai"
              value={snapshot.kpis.completedTasks}
              sublabel={
                snapshot.kpis.totalTasks > 0
                  ? `${Math.round((snapshot.kpis.completedTasks / snapshot.kpis.totalTasks) * 100)}% rasio selesai`
                  : 'Belum ada tugas'
              }
              icon={<CheckCircle2 className="h-4 w-4" />}
              tone="teal"
            />
            <StatCard
              label="Tugas Terlambat"
              value={snapshot.kpis.overdueTasks}
              sublabel={snapshot.kpis.overdueTasks > 0 ? 'Perlu tindakan segera' : 'Semua tepat waktu'}
              icon={<AlertTriangle className="h-4 w-4" />}
              tone={snapshot.kpis.overdueTasks > 0 ? 'danger' : 'teal'}
            />
            <StatCard
              label="Proyek Aktif"
              value={snapshot.kpis.activeProjects}
              sublabel={`Rata-rata progres ${snapshot.kpis.avgProjectProgress}%`}
              icon={<FolderKanban className="h-4 w-4" />}
              tone="amber"
            />
          </div>

          {/* KPI Row 2: Operational Business Overview */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <StatCard
              label="Ringkasan Penjualan"
              value={formatRupiah(snapshot.kpis.totalSalesIdr)}
              sublabel={`${snapshot.kpis.salesCount} pesanan tercatat`}
              icon={<ShoppingBag className="h-4 w-4" />}
              tone="teal"
            />
            <StatCard
              label="Status Persediaan"
              value={`${snapshot.kpis.totalProducts} SKU`}
              sublabel={
                snapshot.kpis.lowStockCount > 0
                  ? `${snapshot.kpis.lowStockCount} produk di bawah stok minimum`
                  : 'Seluruh stok dalam batas aman'
              }
              icon={<Package className="h-4 w-4" />}
              tone={snapshot.kpis.lowStockCount > 0 ? 'amber' : 'navy'}
            />
            <StatCard
              label="Saldo Kas & Arus Bersih"
              value={formatRupiah(snapshot.kpis.totalCashBalanceIdr)}
              sublabel={`Masuk ${formatRupiah(snapshot.kpis.totalIncomeIdr)} • Keluar ${formatRupiah(snapshot.kpis.totalExpenseIdr)}`}
              icon={<Wallet className="h-4 w-4" />}
              tone="navy"
            />
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Distribusi Status Tugas</CardTitle>
                <CardDescription>Data langsung dari modul Produktivitas</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={snapshot.tasksByStatus} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} strokeDasharray="3 3" stroke={chartGridColor} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: chartTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: chartTickColor }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: chartCursorFill }} />
                      <Bar dataKey="count" name="Jumlah Tugas" fill={chartBarPrimary} radius={[6, 6, 0, 0]} maxBarSize={56} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#137C66] dark:text-[#20A88A]" /> Arus Kas Sederhana
                </CardTitle>
                <CardDescription>Perbandingan pemasukan dan pengeluaran operasional</CardDescription>
              </CardHeader>
              <CardContent>
                {snapshot.cashflowTrend.length === 0 ? (
                  <EmptyState
                    variant="inline"
                    icon={<Wallet className="h-5 w-5" />}
                    title="Belum ada transaksi keuangan"
                    description="Catat pemasukan atau pengeluaran di modul Keuangan untuk melihat grafik arus kas."
                    action={
                      <Button size="sm" variant="secondary" onClick={() => setRoute('finance')}>
                        Buka Modul Keuangan
                      </Button>
                    }
                  />
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={snapshot.cashflowTrend} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke={chartGridColor} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 11, fill: chartTickColor }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: chartTickColor }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          cursor={{ fill: chartCursorFill }}
                          formatter={(val) => formatRupiah(Number(val))}
                        />
                        <Bar dataKey="pemasukan" name="Pemasukan" fill={chartBarIncome} radius={[6, 6, 0, 0]} maxBarSize={36} />
                        <Bar dataKey="pengeluaran" name="Pengeluaran" fill="#F4B942" radius={[6, 6, 0, 0]} maxBarSize={36} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Alerts, Agenda, Projects, Team & Recent Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Alerts */}
            <Card>
              <CardHeader>
                <CardTitle>Peringatan Operasional</CardTitle>
                <CardDescription>Stok minimum &amp; tugas melewati tenggat</CardDescription>
              </CardHeader>
              <CardContent>
                {snapshot.alerts.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    Tidak ada peringatan aktif. Operasional berjalan lancar.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {snapshot.alerts.slice(0, 6).map((a) => (
                      <div
                        key={a.id}
                        className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-foreground truncate">{a.title}</p>
                          <p className="text-[11px] text-muted-foreground mt-0.5">{a.detail}</p>
                        </div>
                        <Badge variant={a.severity === 'critical' ? 'destructive' : 'amber'}>
                          {a.severity === 'critical' ? 'Kritis' : 'Peringatan'}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Today's Agenda */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-[#137C66] dark:text-[#20A88A]" /> Agenda Hari Ini
                </CardTitle>
                <CardDescription>Kegiatan, pengingat, dan tenggat hari ini</CardDescription>
              </CardHeader>
              <CardContent>
                {snapshot.todayAgenda.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    Tidak ada agenda terjadwal untuk hari ini.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {snapshot.todayAgenda.slice(0, 6).map((item) => (
                      <div key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                        <p className="text-xs font-semibold text-foreground">{item.title}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">{item.meta}</p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Project Progress */}
            <Card>
              <CardHeader>
                <CardTitle>Progres Proyek</CardTitle>
                <CardDescription>Dihitung otomatis dari rasio tugas selesai</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5">
                {snapshot.projectProgressList.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">
                    Belum ada proyek aktif.
                  </p>
                ) : (
                  snapshot.projectProgressList.slice(0, 5).map((p) => (
                    <div key={p.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-foreground truncate">{p.name}</span>
                        <span className="font-bold text-[#137C66] dark:text-[#20A88A] tabular-nums shrink-0">
                          {p.progress}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full bg-[#137C66] dark:bg-[#20A88A] rounded-full transition-all duration-300"
                          style={{ width: `${p.progress}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Team Activity & Recent Audit Trail */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Aktivitas Anggota Tim</CardTitle>
                <CardDescription>Beban tugas dan capaian anggota aktif</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="divide-y divide-border">
                  {snapshot.teamActivity.map((m) => (
                    <div
                      key={m.memberId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-foreground truncate">{m.name}</p>
                        <p className="text-muted-foreground capitalize">{m.role}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        <Badge variant="navy">{m.open} berjalan</Badge>
                        <Badge variant="teal">{m.completed} selesai</Badge>
                        {m.overdue > 0 && <Badge variant="destructive">{m.overdue} terlambat</Badge>}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Aktivitas Terbaru</CardTitle>
                <CardDescription>Riwayat audit lintas modul usaha</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="divide-y divide-border max-h-72 overflow-y-auto pr-1">
                  {snapshot.recentActivities.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-6">
                      Belum ada aktivitas tercatat.
                    </p>
                  ) : (
                    snapshot.recentActivities.map((act) => (
                      <div key={act.id} className="text-xs py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">{act.actor_name}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                            {formatDateTime(act.created_at, tz)}
                          </span>
                        </div>
                        <p className="text-muted-foreground mt-0.5 leading-relaxed">{act.summary}</p>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};
