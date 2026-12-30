import { CheckCircle2, MessageCircle, Plus, Search, Trash2, UserSquare2 } from 'lucide-react';
import * as React from 'react';
import type { CustomerDetailsBundle } from '@/application/services/customer.service';
import type { Customer, CustomerInteraction } from '@/domain/entities/types';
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
  Input,
  Label,
  Modal,
  Select,
  Textarea,
} from '@/presentation/components/ui/primitives';
import { formatDate, formatRupiah } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const CustomersPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [search, setSearch] = React.useState('');
  const [customers, setCustomers] = React.useState<Customer[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [formOpen, setFormOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [segment, setSegment] = React.useState<Customer['segment']>('regular');
  const [notes, setNotes] = React.useState('');

  const [detail, setDetail] = React.useState<CustomerDetailsBundle | null>(null);
  const [intChannel, setIntChannel] = React.useState<CustomerInteraction['channel']>('whatsapp');
  const [intSummary, setIntSummary] = React.useState('');
  const [fuTitle, setFuTitle] = React.useState('');
  const [fuDue, setFuDue] = React.useState(() => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
  const [deleteTarget, setDeleteTarget] = React.useState<Customer | null>(null);

  const canWrite = session ? hasPermission(session.role, 'customer:write') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      setCustomers(await container.customers.listCustomers(ctx, search));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat pelanggan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, search]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const openDetail = async (customerId: string) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setDetail(await container.customers.getCustomerDetails(ctx, customerId));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.customers.createCustomer(ctx, { name, phone, email, address, segment, notes });
      setFormOpen(false);
      setName('');
      setPhone('');
      setEmail('');
      setAddress('');
      setNotes('');
      bumpRevision();
      notify({ type: 'success', title: 'Pelanggan baru disimpan' });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal menyimpan pelanggan', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleAddInteraction = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !detail || !intSummary.trim()) return;
    await container.customers.addInteraction(ctx, {
      customer_id: detail.customer.id,
      channel: intChannel,
      summary: intSummary,
    });
    setIntSummary('');
    await openDetail(detail.customer.id);
    notify({ type: 'success', title: 'Interaksi pelanggan dicatat' });
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !detail || !fuTitle.trim()) return;
    await container.customers.createFollowUp(ctx, {
      customer_id: detail.customer.id,
      title: fuTitle,
      due_date: new Date(`${fuDue}T10:00:00`).toISOString(),
      createLinkedTask: true,
    });
    setFuTitle('');
    bumpRevision();
    await openDetail(detail.customer.id);
    notify({
      type: 'success',
      title: 'Follow-up & Tugas otomatis dibuat',
      description: 'Jadwal follow-up pelanggan telah terhubung ke modul Produktivitas.',
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manajemen Pelanggan"
        subtitle="Kelola kontak, riwayat interaksi, dan follow-up yang terhubung otomatis dengan daftar tugas."
        actions={
          canWrite ? (
            <Button variant="accent" size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="h-4 w-4" /> Pelanggan Baru
            </Button>
          ) : undefined
        }
      />

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <Input
          className="pl-9"
          placeholder="Cari nama, nomor HP, atau email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat data pelanggan..." />
      ) : customers.length === 0 ? (
        <EmptyState
          icon={<UserSquare2 className="h-6 w-6" />}
          title="Belum ada data pelanggan"
          description="Simpan data pelanggan untuk melacak pesanan, riwayat chat/telepon, dan pengingat follow-up."
          action={
            canWrite ? (
              <Button variant="accent" onClick={() => setFormOpen(true)}>
                <Plus className="h-4 w-4" /> Tambah Pelanggan
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {customers.map((c) => (
            <Card key={c.id} className="transition-colors hover:border-foreground/15">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="h-9 w-9 rounded-lg bg-[#16324F] dark:bg-[#1F446B] text-white flex items-center justify-center font-bold text-xs shrink-0">
                      {c.name.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-foreground truncate">{c.name}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {c.phone || '-'} • {c.email || '-'}
                      </p>
                    </div>
                  </div>
                  <Badge variant={c.segment === 'vip' ? 'amber' : c.segment === 'reseller' ? 'teal' : 'neutral'} className="shrink-0">
                    {c.segment.toUpperCase()}
                  </Badge>
                </div>
                {c.address && <p className="text-xs text-muted-foreground leading-relaxed">{c.address}</p>}
                {c.notes && <p className="text-xs text-foreground/85 bg-muted/45 rounded-lg px-2.5 py-2 leading-relaxed">{c.notes}</p>}
                <div className="flex items-center justify-between pt-2.5 border-t border-border">
                  <Button size="sm" variant="secondary" onClick={() => void openDetail(c.id)}>
                    <MessageCircle className="h-3.5 w-3.5" /> Interaksi &amp; Follow-up
                  </Button>
                  {canWrite && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Hapus ${c.name}`}
                      onClick={() => setDeleteTarget(c)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create Customer Modal */}
      <Modal open={formOpen} onOpenChange={setFormOpen} title="Tambah Pelanggan Baru">
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
          <div>
            <Label htmlFor="cust-name">Nama Pelanggan *</Label>
            <Input id="cust-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="cust-phone">No. HP / WhatsApp</Label>
              <Input id="cust-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="cust-seg">Segmen</Label>
              <Select id="cust-seg" value={segment} onChange={(e) => setSegment(e.target.value as Customer['segment'])}>
                <option value="regular">Regular</option>
                <option value="vip">VIP</option>
                <option value="reseller">Reseller</option>
                <option value="prospect">Prospek</option>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="cust-email">Email</Label>
            <Input id="cust-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="cust-addr">Alamat</Label>
            <Input id="cust-addr" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="cust-notes">Catatan</Label>
            <Textarea id="cust-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Pelanggan</Button>
          </div>
        </form>
      </Modal>

      {/* Customer Detail Modal */}
      <Modal
        open={Boolean(detail)}
        onOpenChange={(o) => {
          if (!o) setDetail(null);
        }}
        title={detail?.customer.name ?? 'Detail Pelanggan'}
        description={detail ? `${detail.customer.phone || '-'} • ${detail.orders.length} pesanan • ${detail.linkedTasks.length} tugas terkait` : undefined}
        maxWidthClass="max-w-2xl"
      >
        {detail && (
          <div className="space-y-5">
            {/* Follow-ups */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Follow-up (Otomatis Membuat Tugas)
              </h4>
              {canWrite && (
                <form onSubmit={(e) => void handleAddFollowUp(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    className="sm:col-span-2"
                    value={fuTitle}
                    onChange={(e) => setFuTitle(e.target.value)}
                    placeholder="Contoh: Tawarkan repeat order bulan ini"
                  />
                  <div className="flex gap-1.5">
                    <Input type="date" value={fuDue} onChange={(e) => setFuDue(e.target.value)} />
                    <Button type="submit" size="sm" variant="accent">Buat</Button>
                  </div>
                </form>
              )}
              <div className="space-y-1.5">
                {detail.followUps.map((f) => (
                  <div key={f.id} className="flex items-center justify-between rounded-lg border border-border p-2.5 text-xs">
                    <div>
                      <p className={f.status === 'completed' ? 'line-through text-muted-foreground' : 'font-semibold'}>
                        {f.title}
                      </p>
                      <p className="text-[11px] text-muted-foreground">Jadwal: {formatDate(f.due_date)}</p>
                    </div>
                    {f.status === 'pending' && canWrite ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const ctx = getAuthContext();
                          if (!container || !ctx) return;
                          await container.customers.completeFollowUp(ctx, f.id);
                          bumpRevision();
                          await openDetail(detail.customer.id);
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Selesai
                      </Button>
                    ) : (
                      <Badge variant="teal">{f.status}</Badge>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Interactions */}
            <div className="space-y-2 border-t border-border pt-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Riwayat Interaksi
              </h4>
              {canWrite && (
                <form onSubmit={(e) => void handleAddInteraction(e)} className="flex flex-wrap gap-2">
                  <Select
                    className="w-36"
                    value={intChannel}
                    onChange={(e) => setIntChannel(e.target.value as CustomerInteraction['channel'])}
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="phone">Telepon</option>
                    <option value="in_store">Langsung di Toko</option>
                    <option value="marketplace">Marketplace</option>
                    <option value="email">Email</option>
                  </Select>
                  <Input
                    className="flex-1 min-w-[180px]"
                    value={intSummary}
                    onChange={(e) => setIntSummary(e.target.value)}
                    placeholder="Catat hasil komunikasi dengan pelanggan..."
                  />
                  <Button type="submit" size="sm" variant="primary">Catat</Button>
                </form>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {detail.interactions.map((i) => (
                  <div key={i.id} className="rounded-lg bg-muted/50 p-2 text-xs">
                    <span className="font-bold uppercase text-[10px] mr-2">[{i.channel}]</span>
                    <span>{i.summary}</span>
                    <span className="text-muted-foreground ml-2">({formatDate(i.interaction_at)})</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Recent Orders */}
            {detail.orders.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Riwayat Pesanan ({detail.orders.length})
                </h4>
                {detail.orders.map((o) => (
                  <div key={o.id} className="flex justify-between text-xs border-b border-border py-1.5 last:border-0">
                    <span className="font-semibold">{o.order_number} ({formatDate(o.order_date)})</span>
                    <span className="font-bold text-[#20A88A]">{formatRupiah(o.total_idr)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="Hapus Pelanggan?"
        description={`Data pelanggan "${deleteTarget?.name ?? ''}" akan diarsipkan secara aman.`}
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !deleteTarget) return;
          await container.customers.deleteCustomer(ctx, deleteTarget.id);
          bumpRevision();
          notify({ type: 'success', title: 'Pelanggan dihapus' });
        }}
      />
    </div>
  );
};
