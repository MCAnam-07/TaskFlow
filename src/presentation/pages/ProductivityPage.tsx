import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CheckCircle2,
  CheckSquare,
  Columns3,
  Download,
  List,
  MessageSquare,
  Paperclip,
  Plus,
  Repeat,
  Search,
  Tag,
  Trash2,
  UserCheck,
} from 'lucide-react';
import * as React from 'react';
import type { TaskDetailBundle } from '@/application/services/task.service';
import type {
  BusinessMember,
  Project,
  RecurrenceFrequency,
  Task,
  TaskLabel,
  TaskPriority,
  TaskStatus,
} from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import { isTaskOverdue } from '@/domain/services/domain-calculators';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  LoadingState,
  PageHeader,
  PaginationBar,
} from '@/presentation/components/ui/feedback';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Modal,
  Select,
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDate, formatDateTime, toDateInputValue } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

type ViewMode = 'list' | 'kanban' | 'calendar' | 'my_tasks' | 'overdue';

const STATUS_META: Record<TaskStatus, { label: string; badge: 'neutral' | 'blue' | 'amber' | 'teal' | 'destructive' | 'navy' }> = {
  backlog: { label: 'Backlog', badge: 'neutral' },
  todo: { label: 'Akan Dikerjakan', badge: 'navy' },
  in_progress: { label: 'Dikerjakan', badge: 'blue' },
  review: { label: 'Tinjauan', badge: 'amber' },
  completed: { label: 'Selesai', badge: 'teal' },
  cancelled: { label: 'Dibatalkan', badge: 'destructive' },
};

const PRIORITY_META: Record<TaskPriority, { label: string; badge: 'neutral' | 'blue' | 'amber' | 'destructive' }> = {
  low: { label: 'Rendah', badge: 'neutral' },
  normal: { label: 'Normal', badge: 'blue' },
  high: { label: 'Tinggi', badge: 'amber' },
  urgent: { label: 'Mendesak', badge: 'destructive' },
};

const KANBAN_STATUSES: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'review', 'completed'];

