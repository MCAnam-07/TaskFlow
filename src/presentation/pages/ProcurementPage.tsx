import { CheckCircle2, PackageCheck, Plus, ShoppingCart, Truck } from 'lucide-react';
import * as React from 'react';
import type {
  GoodsReceipt,
  Product,
  PurchaseLineItem,
  PurchaseOrder,
  PurchaseRequest,
  Supplier,
} from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import { EmptyState, ErrorBanner, LoadingState, PageHeader } from '@/presentation/components/ui/feedback';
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
import { formatDate, formatRupiah, todayIsoDate } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const ProcurementPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [tab, setTab] = React.useState<'po' | 'pr' | 'receipts' | 'suppliers'>('po');
  const [suppliers, setSuppliers] = React.useState<Supplier[]>([]);
  const [prs, setPrs] = React.useState<PurchaseRequest[]>([]);
  const [pos, setPos] = React.useState<PurchaseOrder[]>([]);
  const [receipts, setReceipts] = React.useState<GoodsReceipt[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Modals
  const [supModal, setSupModal] = React.useState(false);
  const [supName, setSupName] = React.useState('');
  const [supContact, setSupContact] = React.useState('');
  const [supPhone, setSupPhone] = React.useState('');
  const [supAddress, setSupAddress] = React.useState('');

  const [prModal, setPrModal] = React.useState(false);
  const [prTitle, setPrTitle] = React.useState('');
  const [prProdId, setPrProdId] = React.useState('');
  const [prProdName, setPrProdName] = React.useState('');
  const [prQty, setPrQty] = React.useState(10);
  const [prCost, setPrCost] = React.useState(100_000);

  const [poModal, setPoModal] = React.useState(false);
  const [poSupId, setPoSupId] = React.useState('');
  const [poSupName, setPoSupName] = React.useState('');
  const [poDate, setPoDate] = React.useState(todayIsoDate);
  const [poProdId, setPoProdId] = React.useState('');
  const [poItemName, setPoItemName] = React.useState('');
  const [poQty, setPoQty] = React.useState(10);
  const [poUnitCost, setPoUnitCost] = React.useState(50_000);
  const [poNotes, setPoNotes] = React.useState('');

  const canWrite = session ? hasPermission(session.role, 'procurement:write') : false;
  const canReceive = session ? hasPermission(session.role, 'procurement:receive') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [sList, prList, poList, grList, pList] = await Promise.all([
        container.procurement.listSuppliers(ctx),
        container.procurement.listPurchaseRequests(ctx),
        container.procurement.listPurchaseOrders(ctx),
        container.procurement.listGoodsReceipts(ctx),
        container.inventory.listProducts(ctx),
      ]);
      setSuppliers(sList);
      setPrs(prList);
      setPos(poList);
      setReceipts(grList);
      setProducts(pList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data pembelian.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    await container.procurement.createSupplier(ctx, {
      name: supName,
      contact_person: supContact,
      phone: supPhone,
      address: supAddress,
    });
    setSupModal(false);
    setSupName('');
    setSupContact('');
    setSupPhone('');
    setSupAddress('');
    bumpRevision();
    notify({ type: 'success', title: 'Pemasok berhasil ditambahkan' });
  };

  const handleCreatePR = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const prod = products.find((p) => p.id === prProdId);
    await container.procurement.createPurchaseRequest(ctx, {
      title: prTitle,
      product_id: prod?.id ?? null,
      product_name: prod?.name || prProdName,
      quantity: Math.round(prQty),
      estimated_cost_idr: Math.round(prCost),
    });
    setPrModal(false);
    setPrTitle('');
    setPrProdName('');
    bumpRevision();
    notify({ type: 'success', title: 'Purchase Request dibuat' });
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const sup = suppliers.find((s) => s.id === poSupId);
    const prod = products.find((p) => p.id === poProdId);
    try {
      await container.procurement.createPurchaseOrder(ctx, {
        supplier_id: sup?.id ?? null,
        supplier_name: sup?.name || poSupName || 'Pemasok Umum',
        order_date: poDate,
        notes: poNotes,
        items: [
          {
            product_id: prod?.id ?? null,
            product_name: prod?.name || poItemName || 'Barang Pembelian',
            sku: prod?.sku || 'BELI',
            quantity: Math.max(1, Math.round(poQty)),
            unit: prod?.unit || 'pcs',
            unit_cost_idr: Math.max(0, Math.round(poUnitCost)),
          },
        ],
      });
      setPoModal(false);
      setPoItemName('');
      setPoNotes('');
      bumpRevision();
      notify({
        type: 'success',
        title: 'Purchase Order dibuat',
        description: 'Tugas penerimaan barang otomatis ditambahkan ke tim.',
      });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal membuat PO', description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pembelian & Penerimaan Barang"
        subtitle="Kelola pemasok, permintaan pembelian, PO, dan penerimaan barang yang langsung menambah stok secara transaksional."
        actions={
          canWrite ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setSupModal(true)}>
                <Truck className="h-4 w-4" /> Pemasok Baru
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setPrModal(true)}>
                <Plus className="h-4 w-4" /> Request (PR)
              </Button>
              <Button size="sm" variant="accent" onClick={() => setPoModal(true)}>
                <ShoppingCart className="h-4 w-4" /> Buat PO
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
        {(
          [
            { key: 'po', label: `Purchase Order (${pos.length})` },
            { key: 'pr', label: `Purchase Request (${prs.length})` },
            { key: 'receipts', label: `Penerimaan Barang (${receipts.length})` },
            { key: 'suppliers', label: `Pemasok (${suppliers.length})` },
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
        <LoadingState message="Memuat data pembelian..." />
      ) : tab === 'po' ? (
        pos.length === 0 ? (
          <EmptyState
            icon={<ShoppingCart className="h-6 w-6" />}
            title="Belum ada Purchase Order"
            description="Buat PO ke pemasok untuk memesan stok barang dan memantau penerimaan barang."
          />
        ) : (
          <div className="space-y-3">
            {pos.map((po) => {
              const items = JSON.parse(po.items_json) as PurchaseLineItem[];
              return (
                <Card key={po.id} className="transition-colors hover:border-foreground/15">
                  <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm">{po.po_number}</span>
                        <Badge variant="navy">{po.supplier_name}</Badge>
                        <Badge variant={po.status === 'received' ? 'teal' : 'amber'}>{po.status}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Tanggal: {formatDate(po.order_date)} • {items.map((i) => `${i.product_name} ×${i.quantity}`).join(', ')}
                      </p>
                    </div>
                    <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                      <span className="font-bold text-sm tabular-nums text-foreground">{formatRupiah(po.total_idr)}</span>
                      {po.status !== 'received' && po.status !== 'cancelled' && canReceive && (
                        <Button
                          size="sm"
                          variant="accent"
                          onClick={async () => {
                            const ctx = getAuthContext();
                            if (!container || !ctx) return;
                            try {
                              await container.procurement.receiveGoods(ctx, po.id);
                              bumpRevision();
                              notify({
                                type: 'success',
                                title: `Barang ${po.po_number} diterima`,
                                description: 'Stok produk di Persediaan otomatis bertambah & tugas selesai.',
                              });
                            } catch (err) {
                              notify({ type: 'error', title: 'Gagal menerima barang', description: err instanceof Error ? err.message : undefined });
                            }
                          }}
                        >
                          <PackageCheck className="h-4 w-4" /> Terima Barang
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )
      ) : tab === 'pr' ? (
        <div className="space-y-2.5">
          {prs.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-8">Belum ada Purchase Request.</p>
          ) : (
            prs.map((pr) => (
              <Card key={pr.id} className="transition-colors hover:border-foreground/15">
                <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-sm">
                      <span className="font-mono">{pr.request_number}</span> — {pr.title}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                      {pr.product_name} × {pr.quantity} • Est. {formatRupiah(pr.estimated_cost_idr)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={pr.status === 'approved' ? 'teal' : 'amber'}>{pr.status}</Badge>
                    {pr.status === 'requested' && canWrite && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const ctx = getAuthContext();
                          if (!container || !ctx) return;
                          await container.procurement.approvePurchaseRequest(ctx, pr.id);
                          bumpRevision();
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : tab === 'receipts' ? (
        <Card>
          <CardContent className="p-4">
            {receipts.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">Belum ada riwayat penerimaan barang.</p>
            ) : (
              <div className="divide-y divide-border">
                {receipts.map((gr) => (
                  <div key={gr.id} className="py-3 first:pt-0 last:pb-0 text-xs flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-foreground">
                        <span className="font-mono">{gr.receipt_number}</span> — diterima oleh {gr.received_by_name}
                      </p>
                      {gr.notes && <p className="text-muted-foreground mt-0.5">{gr.notes}</p>}
                    </div>
                    <span className="text-muted-foreground tabular-nums shrink-0">{formatDate(gr.received_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {suppliers.map((s) => (
            <Card key={s.id} className="transition-colors hover:border-foreground/15">
              <CardContent className="p-4 space-y-1.5 text-xs">
                <p className="font-bold text-sm text-foreground">{s.name}</p>
                <p className="text-muted-foreground">PIC: {s.contact_person || '-'} • {s.phone || '-'}</p>
                {s.address && <p className="text-muted-foreground leading-relaxed">{s.address}</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Supplier Modal */}
      <Modal open={supModal} onOpenChange={setSupModal} title="Tambah Pemasok">
        <form onSubmit={(e) => void handleCreateSupplier(e)} className="space-y-3">
          <div><Label>Nama Pemasok *</Label><Input value={supName} onChange={(e) => setSupName(e.target.value)} required /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Kontak Person</Label><Input value={supContact} onChange={(e) => setSupContact(e.target.value)} /></div>
            <div><Label>No. Telepon / WA</Label><Input value={supPhone} onChange={(e) => setSupPhone(e.target.value)} /></div>
          </div>
          <div><Label>Alamat</Label><Input value={supAddress} onChange={(e) => setSupAddress(e.target.value)} /></div>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setSupModal(false)}>Batal</Button><Button type="submit" variant="accent">Simpan</Button></div>
        </form>
      </Modal>

      {/* PR Modal */}
      <Modal open={prModal} onOpenChange={setPrModal} title="Buat Purchase Request (PR)">
        <form onSubmit={(e) => void handleCreatePR(e)} className="space-y-3">
          <div><Label>Judul Permintaan *</Label><Input value={prTitle} onChange={(e) => setPrTitle(e.target.value)} required /></div>
          <div>
            <Label>Produk dari Persediaan</Label>
            <Select value={prProdId} onChange={(e) => { setPrProdId(e.target.value); const p = products.find((x) => x.id === e.target.value); if (p) setPrProdName(p.name); }}>
              <option value="">— Pilih Produk atau Isi Manual —</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </Select>
          </div>
          {!prProdId && <div><Label>Nama Barang Manual *</Label><Input value={prProdName} onChange={(e) => setPrProdName(e.target.value)} required /></div>}
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Jumlah</Label><Input type="number" min={1} value={prQty} onChange={(e) => setPrQty(Number(e.target.value))} required /></div>
            <div><Label>Estimasi Biaya (Rp)</Label><Input type="number" min={0} step={1000} value={prCost} onChange={(e) => setPrCost(Number(e.target.value))} required /></div>
          </div>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setPrModal(false)}>Batal</Button><Button type="submit" variant="accent">Ajukan PR</Button></div>
        </form>
      </Modal>

      {/* PO Modal */}
      <Modal open={poModal} onOpenChange={setPoModal} title="Buat Purchase Order (PO)">
        <form onSubmit={(e) => void handleCreatePO(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Pemasok</Label>
              <Select value={poSupId} onChange={(e) => { setPoSupId(e.target.value); const s = suppliers.find((x) => x.id === e.target.value); if (s) setPoSupName(s.name); }}>
                <option value="">— Tulis Manual —</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div><Label>Nama Pemasok *</Label><Input value={poSupName} onChange={(e) => setPoSupName(e.target.value)} required /></div>
          </div>
          <div>
            <Label>Produk yang Dibeli</Label>
            <Select value={poProdId} onChange={(e) => { setPoProdId(e.target.value); const p = products.find((x) => x.id === e.target.value); if (p) { setPoItemName(p.name); setPoUnitCost(p.cost_price_idr); } }}>
              <option value="">— Pilih Produk Persediaan (stok otomatis update saat terima) —</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} (Stok: {p.stock_qty})</option>)}
            </Select>
          </div>
          {!poProdId && <div><Label>Nama Item *</Label><Input value={poItemName} onChange={(e) => setPoItemName(e.target.value)} required /></div>}
          <div className="grid grid-cols-3 gap-3">
            <div><Label>Tanggal</Label><Input type="date" value={poDate} onChange={(e) => setPoDate(e.target.value)} required /></div>
            <div><Label>Jumlah</Label><Input type="number" min={1} value={poQty} onChange={(e) => setPoQty(Number(e.target.value))} required /></div>
            <div><Label>Harga Beli / Unit (Rp)</Label><Input type="number" min={0} step={500} value={poUnitCost} onChange={(e) => setPoUnitCost(Number(e.target.value))} required /></div>
          </div>
          <div><Label>Catatan PO</Label><Textarea value={poNotes} onChange={(e) => setPoNotes(e.target.value)} /></div>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setPoModal(false)}>Batal</Button><Button type="submit" variant="accent">Terbitkan PO</Button></div>
        </form>
      </Modal>
    </div>
  );
};
