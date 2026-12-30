import { FolderKanban, Plus, Trash2, Users } from 'lucide-react';
import * as React from 'react';
import type { ProjectSummary } from '@/application/services/project.service';
import type { BusinessMember, ProjectStatus, Task } from '@/domain/entities/types';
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
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDate, formatRupiah } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

const PROJECT_STATUS_LABELS: Record<ProjectStatus, { label: string; variant: 'navy' | 'teal' | 'amber' | 'neutral' }> = {
  planned: { label: 'Direncanakan', variant: 'neutral' },
  active: { label: 'Aktif', variant: 'teal' },
  on_hold: { label: 'Ditunda', variant: 'amber' },
  completed: { label: 'Selesai', variant: 'navy' },
  archived: { label: 'Arsip', variant: 'neutral' },
};

export const ProjectsPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [projects, setProjects] = React.useState<ProjectSummary[]>([]);
  const [members, setMembers] = React.useState<BusinessMember[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ProjectSummary | null>(null);
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [targetDesc, setTargetDesc] = React.useState('');
  const [startDate, setStartDate] = React.useState('');
  const [endDate, setEndDate] = React.useState('');
  const [status, setStatus] = React.useState<ProjectStatus>('active');
  const [budget, setBudget] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [selectedMembers, setSelectedMembers] = React.useState<string[]>([]);

  const [selectedProjectTasks, setSelectedProjectTasks] = React.useState<{
    project: ProjectSummary;
    tasks: Task[];
  } | null>(null);
  const [quickTaskTitle, setQuickTaskTitle] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<ProjectSummary | null>(null);

  const canCreate = session ? hasPermission(session.role, 'project:create') : false;
  const canUpdate = session ? hasPermission(session.role, 'project:update') : false;
  const canDelete = session ? hasPermission(session.role, 'project:delete') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [projs, mems] = await Promise.all([
        container.projects.listProjects(ctx),
        container.team.listMembers(ctx),
      ]);
      setProjects(projs);
      setMembers(mems);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat proyek.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setTargetDesc('');
    setStartDate('');
    setEndDate('');
    setStatus('active');
    setBudget('');
    setNotes('');
    setSelectedMembers(session ? [session.memberId] : []);
    setModalOpen(true);
  };

  const openEdit = (p: ProjectSummary) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setTargetDesc(p.target_description);
    setStartDate(p.start_date?.slice(0, 10) ?? '');
    setEndDate(p.end_date?.slice(0, 10) ?? '');
    setStatus(p.status);
    setBudget(p.budget_idr !== null ? String(p.budget_idr) : '');
    setNotes(p.notes);
    setSelectedMembers(p.memberIds);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const budgetNum = budget.trim() === '' ? null : Math.round(Number(budget));
      if (editing) {
        await container.projects.updateProject(ctx, editing.id, {
          name,
          description,
          target_description: targetDesc,
          start_date: startDate || null,
          end_date: endDate || null,
          status,
          budget_idr: budgetNum,
          notes,
          member_ids: selectedMembers,
        });
        notify({ type: 'success', title: 'Proyek berhasil diperbarui' });
      } else {
        await container.projects.createProject(ctx, {
          name,
          description,
          target_description: targetDesc,
          start_date: startDate || null,
          end_date: endDate || null,
          status,
          budget_idr: budgetNum,
          notes,
          member_ids: selectedMembers,
        });
        notify({ type: 'success', title: 'Proyek baru dibuat' });
      }
      setModalOpen(false);
      bumpRevision();
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyimpan proyek',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const openProjectDetail = async (project: ProjectSummary) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const detail = await container.projects.getProjectDetails(ctx, project.id);
    setSelectedProjectTasks({
      project: { ...project, progress_percent: detail.project.progress_percent },
      tasks: detail.tasks,
    });
  };

  const handleAddQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !selectedProjectTasks || !quickTaskTitle.trim()) return;
    await container.tasks.createTask(ctx, {
      title: quickTaskTitle.trim(),
      project_id: selectedProjectTasks.project.id,
      assignee_member_id: ctx.memberId,
      priority: 'normal',
      status: 'todo',
    });
    setQuickTaskTitle('');
    bumpRevision();
    await openProjectDetail(selectedProjectTasks.project);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manajemen Proyek & Target"
        subtitle="Progres proyek dihitung otomatis berdasarkan rumus: (Tugas Selesai / Tugas Aktif Non-Batal) × 100%."
        actions={
          canCreate ? (
            <Button variant="accent" size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" /> Proyek Baru
            </Button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat proyek usaha..." />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" />}
          title="Belum ada proyek"
          description="Kelompokkan pekerjaan besar seperti promo musiman, pembukaan cabang, atau target bulanan dalam proyek."
          action={
            canCreate ? (
              <Button variant="accent" onClick={openCreate}>
                <Plus className="h-4 w-4" /> Buat Proyek Pertama
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {projects.map((p) => {
            const st = PROJECT_STATUS_LABELS[p.status];
            return (
              <Card key={p.id} className="flex flex-col transition-colors hover:border-foreground/15">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-[15px] leading-snug">{p.name}</CardTitle>
                    <Badge variant={st.variant}>{st.label}</Badge>
                  </div>
                  {p.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {p.description}
                    </p>
                  )}
                </CardHeader>
                <CardContent className="flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-3.5">
                    {p.target_description && (
                      <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs leading-relaxed">
                        <span className="font-semibold text-foreground">Target: </span>
                        <span className="text-muted-foreground">{p.target_description}</span>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-semibold tabular-nums">
                        <span className="text-foreground/90">
                          Progres ({p.taskStats.completed}/{p.taskStats.eligible} tugas)
                        </span>
                        <span className="text-[#137C66] dark:text-[#20A88A] font-bold">
                          {p.progress_percent}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full bg-[#137C66] dark:bg-[#20A88A] rounded-full transition-all duration-300"
                          style={{ width: `${p.progress_percent}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-muted-foreground tabular-nums">
                      <div>Mulai: <span className="text-foreground/85">{formatDate(p.start_date)}</span></div>
                      <div>Selesai: <span className="text-foreground/85">{formatDate(p.end_date)}</span></div>
                      <div className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 shrink-0" /> {p.memberIds.length} anggota
                      </div>
                      <div className="truncate">
                        Anggaran: <span className="text-foreground/85 font-medium">{p.budget_idr !== null ? formatRupiah(p.budget_idr) : '-'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
                    <Button size="sm" variant="secondary" onClick={() => void openProjectDetail(p)}>
                      Lihat Tugas ({p.taskStats.total})
                    </Button>
                    <div className="flex items-center gap-1">
                      {canUpdate && (
                        <Button size="sm" variant="outline" onClick={() => openEdit(p)}>
                          Ubah
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={`Hapus proyek ${p.name}`}
                          onClick={() => setDeleteTarget(p)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create/Edit Project Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? 'Ubah Proyek' : 'Buat Proyek Baru'}
      >
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
          <div>
            <Label htmlFor="proj-name">Nama Proyek *</Label>
            <Input id="proj-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="proj-desc">Deskripsi</Label>
            <Textarea id="proj-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="proj-target">Target Usaha</Label>
            <Input
              id="proj-target"
              value={targetDesc}
              onChange={(e) => setTargetDesc(e.target.value)}
              placeholder="Contoh: Naikkan penjualan paket lebaran 30%"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="proj-start">Tanggal Mulai</Label>
              <Input id="proj-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="proj-end">Target Selesai</Label>
              <Input id="proj-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="proj-status">Status</Label>
              <Select
                id="proj-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as ProjectStatus)}
              >
                {Object.entries(PROJECT_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="proj-budget">Anggaran Opsional (Rp)</Label>
              <Input
                id="proj-budget"
                type="number"
                min={0}
                step={1000}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="1500000"
              />
            </div>
          </div>
          <div>
            <Label>Anggota Proyek</Label>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => {
                const checked = selectedMembers.includes(m.id);
                return (
                  <label
                    key={m.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedMembers((prev) =>
                          checked ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                        )
                      }
                    />
                    {m.full_name}
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <Label htmlFor="proj-notes">Catatan Proyek</Label>
            <Textarea id="proj-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" variant="accent">
              Simpan Proyek
            </Button>
          </div>
        </form>
      </Modal>

      {/* Project Tasks Modal */}
      <Modal
        open={Boolean(selectedProjectTasks)}
        onOpenChange={(o) => {
          if (!o) setSelectedProjectTasks(null);
        }}
        title={selectedProjectTasks?.project.name ?? 'Daftar Tugas Proyek'}
        description={
          selectedProjectTasks
            ? `Progres saat ini: ${selectedProjectTasks.project.progress_percent}%`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {selectedProjectTasks && (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleAddQuickTask(e)} className="flex gap-2">
              <Input
                value={quickTaskTitle}
                onChange={(e) => setQuickTaskTitle(e.target.value)}
                placeholder="Tambah tugas cepat ke proyek ini..."
              />
              <Button type="submit" size="sm" variant="accent">
                Tambah
              </Button>
            </form>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {selectedProjectTasks.tasks.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  Belum ada tugas dalam proyek ini.
                </p>
              ) : (
                selectedProjectTasks.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-xs"
                  >
                    <span className={t.status === 'completed' ? 'line-through text-muted-foreground' : 'font-semibold'}>
                      {t.title}
                    </span>
                    <Button
                      size="sm"
                      variant={t.status === 'completed' ? 'outline' : 'secondary'}
                      onClick={async () => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        await container.tasks.changeStatus(
                          ctx,
                          t.id,
                          t.status === 'completed' ? 'todo' : 'completed',
                        );
                        bumpRevision();
                        await openProjectDetail(selectedProjectTasks.project);
                      }}
                    >
                      {t.status === 'completed' ? 'Buka Lagi' : 'Selesaikan'}
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="Hapus Proyek?"
        description={`Proyek "${deleteTarget?.name ?? ''}" akan diarsipkan secara aman.`}
        confirmLabel="Ya, Hapus"
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !deleteTarget) return;
          await container.projects.softDeleteProject(ctx, deleteTarget.id);
          bumpRevision();
          notify({ type: 'success', title: 'Proyek dihapus secara aman' });
        }}
      />
    </div>
  );
};