export const ProductivityPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

  const [view, setView] = React.useState<ViewMode>('list');
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<TaskStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = React.useState<TaskPriority | 'all'>('all');
  const [projectFilter, setProjectFilter] = React.useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = React.useState<string>('all');
  const [page, setPage] = React.useState(1);

  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [members, setMembers] = React.useState<BusinessMember[]>([]);
  const [labels, setLabels] = React.useState<TaskLabel[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Create / Edit Modal
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingTask, setEditingTask] = React.useState<Task | null>(null);
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [priority, setPriority] = React.useState<TaskPriority>('normal');
  const [status, setStatus] = React.useState<TaskStatus>('todo');
  const [assigneeId, setAssigneeId] = React.useState('');
  const [projectId, setProjectId] = React.useState('');
  const [dueDate, setDueDate] = React.useState('');
  const [selectedLabels, setSelectedLabels] = React.useState<string[]>([]);
  const [isRecurring, setIsRecurring] = React.useState(false);
  const [recFreq, setRecFreq] = React.useState<RecurrenceFrequency>('weekly');
  const [recInterval, setRecInterval] = React.useState(1);

  // Detail Modal
  const [detailBundle, setDetailBundle] = React.useState<TaskDetailBundle | null>(null);
  const [newChecklistTitle, setNewChecklistTitle] = React.useState('');
  const [newComment, setNewComment] = React.useState('');

  // Labels Modal & Delete Confirm
  const [labelModalOpen, setLabelModalOpen] = React.useState(false);
  const [newLabelName, setNewLabelName] = React.useState('');
  const [newLabelColor, setNewLabelColor] = React.useState('#20A88A');
  const [deleteTarget, setDeleteTarget] = React.useState<Task | null>(null);

  const canCreate = session ? hasPermission(session.role, 'task:create') : false;
  const canUpdate = session ? hasPermission(session.role, 'task:update') : false;
  const canDelete = session ? hasPermission(session.role, 'task:delete') : false;
  const canAssign = session ? hasPermission(session.role, 'task:assign') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [tList, pList, mList, lList] = await Promise.all([
        container.tasks.listTasks(ctx, {
          search,
          status: statusFilter,
          priority: priorityFilter,
          projectId: projectFilter,
          assigneeMemberId: assigneeFilter,
          myTasksOnly: view === 'my_tasks',
          overdueOnly: view === 'overdue',
        }),
        container.projects.listProjects(ctx),
        container.team.listMembers(ctx),
        container.tasks.listLabels(ctx),
      ]);
      setTasks(tList);
      setProjects(pList);
      setMembers(mList);
      setLabels(lList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat daftar tugas.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, search, statusFilter, priorityFilter, projectFilter, assigneeFilter, view]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const openCreateModal = () => {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setPriority('normal');
    setStatus('todo');
    setAssigneeId(session?.memberId ?? '');
    setProjectId('');
    setDueDate('');
    setSelectedLabels([]);
    setIsRecurring(false);
    setRecFreq('weekly');
    setRecInterval(1);
    setFormOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setPriority(task.priority);
    setStatus(task.status);
    setAssigneeId(task.assignee_member_id ?? '');
    setProjectId(task.project_id ?? '');
    setDueDate(toDateInputValue(task.due_date));
    setSelectedLabels(task.label_ids);
    setIsRecurring(Boolean(task.recurring_schedule_id));
    setFormOpen(true);
  };

  const openTaskDetails = async (taskId: string) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const bundle = await container.tasks.getTaskDetails(ctx, taskId);
      setDetailBundle(bundle);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal memuat detail tugas',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const dueIso = dueDate ? new Date(`${dueDate}T17:00:00`).toISOString() : null;
      if (editingTask) {
        await container.tasks.updateTask(ctx, editingTask.id, {
          title,
          description,
          priority,
          status,
          assignee_member_id: canAssign ? assigneeId || null : editingTask.assignee_member_id,
          project_id: projectId || null,
          due_date: dueIso,
          label_ids: selectedLabels,
        });
        notify({ type: 'success', title: 'Tugas diperbarui' });
      } else {
        await container.tasks.createTask(ctx, {
          title,
          description,
          priority,
          status,
          assignee_member_id: canAssign ? assigneeId || null : ctx.memberId,
          project_id: projectId || null,
          due_date: dueIso,
          label_ids: selectedLabels,
          recurrence: isRecurring
            ? { frequency: recFreq, interval_value: Number(recInterval) || 1, end_date: null }
            : null,
        });
        notify({ type: 'success', title: 'Tugas baru berhasil dibuat' });
      }
      setFormOpen(false);
      bumpRevision();
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyimpan tugas',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleQuickStatus = async (task: Task, nextStatus: TaskStatus) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.tasks.changeStatus(ctx, task.id, nextStatus);
      bumpRevision();
      if (detailBundle?.task.id === task.id) {
        await openTaskDetails(task.id);
      }
      notify({
        type: 'success',
        title: nextStatus === 'completed' ? 'Tugas ditandai selesai' : 'Status tugas diubah',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal mengubah status',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !detailBundle || !newChecklistTitle.trim()) return;
    await container.tasks.addChecklistItem(ctx, detailBundle.task.id, newChecklistTitle);
    setNewChecklistTitle('');
    await openTaskDetails(detailBundle.task.id);
  };

  const handleToggleChecklist = async (checklistId: string) => {
    const ctx = getAuthContext();
    if (!container || !ctx || !detailBundle) return;
    await container.tasks.toggleChecklistItem(ctx, checklistId);
    await openTaskDetails(detailBundle.task.id);
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !detailBundle || !newComment.trim()) return;
    await container.tasks.addComment(ctx, detailBundle.task.id, newComment);
    setNewComment('');
    await openTaskDetails(detailBundle.task.id);
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const ctx = getAuthContext();
    if (!file || !container || !ctx || !detailBundle) return;
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const resultStr = String(reader.result ?? '');
        const base64 = resultStr.includes(',') ? resultStr.split(',')[1] : resultStr;
        try {
          await container.tasks.addAttachment(ctx, detailBundle.task.id, {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            fileSize: file.size,
            dataBase64: base64,
          });
          notify({ type: 'success', title: `Lampiran "${file.name}" disimpan secara lokal` });
          await openTaskDetails(detailBundle.task.id);
        } catch (err) {
          notify({
            type: 'error',
            title: 'Lampiran ditolak',
            description: err instanceof Error ? err.message : undefined,
          });
        }
      };
      reader.readAsDataURL(file);
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !newLabelName.trim()) return;
    await container.tasks.createLabel(ctx, newLabelName, newLabelColor);
    setNewLabelName('');
    bumpRevision();
    notify({ type: 'success', title: 'Label tugas ditambahkan' });
  };

  const memberMap = new Map(members.map((m) => [m.id, m.full_name]));
  const projectMap = new Map(projects.map((p) => [p.id, p.name]));
  const labelMap = new Map(labels.map((l) => [l.id, l]));

  const pageSize = 12;
  const pagedTasks = tasks.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pusat Produktivitas"
        subtitle="Atur tugas harian, papan Kanban, checklist, lampiran lokal, dan tugas berulang tim UMKM Anda."
        actions={
          <>
            {canCreate && (
              <Button variant="outline" size="sm" onClick={() => setLabelModalOpen(true)}>
                <Tag className="h-4 w-4" /> Kelola Label
              </Button>
            )}
            {canCreate && (
              <Button variant="accent" size="sm" onClick={openCreateModal} data-testid="btn-new-task">
                <Plus className="h-4 w-4" /> Tambah Tugas
              </Button>
            )}
          </>
        }
      />

      {/* View Switcher Tabs & Count */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
          {(
            [
              { key: 'list', label: 'Daftar', icon: List },
              { key: 'kanban', label: 'Kanban', icon: Columns3 },
              { key: 'calendar', label: 'Kalender Tugas', icon: CalendarIcon },
              { key: 'my_tasks', label: 'Tugas Saya', icon: UserCheck },
              { key: 'overdue', label: 'Terlambat', icon: AlertTriangle },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = view === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setView(tab.key);
                  setPage(1);
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {tab.label}
              </button>
            );
          })}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {tasks.length} tugas ditemukan
        </span>
      </div>

      {/* Search & Filter Controls */}
      <Card>
        <CardContent className="p-3 grid grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative col-span-2">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              className="pl-9"
              placeholder="Cari judul atau deskripsi tugas..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            aria-label="Filter status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | 'all')}
          >
            <option value="all">Semua Status</option>
            {Object.entries(STATUS_META).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter prioritas"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
          >
            <option value="all">Semua Prioritas</option>
            {Object.entries(PRIORITY_META).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter proyek"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
          >
            <option value="all">Semua Proyek</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter penanggung jawab"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
          >
            <option value="all">Semua Anggota</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name}
              </option>
            ))}
          </Select>
        </CardContent>
      </Card>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat tugas usaha..." />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-6 w-6" />}
          title="Belum ada tugas yang cocok"
          description="Buat tugas baru atau ubah filter pencarian untuk melihat daftar pekerjaan tim."
          action={
            canCreate ? (
              <Button variant="accent" onClick={openCreateModal}>
                <Plus className="h-4 w-4" /> Buat Tugas Pertama
              </Button>
            ) : undefined
          }
        />
      ) : view === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 overflow-x-auto pb-2">
          {KANBAN_STATUSES.map((colStatus) => {
            const colTasks = tasks.filter((t) => t.status === colStatus);
            const dotColor =
              colStatus === 'backlog'
                ? 'bg-slate-400'
                : colStatus === 'todo'
                  ? 'bg-[#16324F] dark:bg-sky-400'
                  : colStatus === 'in_progress'
                    ? 'bg-blue-500'
                    : colStatus === 'review'
                      ? 'bg-[#F4B942]'
                      : 'bg-[#20A88A]';
            return (
              <div
                key={colStatus}
                className="rounded-xl border border-border bg-muted/35 dark:bg-muted/25 p-3 flex flex-col gap-2.5 min-h-[340px]"
              >
                <div className="flex items-center justify-between pb-2.5 border-b border-border/80">
                  <span className="flex items-center gap-2 text-xs font-bold text-foreground">
                    <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                    {STATUS_META[colStatus].label}
                  </span>
                  <Badge variant={STATUS_META[colStatus].badge} className="tabular-nums">
                    {colTasks.length}
                  </Badge>
                </div>
                {colTasks.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center py-8">
                    <p className="text-[11px] text-muted-foreground/80">Belum ada tugas</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {colTasks.map((task) => {
                      const overdue = isTaskOverdue(task);
                      return (
                        <div
                          key={task.id}
                          className="rounded-xl border border-border bg-card p-3 shadow-[var(--shadow-card)] transition-colors hover:border-foreground/20 space-y-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => void openTaskDetails(task.id)}
                            className="text-left text-xs font-bold text-foreground hover:text-[#137C66] dark:hover:text-[#20A88A] leading-snug cursor-pointer block w-full"
                          >
                            {task.title}
                          </button>
                          <div className="flex flex-wrap gap-1">
                            <Badge variant={PRIORITY_META[task.priority].badge}>
                              {PRIORITY_META[task.priority].label}
                            </Badge>
                            {task.recurring_schedule_id && (
                              <Badge variant="teal">
                                <Repeat className="h-3 w-3" /> Berulang
                              </Badge>
                            )}
                            {overdue && <Badge variant="destructive">Terlambat</Badge>}
                          </div>
                          <div className="text-[11px] text-muted-foreground flex items-center justify-between gap-2 pt-0.5">
                            <span className="truncate">
                              {task.assignee_member_id ? memberMap.get(task.assignee_member_id) : 'Belum ditugaskan'}
                            </span>
                            <span className={`tabular-nums shrink-0 ${overdue ? 'text-destructive font-semibold' : ''}`}>
                              {task.due_date ? formatDate(task.due_date, tz) : '-'}
                            </span>
                          </div>
                          {canUpdate && (
                            <Select
                              aria-label={`Pindah status ${task.title}`}
                              value={task.status}
                              onChange={(e) => void handleQuickStatus(task, e.target.value as TaskStatus)}
                              className="h-8 sm:h-7 text-[11px]"
                            >
                              {Object.entries(STATUS_META).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v.label}
                                </option>
                              ))}
                            </Select>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : view === 'calendar' ? (
        <Card>
          <CardContent className="p-4 space-y-3">
            <h3 className="text-sm font-bold text-foreground">Daftar Tenggat Tugas Berurutan</h3>
            <div className="divide-y divide-border">
              {tasks
                .filter((t) => t.due_date)
                .sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))
                .map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3 first:pt-1 last:pb-0"
                  >
                    <div>
                      <button
                        type="button"
                        onClick={() => void openTaskDetails(t.id)}
                        className="text-sm font-bold text-foreground hover:text-[#137C66] dark:hover:text-[#20A88A] cursor-pointer text-left"
                      >
                        {t.title}
                      </button>
                      <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                        Tenggat: {formatDate(t.due_date, tz)} • PJ:{' '}
                        {t.assignee_member_id ? memberMap.get(t.assignee_member_id) : '-'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={PRIORITY_META[t.priority].badge}>
                        {PRIORITY_META[t.priority].label}
                      </Badge>
                      <Badge variant={STATUS_META[t.status].badge}>
                        {STATUS_META[t.status].label}
                      </Badge>
                    </div>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-muted/45 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="py-2.5 pl-4 pr-3 min-w-[220px]">Tugas</th>
                    <th className="py-2.5 px-2.5">Prioritas</th>
                    <th className="py-2.5 px-2.5">Status</th>
                    <th className="py-2.5 px-2.5">Penanggung Jawab</th>
                    <th className="py-2.5 px-2.5">Tenggat</th>
                    <th className="py-2.5 pl-2.5 pr-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {pagedTasks.map((task) => {
                    const overdue = isTaskOverdue(task);
                    return (
                      <tr key={task.id} className="transition-colors hover:bg-muted/35">
                        <td className="py-3 pl-4 pr-3 min-w-[220px] max-w-md">
                          <div className="flex items-start gap-2.5">
                            {canUpdate && (
                              <button
                                type="button"
                                aria-label={`Tandai selesai ${task.title}`}
                                onClick={() =>
                                  void handleQuickStatus(
                                    task,
                                    task.status === 'completed' ? 'todo' : 'completed',
                                  )
                                }
                                className={`mt-0.5 transition-colors cursor-pointer ${
                                  task.status === 'completed'
                                    ? 'text-[#137C66] dark:text-[#20A88A]'
                                    : 'text-muted-foreground hover:text-[#137C66] dark:hover:text-[#20A88A]'
                                }`}
                              >
                                <CheckCircle2 className="h-4 w-4" />
                              </button>
                            )}
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => void openTaskDetails(task.id)}
                                className={`font-semibold text-left hover:text-[#137C66] dark:hover:text-[#20A88A] transition-colors cursor-pointer leading-snug ${
                                  task.status === 'completed'
                                    ? 'line-through text-muted-foreground'
                                    : 'text-foreground'
                                }`}
                              >
                                {task.title}
                              </button>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                {task.project_id && (
                                  <span className="text-[11px] text-muted-foreground">
                                    Proyek: {projectMap.get(task.project_id)}
                                  </span>
                                )}
                                {task.recurring_schedule_id && (
                                  <Badge variant="teal">
                                    <Repeat className="h-3 w-3" /> Berulang
                                  </Badge>
                                )}
                                {task.label_ids.map((lid) => {
                                  const lbl = labelMap.get(lid);
                                  if (!lbl) return null;
                                  return (
                                    <span
                                      key={lid}
                                      className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                                      style={{ backgroundColor: lbl.color }}
                                    >
                                      {lbl.name}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-2.5">
                          <Badge variant={PRIORITY_META[task.priority].badge}>
                            {PRIORITY_META[task.priority].label}
                          </Badge>
                        </td>
                        <td className="py-3 px-2.5">
                          {canUpdate ? (
                            <Select
                              aria-label={`Ubah status ${task.title}`}
                              value={task.status}
                              onChange={(e) => void handleQuickStatus(task, e.target.value as TaskStatus)}
                              className="h-8 text-xs w-36"
                            >
                              {Object.entries(STATUS_META).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v.label}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <Badge variant={STATUS_META[task.status].badge}>
                              {STATUS_META[task.status].label}
                            </Badge>
                          )}
                        </td>
                        <td className="py-3 px-2.5 text-xs text-muted-foreground whitespace-nowrap">
                          {task.assignee_member_id ? memberMap.get(task.assignee_member_id) : '-'}
                        </td>
                        <td className="py-3 px-2.5 text-xs whitespace-nowrap tabular-nums">
                          <span className={overdue ? 'text-destructive font-bold' : 'text-muted-foreground'}>
                            {formatDate(task.due_date, tz)}
                          </span>
                        </td>
                        <td className="py-3 pl-2.5 pr-4 text-right whitespace-nowrap space-x-1">
                          <Button size="sm" variant="ghost" onClick={() => void openTaskDetails(task.id)}>
                            Detail
                          </Button>
                          {canUpdate && (
                            <Button size="sm" variant="outline" onClick={() => openEditModal(task)}>
                              Ubah
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Hapus tugas ${task.title}`}
                              onClick={() => setDeleteTarget(task)}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-4 pb-4">
              <PaginationBar
                page={page}
                pageSize={pageSize}
                totalItems={tasks.length}
                onPageChange={setPage}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Create / Edit Task Modal */}
      <Modal
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editingTask ? 'Ubah Tugas' : 'Tambah Tugas Baru'}
        description="Simpan pekerjaan langsung ke database lokal usaha."
      >
        <form onSubmit={(e) => void handleSaveTask(e)} className="space-y-3.5">
          <div>
            <Label htmlFor="task-title">Judul Tugas *</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Siapkan paket pesanan catering 50 box"
              required
            />
          </div>
          <div>
            <Label htmlFor="task-desc">Deskripsi</Label>
            <Textarea
              id="task-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detail instruksi kerja..."
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="task-priority">Prioritas</Label>
              <Select
                id="task-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
              >
                <option value="low">Rendah</option>
                <option value="normal">Normal</option>
                <option value="high">Tinggi</option>
                <option value="urgent">Mendesak</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="task-status">Status</Label>
              <Select
                id="task-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
              >
                {Object.entries(STATUS_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="task-assignee">Penanggung Jawab</Label>
              <Select
                id="task-assignee"
                value={assigneeId}
                disabled={!canAssign}
                onChange={(e) => setAssigneeId(e.target.value)}
              >
                <option value="">Belum ditugaskan</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="task-project">Proyek Terkait</Label>
              <Select
                id="task-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">Tanpa Proyek</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <Label htmlFor="task-due">Tenggat Waktu</Label>
            <Input
              id="task-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          {labels.length > 0 && (
            <div>
              <Label>Label</Label>
              <div className="flex flex-wrap gap-1.5">
                {labels.map((lbl) => {
                  const chosen = selectedLabels.includes(lbl.id);
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() =>
                        setSelectedLabels((prev) =>
                          chosen ? prev.filter((id) => id !== lbl.id) : [...prev, lbl.id],
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                        chosen
                          ? 'text-white border-transparent'
                          : 'bg-card text-foreground border-border'
                      }`}
                      style={chosen ? { backgroundColor: lbl.color } : undefined}
                    >
                      {lbl.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!editingTask && (
            <div className="rounded-lg border border-border p-3 space-y-2.5 bg-muted/30">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                />
                Jadikan Tugas Berulang Otomatis (spawn otomatis saat selesai)
              </label>
              {isRecurring && (
                <div className="grid grid-cols-2 gap-2.5">
                  <Select
                    value={recFreq}
                    onChange={(e) => setRecFreq(e.target.value as RecurrenceFrequency)}
                  >
                    <option value="daily">Harian</option>
                    <option value="weekly">Mingguan</option>
                    <option value="monthly">Bulanan</option>
                    <option value="custom_days">Setiap N Hari</option>
                  </Select>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={recInterval}
                    onChange={(e) => setRecInterval(Number(e.target.value))}
                    placeholder="Interval"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Batal
            </Button>
            <Button type="submit" variant="accent" data-testid="btn-save-task">
              Simpan Tugas
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rich Task Detail Modal (Checklist, Comments, Local Attachments, Audit History) */}
      <Modal
        open={Boolean(detailBundle)}
        onOpenChange={(o) => {
          if (!o) setDetailBundle(null);
        }}
        title={detailBundle?.task.title ?? 'Detail Tugas'}
        description={
          detailBundle
            ? `${PRIORITY_META[detailBundle.task.priority].label} • ${STATUS_META[detailBundle.task.status].label} • Tenggat ${formatDate(detailBundle.task.due_date, tz)}`
            : undefined
        }
        maxWidthClass="max-w-2xl"
      >
        {detailBundle && (
          <div className="space-y-5">
            {detailBundle.task.description && (
              <p className="text-sm text-foreground/90 whitespace-pre-wrap bg-muted/40 rounded-lg p-3">
                {detailBundle.task.description}
              </p>
            )}

            {/* Checklist Section */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <CheckSquare className="h-3.5 w-3.5" /> Checklist (
                {detailBundle.checklists.filter((c) => c.is_completed).length}/
                {detailBundle.checklists.length})
              </h4>
              <div className="space-y-1.5">
                {detailBundle.checklists.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2.5 rounded-lg border border-border p-2.5 text-sm cursor-pointer hover:bg-muted/40"
                  >
                    <input
                      type="checkbox"
                      checked={c.is_completed}
                      disabled={!canUpdate}
                      onChange={() => void handleToggleChecklist(c.id)}
                    />
                    <span className={c.is_completed ? 'line-through text-muted-foreground' : ''}>
                      {c.title}
                    </span>
                  </label>
                ))}
              </div>
              {canUpdate && (
                <form onSubmit={(e) => void handleAddChecklist(e)} className="flex gap-2">
                  <Input
                    value={newChecklistTitle}
                    onChange={(e) => setNewChecklistTitle(e.target.value)}
                    placeholder="Tambah item checklist..."
                  />
                  <Button type="submit" size="sm" variant="secondary">
                    Tambah
                  </Button>
                </form>
              )}
            </div>

            {/* Local Attachments */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5" /> Lampiran Lokal (maks. 2 MB)
                </h4>
                {canUpdate && (
                  <label className="text-xs font-semibold text-[#20A88A] hover:underline cursor-pointer">
                    + Unggah File Lokal
                    <input type="file" className="hidden" onChange={(e) => void handleUploadAttachment(e)} />
                  </label>
                )}
              </div>
              {detailBundle.attachments.length === 0 ? (
                <p className="text-xs text-muted-foreground">Belum ada lampiran lokal.</p>
              ) : (
                <div className="space-y-1.5">
                  {detailBundle.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs"
                    >
                      <span className="font-medium truncate">
                        {att.file_name} ({Math.max(1, Math.round(att.file_size / 1024))} KB)
                      </span>
                      <a
                        href={`data:${att.mime_type};base64,${att.data_base64}`}
                        download={att.file_name}
                        className="text-[#20A88A] font-semibold inline-flex items-center gap-1 hover:underline"
                      >
                        <Download className="h-3.5 w-3.5" /> Unduh
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Comments */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5" /> Komentar ({detailBundle.comments.length})
              </h4>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {detailBundle.comments.map((cm) => (
                  <div key={cm.id} className="rounded-lg bg-muted/50 p-2.5 text-xs">
                    <div className="flex justify-between font-semibold">
                      <span>{cm.author_name}</span>
                      <span className="text-muted-foreground">{formatDateTime(cm.created_at, tz)}</span>
                    </div>
                    <p className="mt-1 text-foreground/90">{cm.content}</p>
                  </div>
                ))}
              </div>
              {canUpdate && (
                <form onSubmit={(e) => void handleAddComment(e)} className="flex gap-2">
                  <Input
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder="Tulis catatan atau progres..."
                  />
                  <Button type="submit" size="sm" variant="primary">
                    Kirim
                  </Button>
                </form>
              )}
            </div>

            {/* Change History */}
            <div className="space-y-1.5 border-t border-border pt-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Riwayat Perubahan
              </h4>
              <div className="space-y-1 max-h-32 overflow-y-auto text-xs text-muted-foreground">
                {detailBundle.history.map((h) => (
                  <p key={h.id}>
                    • {formatDateTime(h.created_at, tz)} — <strong>{h.actor_name}</strong>: {h.summary}
                  </p>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Label Manager Modal */}
      <Modal
        open={labelModalOpen}
        onOpenChange={setLabelModalOpen}
        title="Kelola Label Tugas"
        description="Buat label berwarna untuk mengelompokkan pekerjaan usaha."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleCreateLabel(e)} className="flex gap-2 mb-4">
          <Input
            value={newLabelName}
            onChange={(e) => setNewLabelName(e.target.value)}
            placeholder="Nama label baru"
            required
          />
          <input
            type="color"
            value={newLabelColor}
            onChange={(e) => setNewLabelColor(e.target.value)}
            className="h-9 w-12 rounded-lg border border-input cursor-pointer"
          />
          <Button type="submit" size="sm" variant="accent">
            Tambah
          </Button>
        </form>
        <div className="space-y-2">
          {labels.map((l) => (
            <div key={l.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span
                className="px-2.5 py-0.5 rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: l.color }}
              >
                {l.name}
              </span>
              {canDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    const ctx = getAuthContext();
                    if (!container || !ctx) return;
                    await container.tasks.deleteLabel(ctx, l.id);
                    bumpRevision();
                  }}
                >
                  Hapus
                </Button>
              )}
            </div>
          ))}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="Hapus Tugas Secara Aman?"
        description={`Tugas "${deleteTarget?.title ?? ''}" akan diarsipkan (soft-delete) dan dicatat di audit trail.`}
        confirmLabel="Ya, Hapus Tugas"
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !deleteTarget) return;
          await container.tasks.softDeleteTask(ctx, deleteTarget.id);
          bumpRevision();
          notify({ type: 'success', title: 'Tugas berhasil dihapus secara aman' });
        }}
      />
    </div>
  );
};
