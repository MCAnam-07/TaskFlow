import { Bell, Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus, Repeat, Trash2 } from 'lucide-react';
import * as React from 'react';
import type { UnifiedCalendarItem } from '@/application/services/calendar.service';
import type { CalendarEvent, RecurringSchedule, Reminder } from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import {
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
  Input,
  Label,
  Modal,
  Select,
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDate, formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda' | 'reminders' | 'recurring';

export const CalendarPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

  const [view, setView] = React.useState<CalendarViewMode>('month');
  const [cursor, setCursor] = React.useState(() => new Date());
  const [feed, setFeed] = React.useState<UnifiedCalendarItem[]>([]);
  const [reminders, setReminders] = React.useState<Reminder[]>([]);
  const [recurring, setRecurring] = React.useState<RecurringSchedule[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [eventModalOpen, setEventModalOpen] = React.useState(false);
  const [evTitle, setEvTitle] = React.useState('');
  const [evDesc, setEvDesc] = React.useState('');
  const [evDate, setEvDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [evStartTime, setEvStartTime] = React.useState('09:00');
  const [evEndTime, setEvEndTime] = React.useState('10:00');
  const [evLocation, setEvLocation] = React.useState('');
  const [evType, setEvType] = React.useState<CalendarEvent['event_type']>('operational');

  const [remModalOpen, setRemModalOpen] = React.useState(false);
  const [remTitle, setRemTitle] = React.useState('');
  const [remMsg, setRemMsg] = React.useState('');
  const [remAt, setRemAt] = React.useState(() => new Date(Date.now() + 3600_000).toISOString().slice(0, 16));

  const canWrite = session ? hasPermission(session.role, 'calendar:write') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [items, rems, recs] = await Promise.all([
        container.calendar.getUnifiedFeed(ctx),
        container.calendar.listReminders(ctx),
        container.calendar.listRecurringSchedules(ctx),
      ]);
      setFeed(items);
      setReminders(rems);
      setRecurring(recs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat kalender.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.calendar.createEvent(ctx, {
        title: evTitle,
        description: evDesc,
        start_at: new Date(`${evDate}T${evStartTime}:00`).toISOString(),
        end_at: new Date(`${evDate}T${evEndTime}:00`).toISOString(),
        location: evLocation,
        event_type: evType,
        all_day: false,
      });
      setEventModalOpen(false);
      setEvTitle('');
      setEvDesc('');
      bumpRevision();
      notify({ type: 'success', title: 'Kegiatan ditambahkan ke kalender' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menambah kegiatan',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreateReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.calendar.createReminder(ctx, {
        title: remTitle,
        message: remMsg,
        remind_at: new Date(remAt).toISOString(),
      });
      setRemModalOpen(false);
      setRemTitle('');
      setRemMsg('');
      bumpRevision();
      notify({ type: 'success', title: 'Pengingat lokal dijadwalkan' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal membuat pengingat',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  // Month grid calculation
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const startDayOfWeek = firstOfMonth.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthCells: (Date | null)[] = [
    ...Array.from({ length: startDayOfWeek }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, month, i + 1)),
  ];

  // Week range (Sun - Sat around cursor)
  const weekStart = new Date(cursor);
  weekStart.setDate(cursor.getDate() - cursor.getDay());
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });

  const isoDay = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const itemsForDay = (d: Date) => {
    const key = isoDay(d);
    return feed.filter((item) => item.startAt.slice(0, 10) === key);
  };

  const navigateCursor = (dir: -1 | 1) => {
    const next = new Date(cursor);
    if (view === 'month') next.setMonth(cursor.getMonth() + dir);
    else if (view === 'week') next.setDate(cursor.getDate() + dir * 7);
    else next.setDate(cursor.getDate() + dir);
    setCursor(next);
  };

  const monthTitle = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(cursor);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kalender & Jadwal Usaha"
        subtitle="Gabungkan kegiatan operasional, tenggat tugas, target proyek, pengingat, dan tugas berulang."
        actions={
          canWrite ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => setRemModalOpen(true)}>
                <Bell className="h-4 w-4" /> Pengingat
              </Button>
              <Button size="sm" variant="accent" onClick={() => setEventModalOpen(true)}>
                <Plus className="h-4 w-4" /> Kegiatan Baru
              </Button>
            </>
          ) : undefined
        }
      />

      {/* View Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-card border border-border rounded-xl p-1.5 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
          {(
            [
              { key: 'month', label: 'Bulanan' },
              { key: 'week', label: 'Mingguan' },
              { key: 'day', label: 'Harian' },
              { key: 'agenda', label: 'Agenda' },
              { key: 'reminders', label: `Pengingat (${reminders.filter((r) => !r.is_dismissed).length})` },
              { key: 'recurring', label: `Berulang (${recurring.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setView(tab.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === tab.key
                  ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(view === 'month' || view === 'week' || view === 'day') && (
          <div className="flex items-center justify-between lg:justify-end gap-1.5 pt-2 lg:pt-0 border-t lg:border-t-0 border-border/70 px-1 lg:px-0">
            <div className="flex items-center gap-1.5">
              <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => navigateCursor(-1)} aria-label="Sebelumnya">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-xs font-bold min-w-[120px] text-center capitalize tabular-nums">{monthTitle}</span>
              <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => navigateCursor(1)} aria-label="Berikutnya">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setCursor(new Date())}>
              Hari Ini
            </Button>
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat kalender..." />
      ) : view === 'month' ? (
        <Card>
          <CardContent className="p-2.5 sm:p-3.5">
            <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pb-2 border-b border-border">
              {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 mt-1.5">
              {monthCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty-${idx}`} className="min-h-[58px] sm:min-h-[88px] rounded-lg bg-muted/25" />;
                }
                const dayItems = itemsForDay(cell);
                const isToday = isoDay(cell) === isoDay(new Date());
                const isWeekend = cell.getDay() === 0 || cell.getDay() === 6;
                return (
                  <div
                    key={isoDay(cell)}
                    className={`min-h-[58px] sm:min-h-[88px] rounded-lg border p-1 sm:p-1.5 text-xs transition-colors ${
                      isToday
                        ? 'border-[#137C66] dark:border-[#20A88A] bg-[#DFF5EF]/45 dark:bg-[#123D35]/45'
                        : isWeekend
                          ? 'border-border/80 bg-muted/20'
                          : 'border-border/80 bg-card'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={`text-[11px] font-bold tabular-nums inline-flex items-center justify-center ${
                          isToday
                            ? 'h-5 w-5 rounded-full bg-[#137C66] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                            : 'text-foreground/90 px-0.5'
                        }`}
                      >
                        {cell.getDate()}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {dayItems.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="truncate rounded px-1 py-0.5 text-[10px] font-semibold text-white"
                          style={{ backgroundColor: item.color }}
                          title={item.title}
                        >
                          {item.title}
                        </div>
                      ))}
                      {dayItems.length > 3 && (
                        <div className="text-[10px] text-muted-foreground font-semibold tabular-nums">
                          +{dayItems.length - 3} lagi
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : view === 'week' ? (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-2.5">
          {weekDays.map((d) => {
            const list = itemsForDay(d);
            const isToday = isoDay(d) === isoDay(new Date());
            return (
              <Card key={isoDay(d)} className={isToday ? 'border-[#137C66] dark:border-[#20A88A]' : undefined}>
                <CardContent className="p-3 space-y-2">
                  <p className={`text-xs font-bold border-b border-border pb-1.5 tabular-nums ${isToday ? 'text-[#137C66] dark:text-[#20A88A]' : ''}`}>
                    {new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: '2-digit', month: 'short' }).format(d)}
                  </p>
                  {list.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">Kosong</p>
                  ) : (
                    list.map((it) => (
                      <div
                        key={it.id}
                        className="rounded-lg p-2 text-[11px] text-white font-semibold"
                        style={{ backgroundColor: it.color }}
                      >
                        <p className="truncate">{it.title}</p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : view === 'day' ? (
        <Card>
          <CardContent className="p-4 space-y-3">
            <h3 className="text-sm font-bold tabular-nums">
              Jadwal {formatDate(cursor.toISOString(), tz)}
            </h3>
            {itemsForDay(cursor).length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">Tidak ada kegiatan pada tanggal ini.</p>
            ) : (
              <div className="divide-y divide-border">
                {itemsForDay(cursor).map((item) => (
                  <div key={item.id} className="py-3 first:pt-1 last:pb-0 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{item.meta}</p>
                    </div>
                    <Badge variant="navy">{item.sourceType}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : view === 'agenda' ? (
        <Card>
          <CardContent className="p-4">
            {feed.length === 0 ? (
              <EmptyState
                variant="inline"
                icon={<CalendarIcon className="h-6 w-6" />}
                title="Agenda masih kosong"
                description="Tambahkan kegiatan usaha atau buat tugas dengan tenggat waktu."
              />
            ) : (
              <div className="divide-y divide-border">
                {feed.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">{item.title}</p>
                      <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                        {formatDateTime(item.startAt, tz)} • {item.meta}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="teal">{item.sourceType}</Badge>
                      {canWrite && item.sourceType === 'event' && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label="Hapus kegiatan"
                          onClick={async () => {
                            const ctx = getAuthContext();
                            if (!container || !ctx) return;
                            await container.calendar.deleteEvent(ctx, item.linkedId);
                            bumpRevision();
                          }}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : view === 'reminders' ? (
        <Card>
          <CardContent className="p-4">
            {reminders.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">Belum ada pengingat.</p>
            ) : (
              <div className="divide-y divide-border">
                {reminders.map((r) => (
                  <div key={r.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold">{r.title}</p>
                      <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                        {formatDateTime(r.remind_at, tz)} — {r.message}
                      </p>
                    </div>
                    {r.is_dismissed ? (
                      <Badge variant="neutral">Selesai</Badge>
                    ) : (
                      canWrite && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const ctx = getAuthContext();
                            if (!container || !ctx) return;
                            await container.calendar.dismissReminder(ctx, r.id);
                            bumpRevision();
                          }}
                        >
                          Tandai Dibaca
                        </Button>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-4">
            {recurring.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">
                Belum ada jadwal tugas berulang aktif. Buat tugas berulang di modul Produktivitas.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {recurring.map((rc) => (
                  <div key={rc.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold flex items-center gap-1.5">
                        <Repeat className="h-4 w-4 text-[#137C66] dark:text-[#20A88A] shrink-0" /> {rc.name}
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                        Frekuensi: {rc.frequency} (setiap {rc.interval_value}) • Berikutnya:{' '}
                        {formatDateTime(rc.next_run_at, tz)}
                      </p>
                    </div>
                    <Badge variant={rc.is_active ? 'teal' : 'neutral'}>
                      {rc.is_active ? 'Aktif' : 'Selesai'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Event Modal */}
      <Modal open={eventModalOpen} onOpenChange={setEventModalOpen} title="Tambah Kegiatan Kalender">
        <form onSubmit={(e) => void handleCreateEvent(e)} className="space-y-3.5">
          <div>
            <Label htmlFor="ev-title">Judul Kegiatan *</Label>
            <Input id="ev-title" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} required />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="ev-date">Tanggal</Label>
              <Input id="ev-date" type="date" value={evDate} onChange={(e) => setEvDate(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="ev-start">Mulai</Label>
              <Input id="ev-start" type="time" value={evStartTime} onChange={(e) => setEvStartTime(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="ev-end">Selesai</Label>
              <Input id="ev-end" type="time" value={evEndTime} onChange={(e) => setEvEndTime(e.target.value)} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <Label htmlFor="ev-type">Jenis</Label>
              <Select id="ev-type" value={evType} onChange={(e) => setEvType(e.target.value as CalendarEvent['event_type'])}>
                <option value="operational">Operasional</option>
                <option value="meeting">Rapat Tim</option>
                <option value="deadline">Tenggat</option>
                <option value="reminder">Pengingat</option>
                <option value="personal">Pribadi</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="ev-loc">Lokasi</Label>
              <Input id="ev-loc" value={evLocation} onChange={(e) => setEvLocation(e.target.value)} placeholder="Toko / Gudang" />
            </div>
          </div>
          <div>
            <Label htmlFor="ev-desc">Catatan</Label>
            <Textarea id="ev-desc" value={evDesc} onChange={(e) => setEvDesc(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEventModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Kegiatan</Button>
          </div>
        </form>
      </Modal>

      {/* Reminder Modal */}
      <Modal open={remModalOpen} onOpenChange={setRemModalOpen} title="Buat Pengingat Lokal">
        <form onSubmit={(e) => void handleCreateReminder(e)} className="space-y-3.5">
          <div>
            <Label htmlFor="rem-title">Judul Pengingat *</Label>
            <Input id="rem-title" value={remTitle} onChange={(e) => setRemTitle(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="rem-at">Waktu Pengingat *</Label>
            <Input id="rem-at" type="datetime-local" value={remAt} onChange={(e) => setRemAt(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="rem-msg">Pesan</Label>
            <Textarea id="rem-msg" value={remMsg} onChange={(e) => setRemMsg(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRemModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Pengingat</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
