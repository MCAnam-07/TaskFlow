import { Archive, BookOpen, CheckSquare, FileText, Pin, Plus, RotateCcw } from 'lucide-react';
import * as React from 'react';
import type { SopWithSteps } from '@/application/services/document.service';
import type { Note } from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import { EmptyState, ErrorBanner, LoadingState, PageHeader } from '@/presentation/components/ui/feedback';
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
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDate } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const SopNotesPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [tab, setTab] = React.useState<'sop' | 'notes'>('sop');
  const [showArchived, setShowArchived] = React.useState(false);
  const [sops, setSops] = React.useState<SopWithSteps[]>([]);
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Create SOP Modal
  const [sopModalOpen, setSopModalOpen] = React.useState(false);
  const [sopCode, setSopCode] = React.useState('');
  const [sopTitle, setSopTitle] = React.useState('');
  const [sopCategory, setSopCategory] = React.useState('Operasional Harian');
  const [sopSummary, setSopSummary] = React.useState('');
  const [sopStepsRaw, setSopStepsRaw] = React.useState('Langkah 1\nLangkah 2\nLangkah 3');

  // Create Note Modal
  const [noteModalOpen, setNoteModalOpen] = React.useState(false);
  const [noteTitle, setNoteTitle] = React.useState('');
  const [noteCategory, setNoteCategory] = React.useState('Umum');
  const [noteContent, setNoteContent] = React.useState('');

  const canWrite = session ? hasPermission(session.role, 'document:write') : false;
  const canArchive = session ? hasPermission(session.role, 'document:archive') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const status = showArchived ? 'archived' : 'active';
      const [sList, nList] = await Promise.all([
        container.documents.listSops(ctx, status),
        container.documents.listNotes(ctx, status),
      ]);
      setSops(sList);
      setNotes(nList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat SOP & catatan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, showArchived]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleCreateSop = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const steps = sopStepsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((line) => ({ title: line, instruction: line, is_required: true }));
    try {
      await container.documents.createSop(ctx, {
        code: sopCode || `SOP-${Date.now().toString().slice(-4)}`,
        title: sopTitle,
        category: sopCategory,
        summary: sopSummary,
        steps,
      });
      setSopModalOpen(false);
      setSopTitle('');
      setSopSummary('');
      bumpRevision();
      notify({ type: 'success', title: 'Dokumen SOP berhasil dibuat' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyimpan SOP',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.documents.createNote(ctx, {
        title: noteTitle,
        category: noteCategory,
        content: noteContent,
      });
      setNoteModalOpen(false);
      setNoteTitle('');
      setNoteContent('');
      bumpRevision();
      notify({ type: 'success', title: 'Catatan usaha disimpan' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyimpan catatan',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="SOP & Catatan Usaha"
        subtitle="Standarkan prosedur harian UMKM dengan 7 template SOP siap pakai, checklist interaktif, dan catatan lokal."
        actions={
          canWrite ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => setNoteModalOpen(true)}>
                <FileText className="h-4 w-4" /> Catatan Baru
              </Button>
              <Button size="sm" variant="accent" onClick={() => setSopModalOpen(true)}>
                <Plus className="h-4 w-4" /> Buat SOP
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
          <button
            type="button"
            onClick={() => setTab('sop')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'sop'
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            Prosedur SOP ({sops.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'notes'
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            Catatan Usaha ({notes.length})
          </button>
        </div>

        <Button
          size="sm"
          variant={showArchived ? 'amber' : 'outline'}
          onClick={() => setShowArchived((v) => !v)}
        >
          <Archive className="h-3.5 w-3.5" /> {showArchived ? 'Lihat Aktif' : 'Lihat Arsip'}
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat dokumen SOP & catatan..." />
      ) : tab === 'sop' ? (
        sops.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-6 w-6" />}
            title={showArchived ? 'Tidak ada SOP di arsip' : 'Belum ada dokumen SOP'}
            description="Buat SOP baru untuk membakukan langkah operasional tim Anda."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {sops.map(({ document: doc, steps }) => {
              const checkedCount = steps.filter((s) => s.is_checked).length;
              const pct = steps.length > 0 ? Math.round((checkedCount / steps.length) * 100) : 0;
              return (
                <Card key={doc.id} className="flex flex-col transition-colors hover:border-foreground/15">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                          <Badge variant="navy" className="font-mono">{doc.code}</Badge>
                          <Badge variant="teal" className="tabular-nums">v{doc.doc_version}</Badge>
                          <Badge variant="neutral">{doc.category}</Badge>
                        </div>
                        <CardTitle className="text-[15px]">{doc.title}</CardTitle>
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{doc.summary}</p>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-1 flex flex-col justify-between space-y-3.5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-muted-foreground tabular-nums">
                          Checklist Prosedur ({checkedCount}/{steps.length})
                        </span>
                        <span className="text-[11px] font-bold text-[#137C66] dark:text-[#20A88A] tabular-nums">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full bg-[#137C66] dark:bg-[#20A88A] rounded-full transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="divide-y divide-border/70 rounded-lg bg-muted/25 px-2.5">
                        {steps.map((st) => (
                          <label
                            key={st.id}
                            className="flex items-start gap-2.5 py-2 text-xs cursor-pointer transition-colors hover:text-foreground"
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5 h-3.5 w-3.5 rounded accent-[#137C66] dark:accent-[#20A88A] cursor-pointer shrink-0"
                              checked={st.is_checked}
                              disabled={!canWrite}
                              onChange={async () => {
                                const ctx = getAuthContext();
                                if (!container || !ctx) return;
                                await container.documents.toggleSopStep(ctx, st.id);
                                bumpRevision();
                              }}
                            />
                            <div className="min-w-0">
                              <p
                                className={
                                  st.is_checked
                                    ? 'line-through text-muted-foreground font-semibold leading-snug'
                                    : 'font-semibold text-foreground leading-snug'
                                }
                              >
                                {st.step_number}. {st.title}
                              </p>
                              {st.instruction && st.instruction !== st.title && (
                                <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                                  {st.instruction}
                                </p>
                              )}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                      <div className="flex gap-1.5">
                        {canWrite && (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                const ctx = getAuthContext();
                                if (!container || !ctx) return;
                                await container.documents.createTaskFromSop(ctx, doc.id);
                                bumpRevision();
                                notify({
                                  type: 'success',
                                  title: 'Tugas dibuat dari SOP',
                                  description: `Seluruh ${steps.length} langkah SOP masuk sebagai checklist tugas.`,
                                });
                              }}
                            >
                              <CheckSquare className="h-3.5 w-3.5" /> Buat Tugas
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                const ctx = getAuthContext();
                                if (!container || !ctx) return;
                                await container.documents.resetSopChecklist(ctx, doc.id);
                                bumpRevision();
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Reset
                            </Button>
                          </>
                        )}
                      </div>
                      {canArchive && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const ctx = getAuthContext();
                            if (!container || !ctx) return;
                            await container.documents.updateSop(ctx, doc.id, {
                              status: doc.status === 'active' ? 'archived' : 'active',
                            });
                            bumpRevision();
                          }}
                        >
                          {doc.status === 'active' ? 'Arsipkan' : 'Aktifkan'}
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )
      ) : notes.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="Belum ada catatan usaha"
          description="Catat rapat tim, informasi pemasok, resep, atau ide pengembangan usaha."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {notes.map((n) => (
            <Card key={n.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-sm">{n.title}</CardTitle>
                  {canWrite && (
                    <button
                      type="button"
                      aria-label="Sematkan catatan"
                      onClick={async () => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        await container.documents.updateNote(ctx, n.id, { is_pinned: !n.is_pinned });
                        bumpRevision();
                      }}
                      className={`p-1 rounded cursor-pointer ${
                        n.is_pinned ? 'text-[#F4B942]' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Pin className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Badge variant="neutral">{n.category}</Badge>
                  <span>{formatDate(n.updated_at)}</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-foreground/90 whitespace-pre-wrap">{n.content}</p>
                {canArchive && (
                  <div className="pt-2 border-t border-border flex justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        await container.documents.updateNote(ctx, n.id, {
                          status: n.status === 'active' ? 'archived' : 'active',
                        });
                        bumpRevision();
                      }}
                    >
                      {n.status === 'active' ? 'Arsipkan' : 'Pulihkan'}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create SOP Modal */}
      <Modal open={sopModalOpen} onOpenChange={setSopModalOpen} title="Buat Dokumen SOP Baru">
        <form onSubmit={(e) => void handleCreateSop(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="sop-code">Kode SOP</Label>
              <Input id="sop-code" value={sopCode} onChange={(e) => setSopCode(e.target.value)} placeholder="SOP-OPS-008" />
            </div>
            <div>
              <Label htmlFor="sop-cat">Kategori</Label>
              <Input id="sop-cat" value={sopCategory} onChange={(e) => setSopCategory(e.target.value)} required />
            </div>
          </div>
          <div>
            <Label htmlFor="sop-title">Judul SOP *</Label>
            <Input id="sop-title" value={sopTitle} onChange={(e) => setSopTitle(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="sop-sum">Ringkasan</Label>
            <Input id="sop-sum" value={sopSummary} onChange={(e) => setSopSummary(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="sop-steps">Langkah Prosedur (1 baris = 1 langkah) *</Label>
            <Textarea
              id="sop-steps"
              rows={5}
              value={sopStepsRaw}
              onChange={(e) => setSopStepsRaw(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setSopModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan SOP</Button>
          </div>
        </form>
      </Modal>

      {/* Create Note Modal */}
      <Modal open={noteModalOpen} onOpenChange={setNoteModalOpen} title="Tambah Catatan Usaha">
        <form onSubmit={(e) => void handleCreateNote(e)} className="space-y-3">
          <div>
            <Label htmlFor="note-title">Judul Catatan *</Label>
            <Input id="note-title" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="note-cat">Kategori</Label>
            <Input id="note-cat" value={noteCategory} onChange={(e) => setNoteCategory(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="note-content">Isi Catatan *</Label>
            <Textarea id="note-content" rows={5} value={noteContent} onChange={(e) => setNoteContent(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNoteModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Catatan</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
