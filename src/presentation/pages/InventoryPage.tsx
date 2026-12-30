import { AlertTriangle, ArrowUpDown, ClipboardCheck, Package, Plus, Search } from 'lucide-react';
import * as React from 'react';
import type { Product, ProductCategory, StockAlert, StockMovement } from '@/domain/entities/types';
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
} from '@/presentation/components/ui/primitives';
import { formatDateTime, formatRupiah } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const InventoryPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

  const [tab, setTab] = React.useState<'products' | 'alerts' | 'movements'>('products');
  const [search, setSearch] = React.useState('');
  const [products, setProducts] = React.useState<Product[]>([]);
  const [categories, setCategories] = React.useState<ProductCategory[]>([]);
  const [alerts, setAlerts] = React.useState<StockAlert[]>([]);
  const [movements, setMovements] = React.useState<StockMovement[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Add Product Modal
  const [prodModalOpen, setProdModalOpen] = React.useState(false);
  const [sku, setSku] = React.useState('');
  const [name, setName] = React.useState('');
  const [categoryId, setCategoryId] = React.useState('');
  const [unit, setUnit] = React.useState('pcs');
  const [stockQty, setStockQty] = React.useState(10);
  const [minStock, setMinStock] = React.useState(5);
  const [costPrice, setCostPrice] = React.useState(10_000);
  const [sellPrice, setSellPrice] = React.useState(15_000);

  // Stock Adjust / Opname Modal
  const [opnameTarget, setOpnameTarget] = React.useState<Product | null>(null);
  const [opnameMode, setOpnameMode] = React.useState<'opname' | 'adjust'>('opname');
  const [opnameQty, setOpnameQty] = React.useState(0);
  const [opnameNotes, setOpnameNotes] = React.useState('');

  const canWrite = session ? hasPermission(session.role, 'inventory:write') : false;
  const canOpname = session ? hasPermission(session.role, 'inventory:opname') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [pList, cList, aList, mList] = await Promise.all([
        container.inventory.listProducts(ctx, search),
        container.inventory.listCategories(ctx),
        container.inventory.listAlerts(ctx, true),
        container.inventory.listMovements(ctx),
      ]);
      setProducts(pList);
      setCategories(cList);
      setAlerts(aList);
      setMovements(mList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat persediaan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, search]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.inventory.createProduct(ctx, {
        sku,
        name,
        category_id: categoryId || null,
        unit,
        stock_qty: Math.round(stockQty),
        min_stock_qty: Math.round(minStock),
        cost_price_idr: Math.round(costPrice),
        sell_price_idr: Math.round(sellPrice),
      });
      setProdModalOpen(false);
      setSku('');
      setName('');
      bumpRevision();
      notify({ type: 'success', title: 'Produk baru ditambahkan ke persediaan' });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal menyimpan produk', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !opnameTarget) return;
    try {
      if (opnameMode === 'opname') {
        await container.inventory.performStockOpname(ctx, opnameTarget.id, Math.round(opnameQty), opnameNotes);
      } else {
        await container.inventory.adjustStock(ctx, {
          productId: opnameTarget.id,
          movementType: opnameQty >= 0 ? 'in' : 'out',
          quantityDelta: Math.round(opnameQty),
          referenceType: 'manual_adjustment',
          referenceId: `ADJ-${Date.now().toString().slice(-6)}`,
          notes: opnameNotes || 'Penyesuaian stok manual',
        });
      }
      setOpnameTarget(null);
      setOpnameNotes('');
      bumpRevision();
      notify({ type: 'success', title: 'Perubahan stok & audit trail tercatat' });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal memperbarui stok', description: err instanceof Error ? err.message : undefined });
    }
  };

  const productMap = new Map(products.map((p) => [p.id, p]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Persediaan & Stock Opname"
        subtitle="Setiap mutasi stok wajib memiliki referensi transaksi, audit trail, dan peringatan otomatis stok minimum."
        actions={
          canWrite ? (
            <Button variant="accent" size="sm" onClick={() => setProdModalOpen(true)}>
              <Plus className="h-4 w-4" /> Tambah Produk
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'products'
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            Katalog Produk ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'alerts'
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            Peringatan Stok ({alerts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'movements'
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            Riwayat Mutasi ({movements.length})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input className="pl-9" placeholder="Cari SKU atau nama..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat persediaan..." />
      ) : tab === 'products' ? (
        products.length === 0 ? (
          <EmptyState
            icon={<Package className="h-6 w-6" />}
            title="Belum ada produk di persediaan"
            description="Tambahkan SKU produk beserta batas minimum agar sistem bisa membuat tugas restock otomatis."
            action={canWrite ? <Button variant="accent" onClick={() => setProdModalOpen(true)}>+ Tambah Produk</Button> : undefined}
          />
        ) : (
          <Card className="overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-muted/45 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">SKU</th>
                    <th className="py-2.5 px-2.5 min-w-[160px]">Produk</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Stok / Min</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Harga Beli</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Harga Jual</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Kondisi</th>
                    <th className="py-2.5 pl-2.5 pr-4 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {products.map((p) => {
                    const isLow = p.stock_qty <= p.min_stock_qty;
                    return (
                      <tr key={p.id} className="transition-colors hover:bg-muted/35">
                        <td className="py-2.5 pl-4 pr-3 font-mono font-bold whitespace-nowrap">{p.sku}</td>
                        <td className="py-2.5 px-2.5">
                          <p className="font-bold text-foreground">{p.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {p.category_id ? catMap.get(p.category_id) : 'Umum'}
                          </p>
                        </td>
                        <td className="py-2.5 px-2.5 font-semibold whitespace-nowrap">
                          {p.stock_qty} / {p.min_stock_qty} {p.unit}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap text-muted-foreground">{formatRupiah(p.cost_price_idr)}</td>
                        <td className="py-2.5 px-2.5 font-semibold whitespace-nowrap">{formatRupiah(p.sell_price_idr)}</td>
                        <td className="py-2.5 px-2.5">
                          <Badge variant={p.stock_qty <= 0 ? 'destructive' : isLow ? 'amber' : 'teal'}>
                            {p.stock_qty <= 0 ? 'Habis' : isLow ? 'Menipis' : 'Aman'}
                          </Badge>
                        </td>
                        <td className="py-2.5 pl-2.5 pr-4 text-right space-x-1 whitespace-nowrap">
                          {canWrite && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setOpnameTarget(p);
                                setOpnameMode('adjust');
                                setOpnameQty(0);
                              }}
                            >
                              <ArrowUpDown className="h-3.5 w-3.5" /> Mutasi
                            </Button>
                          )}
                          {canOpname && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setOpnameTarget(p);
                                setOpnameMode('opname');
                                setOpnameQty(p.stock_qty);
                              }}
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" /> Opname
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )
      ) : tab === 'alerts' ? (
        <Card>
          <CardContent className="p-4">
            {alerts.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">
                Seluruh stok berada di atas batas minimum.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {alerts.map((a) => (
                  <div key={a.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-[#F4B942] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{a.product_name}</p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          Stok saat ini: {a.current_qty} (Minimum: {a.min_stock_qty})
                        </p>
                      </div>
                    </div>
                    <Badge variant={a.severity === 'critical' ? 'destructive' : 'amber'}>
                      {a.severity === 'critical' ? 'Stok Habis' : 'Perlu Restock'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-muted/45 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Waktu</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap">Produk</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap">Jenis</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap">Perubahan</th>
                  <th className="py-2.5 px-2.5 whitespace-nowrap">Referensi</th>
                  <th className="py-2.5 pl-2.5 pr-4 whitespace-nowrap">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {movements.map((m) => (
                  <tr key={m.id} className="transition-colors hover:bg-muted/35">
                    <td className="py-2.5 pl-4 pr-3 whitespace-nowrap text-muted-foreground">{formatDateTime(m.movement_at, tz)}</td>
                    <td className="py-2.5 px-2.5 font-semibold">{productMap.get(m.product_id)?.name ?? m.product_id}</td>
                    <td className="py-2.5 px-2.5"><Badge variant="neutral">{m.movement_type}</Badge></td>
                    <td className="py-2.5 px-2.5 font-bold whitespace-nowrap">
                      {m.stock_before} → {m.stock_after} ({m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta})
                    </td>
                    <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">{m.reference_type}: {m.reference_id}</td>
                    <td className="py-2.5 pl-2.5 pr-4 text-muted-foreground">{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Add Product Modal */}
      <Modal open={prodModalOpen} onOpenChange={setProdModalOpen} title="Tambah Produk Persediaan">
        <form onSubmit={(e) => void handleCreateProduct(e)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="prd-sku">SKU (Unik) *</Label>
              <Input id="prd-sku" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="KOPI-001" required />
            </div>
            <div>
              <Label htmlFor="prd-cat">Kategori</Label>
              <Select id="prd-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Umum</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="prd-name">Nama Produk *</Label>
            <Input id="prd-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label htmlFor="prd-unit">Satuan</Label>
              <Input id="prd-unit" value={unit} onChange={(e) => setUnit(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="prd-qty">Stok Awal</Label>
              <Input id="prd-qty" type="number" min={0} value={stockQty} onChange={(e) => setStockQty(Number(e.target.value))} required />
            </div>
            <div>
              <Label htmlFor="prd-min">Stok Minimum</Label>
              <Input id="prd-min" type="number" min={0} value={minStock} onChange={(e) => setMinStock(Number(e.target.value))} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="prd-cost">Harga Beli (Rp)</Label>
              <Input id="prd-cost" type="number" min={0} step={500} value={costPrice} onChange={(e) => setCostPrice(Number(e.target.value))} required />
            </div>
            <div>
              <Label htmlFor="prd-sell">Harga Jual (Rp)</Label>
              <Input id="prd-sell" type="number" min={0} step={500} value={sellPrice} onChange={(e) => setSellPrice(Number(e.target.value))} required />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setProdModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Produk</Button>
          </div>
        </form>
      </Modal>

      {/* Opname / Adjust Modal */}
      <Modal
        open={Boolean(opnameTarget)}
        onOpenChange={(o) => {
          if (!o) setOpnameTarget(null);
        }}
        title={opnameMode === 'opname' ? `Stock Opname: ${opnameTarget?.name ?? ''}` : `Mutasi Stok: ${opnameTarget?.name ?? ''}`}
        description={`Stok tercatat sistem: ${opnameTarget?.stock_qty ?? 0} ${opnameTarget?.unit ?? ''}`}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleStockSubmit(e)} className="space-y-3">
          <div>
            <Label htmlFor="stk-val">
              {opnameMode === 'opname'
                ? 'Jumlah Hitung Fisik Aktual *'
                : 'Selisih Penyesuaian (+/- angka bulat, mis. +10 atau -3) *'}
            </Label>
            <Input
              id="stk-val"
              type="number"
              value={opnameQty}
              onChange={(e) => setOpnameQty(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <Label htmlFor="stk-note">Catatan / Alasan *</Label>
            <Input id="stk-note" value={opnameNotes} onChange={(e) => setOpnameNotes(e.target.value)} placeholder="Contoh: Hasil hitung gudang mingguan" required />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpnameTarget(null)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Perubahan Stok</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
