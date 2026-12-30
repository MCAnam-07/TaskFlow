import { Download, FileJson, FileSpreadsheet, FileText } from 'lucide-react';
import * as React from 'react';
import type {
  DashboardPeriodPreset,
  GeneratedReport,
  ReportType,
} from '@/application/services/analytics.service';
import type { BusinessMember, Project } from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import {
  ErrorBanner,
  LoadingState,
  PageHeader,
  PaginationBar,
  StatCard,
} from '@/presentation/components/ui/feedback';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Select,
} from '@/presentation/components/ui/primitives';
import { useAppStore } from '@/presentation/store/app-store';

const REPORT_CATALOG: { type: ReportType; label: string }[] = [
  { type: 'individual_productivity', label: '1. Produktivitas Individu' },
  { type: 'team_productivity', label: '2. Produktivitas Tim' },
  { type: 'task_completion', label: '3. Penyelesaian Tugas' },
  { type: 'overdue_tasks', label: '4. Tugas Terlambat' },
  { type: 'project_performance', label: '5. Performa Proyek' },
  { type: 'automation_history', label: '6. Riwayat Otomatisasi' },
  { type: 'operational_activity', label: '7. Aktivitas Operasional' },
  { type: 'sales', label: '8. Laporan Penjualan' },
  { type: 'inventory', label: '9. Laporan Persediaan' },
  { type: 'simple_finance', label: '10. Keuangan Sederhana' },
];

export const ReportsPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [reportType, setReportType] = React.useState<ReportType>('team_productivity');
  const [period, setPeriod] = React.useState<DashboardPeriodPreset>('all');
  const [projectId, setProjectId] = React.useState('all');
  const [memberId, setMemberId] = React.useState('all');
  const [page, setPage] = React.useState(1);

  const [report, setReport] = React.useState<GeneratedReport | null>(null);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [members, setMembers] = React.useState<BusinessMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [exporting, setExporting] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const canExport = session ? hasPermission(session.role, 'report:export') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [rep, projs, mems] = await Promise.all([
        container.analytics.generateReport(ctx, reportType, { period, projectId, memberId }),
        container.projects.listProjects(ctx),
        container.team.listMembers(ctx),
      ]);
      setReport(rep);
      setProjects(projs);
      setMembers(mems);
      setPage(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyusun laporan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, reportType, period, projectId, memberId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleExport = async (format: 'pdf' | 'xlsx' | 'csv' | 'json') => {
    const ctx = getAuthContext();
    if (!container || !ctx || !report) return;
    setExporting(format);
    try {
      const fileName = await container.exporter.exportReport(
        ctx,
        report,
        format,
        activeBusiness?.name ?? 'TaskFlow UMKM',
      );
      notify({
        type: 'success',
        title: `Ekspor ${format.toUpperCase()} berhasil`,
        description: `File disimpan: ${fileName}`,
      });
    } catch (err) {
      notify({
        type: 'error',
        title: `Gagal mengekspor ${format.toUpperCase()}`,
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(null);
    }
  };

  const pageSize = 15;
  const pagedRows = report ? report.rows.slice((page - 1) * pageSize, page * pageSize) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pusat Laporan & Ekspor Offline"
        subtitle="10 laporan dinamis langsung dari database lokal dengan ekspor PDF, Excel (XLSX), CSV, dan JSON."
        actions={
          canExport && report ? (
            <>
              <Button size="sm" variant="primary" disabled={Boolean(exporting)} onClick={() => void handleExport('pdf')}>
                <FileText className="h-4 w-4" /> PDF
              </Button>
              <Button size="sm" variant="accent" disabled={Boolean(exporting)} onClick={() => void handleExport('xlsx')}>
                <FileSpreadsheet className="h-4 w-4" /> XLSX
              </Button>
              <Button size="sm" variant="secondary" disabled={Boolean(exporting)} onClick={() => void handleExport('csv')}>
                <Download className="h-4 w-4" /> CSV
              </Button>
              <Button size="sm" variant="outline" disabled={Boolean(exporting)} onClick={() => void handleExport('json')}>
                <FileJson className="h-4 w-4" /> JSON
              </Button>
            </>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="p-3 grid grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="col-span-2 lg:col-span-1">
            <Select
              aria-label="Pilih jenis laporan"
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
            >
              {REPORT_CATALOG.map((r) => (
                <option key={r.type} value={r.type}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
          <Select
            aria-label="Periode laporan"
            value={period}
            onChange={(e) => setPeriod(e.target.value as DashboardPeriodPreset)}
          >
            <option value="all">Semua Periode</option>
            <option value="today">Hari Ini</option>
            <option value="week">7 Hari Terakhir</option>
            <option value="month">Bulan Ini</option>
          </Select>
          <Select aria-label="Filter proyek laporan" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="all">Semua Proyek</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <div className="col-span-2 lg:col-span-1">
            <Select aria-label="Filter anggota laporan" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
              <option value="all">Semua Anggota</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
            </Select>
          </div>
        </CardContent>
      </Card>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading || !report ? (
        <LoadingState message="Menyusun laporan dari data lokal..." />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            {report.summary.map((s, idx) => (
              <StatCard key={idx} label={s.label} value={s.value} tone={idx % 2 === 0 ? 'navy' : 'teal'} />
            ))}
          </div>

          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>{report.title}</CardTitle>
              <p className="text-xs text-muted-foreground leading-relaxed">{report.subtitle}</p>
            </CardHeader>
            <CardContent className="p-0">
              {report.rows.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-8 px-4">
                  Tidak ada baris data pada filter periode ini.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-muted/45 border-y border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {report.columns.map((c, idx) => (
                            <th
                              key={c.key}
                              className={`py-2.5 whitespace-nowrap ${
                                idx === 0
                                  ? 'pl-4 pr-3'
                                  : idx === report.columns.length - 1
                                    ? 'pl-2.5 pr-4'
                                    : 'px-2.5'
                              }`}
                            >
                              {c.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border tabular-nums">
                        {pagedRows.map((row, rIdx) => (
                          <tr key={rIdx} className="transition-colors hover:bg-muted/35">
                            {report.columns.map((c, idx) => (
                              <td
                                key={c.key}
                                className={`py-2.5 whitespace-nowrap ${
                                  idx === 0
                                    ? 'pl-4 pr-3 font-medium text-foreground'
                                    : idx === report.columns.length - 1
                                      ? 'pl-2.5 pr-4'
                                      : 'px-2.5 text-muted-foreground'
                                }`}
                              >
                                {String(row[c.key] ?? '-')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-4">
                    <PaginationBar
                      page={page}
                      pageSize={pageSize}
                      totalItems={report.rows.length}
                      onPageChange={setPage}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
};
