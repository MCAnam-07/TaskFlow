import { FlaskConical, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import * as React from 'react';
import type { FullAutomationRule } from '@/application/services/automation.service';
import { DEFAULT_AUTOMATION_TEMPLATES } from '@/domain/constants/templates';
import type {
  AutomationActionType,
  AutomationConditionField,
  AutomationConditionOperator,
  AutomationLog,
  AutomationTriggerType,
} from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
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
  Switch,
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

const TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  task_created: 'Tugas dibuat',
  task_completed: 'Tugas selesai',
  task_overdue: 'Tugas terlambat',
  deadline_approaching: 'Tenggat mendekat',
  project_created: 'Proyek dibuat',
  project_deadline_approaching: 'Tenggat proyek mendekat',
  stock_below_minimum: 'Stok di bawah minimum',
  new_order_created: 'Pesanan baru dibuat',
  purchase_received: 'Barang pembelian diterima',
  expense_recorded: 'Pengeluaran dicatat',
  scheduled_event: 'Jadwal berkala (Scheduler)',
};

const ACTION_LABELS: Record<AutomationActionType, string> = {
  create_task: 'Buat Tugas',
  update_task: 'Perbarui Tugas',
  assign_task: 'Tugaskan Anggota',
  create_reminder: 'Buat Pengingat',
  create_notification: 'Kirim Notifikasi Lokal',
  create_follow_up: 'Buat Follow-up Pelanggan',
  update_status: 'Ubah Status',
  create_restock_task: 'Buat Tugas Restock',
  generate_local_report: 'Buat Laporan Lokal',
};

const CONDITION_FIELDS: { value: AutomationConditionField; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'priority', label: 'Prioritas' },
  { value: 'date', label: 'Tanggal' },
  { value: 'category', label: 'Kategori' },
  { value: 'assignee_id', label: 'Penanggung Jawab' },
  { value: 'stock_value', label: 'Nilai Stok' },
  { value: 'transaction_amount', label: 'Nilai Transaksi (Rp)' },
  { value: 'business_id', label: 'Business ID' },
];

export const AutomationPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

  const [tab, setTab] = React.useState<'rules' | 'templates' | 'logs'>('rules');
  const [rules, setRules] = React.useState<FullAutomationRule[]>([]);
  const [logs, setLogs] = React.useState<AutomationLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Rule Builder Modal
  const [builderOpen, setBuilderOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [triggerType, setTriggerType] = React.useState<AutomationTriggerType>('new_order_created');
  const [hasCondition, setHasCondition] = React.useState(false);
  const [condField, setCondField] = React.useState<AutomationConditionField>('priority');
  const [condOp, setCondOp] = React.useState<AutomationConditionOperator>('equals');
  const [condVal, setCondVal] = React.useState('high');
  const [actionType, setActionType] = React.useState<AutomationActionType>('create_task');
  const [actionTitleTemplate, setActionTitleTemplate] = React.useState('Tindak lanjut: {{title}}');
  const [maxRetries, setMaxRetries] = React.useState(2);

  const [deleteTarget, setDeleteTarget] = React.useState<FullAutomationRule | null>(null);
  const canManage = session ? hasPermission(session.role, 'automation:manage') : false;
  const canExecute = session ? hasPermission(session.role, 'automation:execute') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [rList, lList] = await Promise.all([
        container.automation.listRules(ctx),
        container.automation.listLogs(ctx, 100),
      ]);
      setRules(rList);
      setLogs(lList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat otomatisasi.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.automation.createRule(ctx, {
        name,
        description,
        is_active: true,
        max_retries: Number(maxRetries),
        triggers: [{ trigger_type: triggerType }],
        conditions: hasCondition
          ? [{ field: condField, operator: condOp, expected_value: condVal }]
          : [],
        actions: [
          {
            action_type: actionType,
            config: {
              titleTemplate: actionTitleTemplate,
              bodyTemplate: actionTitleTemplate,
              messageTemplate: actionTitleTemplate,
            },
          },
        ],
      });
      setBuilderOpen(false);
      setName('');
      setDescription('');
      bumpRevision();
      notify({ type: 'success', title: 'Aturan otomatisasi baru berhasil dibuat' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Validasi aturan gagal',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleManualTest = async (rule: FullAutomationRule, dryRun: boolean) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const samplePayload: Record<string, unknown> = {
        title: 'Sampel Uji Otomatisasi',
        priority: 'high',
        status: 'todo',
        productName: 'Produk Contoh',
        currentQty: 2,
        minStockQty: 5,
        unit: 'pcs',
        orderNumber: 'SO-TEST-001',
        customerName: 'Pelanggan Uji',
        transaction_amount: 500_000,
        stock_value: 2,
      };
      const res = await container.automation.testRuleManually(ctx, rule.rule.id, samplePayload, dryRun);
      bumpRevision();
      notify({
        type: res.status === 'failed' ? 'error' : 'success',
        title: dryRun ? `Simulasi (${res.status})` : `Eksekusi (${res.status})`,
        description: res.actionsExecuted.join(' • ') || res.errorMessage || 'Lihat Riwayat Eksekusi.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menguji aturan',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleRunScheduler = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const summary = await container.automation.runScheduledChecks(ctx);
    bumpRevision();
    notify({
      type: 'info',
      title: 'Pemeriksaan jadwal lokal selesai',
      description: `Terlambat: ${summary.overdueTriggered}, Mendekat: ${summary.approachingTriggered}, Terjadwal: ${summary.scheduledRulesTriggered}, Pengingat: ${summary.remindersTriggered}.`,
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Automation Center (Rule Engine Lokal)"
        subtitle="Otomatiskan tugas restock, persiapan pesanan, follow-up, dan pengingat 100% lokal dengan proteksi duplikasi & infinite loop."
        actions={
          <>
            {canExecute && (
              <Button size="sm" variant="secondary" onClick={() => void handleRunScheduler()}>
                <RefreshCw className="h-4 w-4" /> Jalankan Cek Jadwal
              </Button>
            )}
            {canManage && (
              <Button size="sm" variant="accent" onClick={() => setBuilderOpen(true)}>
                <Plus className="h-4 w-4" /> Buat Aturan Baru
              </Button>
            )}
          </>
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
        {(
          [
            { key: 'rules', label: `Aturan Aktif & Tersimpan (${rules.length})` },
            { key: 'templates', label: '7 Template UMKM' },
            { key: 'logs', label: `Riwayat Eksekusi (${logs.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === t.key
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat rule engine lokal..." />
      ) : tab === 'rules' ? (
        rules.length === 0 ? (
          <EmptyState
            icon={<Zap className="h-6 w-6" />}
            title="Belum ada aturan otomatisasi"
            description="Pilih salah satu dari 7 template UMKM atau buat aturan otomatisasi khusus."
            action={
              canManage ? (
                <Button variant="accent" onClick={() => setTab('templates')}>
                  Lihat Template UMKM
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {rules.map((r) => (
              <Card
                key={r.rule.id}
                className={`transition-colors ${
                  r.rule.is_active
                    ? 'hover:border-foreground/15'
                    : 'bg-card/75 opacity-85 hover:opacity-100'
                }`}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <span
                          className={`h-6 w-6 rounded-md inline-flex items-center justify-center shrink-0 ${
                            r.rule.is_active
                              ? 'bg-[#DFF5EF] text-[#137C66] dark:bg-[#123D35] dark:text-[#6EE7CB]'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">{r.rule.name}</span>
                      </CardTitle>
                      <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                        {r.rule.description}
                      </p>
                    </div>
                    {canManage && (
                      <Switch
                        checked={r.rule.is_active}
                        ariaLabel={`Aktifkan aturan ${r.rule.name}`}
                        onCheckedChange={async (checked) => {
                          const ctx = getAuthContext();
                          if (!container || !ctx) return;
                          try {
                            await container.automation.toggleRuleActive(ctx, r.rule.id, checked);
                            bumpRevision();
                          } catch (err) {
                            notify({
                              type: 'error',
                              title: 'Gagal mengubah status aturan',
                              description: err instanceof Error ? err.message : undefined,
                            });
                          }
                        }}
                      />
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {r.triggers.map((tr) => (
                      <Badge key={tr.id} variant="navy">
                        Trigger: {TRIGGER_LABELS[tr.trigger_type]}
                      </Badge>
                    ))}
                    {r.conditions.map((c) => (
                      <Badge key={c.id} variant="amber">
                        Jika {c.field} {c.operator} {c.expected_value}
                      </Badge>
                    ))}
                    {r.actions.map((a) => (
                      <Badge key={a.id} variant="teal">
                        Aksi: {ACTION_LABELS[a.action_type]}
                      </Badge>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>
                      Dijalankan: <strong className="text-foreground">{r.rule.execution_count}x</strong> • Maks retry: {r.rule.max_retries}
                    </span>
                    <span>
                      Terakhir: {r.rule.last_executed_at ? formatDateTime(r.rule.last_executed_at, tz) : 'Belum pernah'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-border">
                    <div className="flex gap-1.5">
                      {canExecute && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleManualTest(r, true)}
                          >
                            <FlaskConical className="h-3.5 w-3.5" /> Uji Simulasi
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleManualTest(r, false)}
                          >
                            <Play className="h-3.5 w-3.5" /> Jalankan Uji
                          </Button>
                        </>
                      )}
                    </div>
                    {canManage && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Hapus aturan ${r.rule.name}`}
                        onClick={() => setDeleteTarget(r)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : tab === 'templates' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {DEFAULT_AUTOMATION_TEMPLATES.map((tpl) => (
            <Card key={tpl.templateKey} className="flex flex-col justify-between transition-colors hover:border-foreground/15">
              <CardHeader>
                <CardTitle className="text-sm">{tpl.name}</CardTitle>
                <p className="text-xs text-muted-foreground leading-relaxed">{tpl.description}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="navy">{TRIGGER_LABELS[tpl.triggerType]}</Badge>
                  {tpl.actions.map((a, i) => (
                    <Badge key={i} variant="teal">
                      {ACTION_LABELS[a.actionType]}
                    </Badge>
                  ))}
                </div>
                {canManage && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    onClick={async () => {
                      const ctx = getAuthContext();
                      if (!container || !ctx) return;
                      try {
                        await container.automation.createRuleFromTemplate(ctx, tpl.templateKey);
                        bumpRevision();
                        notify({ type: 'success', title: `Template "${tpl.name}" ditambahkan` });
                        setTab('rules');
                      } catch (err) {
                        notify({
                          type: 'error',
                          title: 'Gagal memasang template',
                          description: err instanceof Error ? err.message : undefined,
                        });
                      }
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> Pasang Template Ini
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            {logs.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                Belum ada riwayat eksekusi otomatisasi.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/45 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Waktu</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">Aturan</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">Trigger</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-2.5 whitespace-nowrap">Percobaan</th>
                      <th className="py-2.5 pl-2.5 pr-4 whitespace-nowrap">Ringkasan Hasil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {logs.map((l) => (
                      <tr key={l.id} className="transition-colors hover:bg-muted/35">
                        <td className="py-2.5 pl-4 pr-3 whitespace-nowrap text-muted-foreground">
                          {formatDateTime(l.executed_at, tz)}
                        </td>
                        <td className="py-2.5 px-2.5 font-semibold text-foreground">{l.rule_name}</td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">{TRIGGER_LABELS[l.trigger_type] ?? l.trigger_type}</td>
                        <td className="py-2.5 px-2.5">
                          <Badge
                            variant={
                              l.status === 'success'
                                ? 'teal'
                                : l.status === 'failed' || l.status === 'loop_blocked'
                                  ? 'destructive'
                                  : l.status === 'dry_run'
                                    ? 'blue'
                                    : 'neutral'
                            }
                          >
                            {l.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-2.5">{l.attempts}</td>
                        <td className="py-2.5 pl-2.5 pr-4 text-muted-foreground max-w-md truncate">
                          {l.error_message || l.result_summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Custom Rule Builder Modal */}
      <Modal
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        title="Buat Aturan Otomatisasi Baru"
        description="Konfigurasikan Trigger, Kondisi opsional, dan Aksi lokal."
      >
        <form onSubmit={(e) => void handleCreateRule(e)} className="space-y-3.5">
          <div>
            <Label htmlFor="auto-name">Nama Aturan *</Label>
            <Input id="auto-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="auto-desc">Deskripsi</Label>
            <Textarea id="auto-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="auto-trigger">Ketika (Trigger)</Label>
            <Select
              id="auto-trigger"
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as AutomationTriggerType)}
            >
              {Object.entries(TRIGGER_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>

          <div className="rounded-lg border border-border p-3 space-y-2.5 bg-muted/30">
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={hasCondition}
                onChange={(e) => setHasCondition(e.target.checked)}
              />
              Tambahkan Kondisi Filter (Opsional)
            </label>
            {hasCondition && (
              <div className="grid grid-cols-3 gap-2">
                <Select
                  value={condField}
                  onChange={(e) => setCondField(e.target.value as AutomationConditionField)}
                >
                  {CONDITION_FIELDS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </Select>
                <Select
                  value={condOp}
                  onChange={(e) => setCondOp(e.target.value as AutomationConditionOperator)}
                >
                  <option value="equals">Sama dengan</option>
                  <option value="not_equals">Tidak sama</option>
                  <option value="gte">&gt;=</option>
                  <option value="lte">&lt;=</option>
                  <option value="contains">Mengandung</option>
                  <option value="in">Termasuk (koma)</option>
                </Select>
                <Input value={condVal} onChange={(e) => setCondVal(e.target.value)} placeholder="Nilai" />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="auto-action">Maka Jalankan (Aksi)</Label>
              <Select
                id="auto-action"
                value={actionType}
                onChange={(e) => setActionType(e.target.value as AutomationActionType)}
              >
                {Object.entries(ACTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="auto-retries">Maks. Retry (0–3)</Label>
              <Input
                id="auto-retries"
                type="number"
                min={0}
                max={3}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="auto-tpl">Template Judul/Pesan Aksi</Label>
            <Input
              id="auto-tpl"
              value={actionTitleTemplate}
              onChange={(e) => setActionTitleTemplate(e.target.value)}
              placeholder="Gunakan {{title}}, {{orderNumber}}, {{productName}}"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setBuilderOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Aturan</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="Hapus Aturan Otomatisasi?"
        description={`Aturan "${deleteTarget?.rule.name ?? ''}" akan dinonaktifkan dan dihapus.`}
        confirmLabel="Ya, Hapus"
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !deleteTarget) return;
          await container.automation.deleteRule(ctx, deleteTarget.rule.id);
          bumpRevision();
          notify({ type: 'success', title: 'Aturan otomatisasi dihapus' });
        }}
      />
    </div>
  );
};
