import { CheckSquare, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import * as React from 'react';
import type { SalesOrderBundle } from '@/application/services/sales.service';
import type { CashAccount, Customer, Product, SalesOrderStatus } from '@/domain/entities/types';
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

interface DraftOrderLine {
  product_id: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  unit: string;
  unit_price_idr: number;
}

const ORDER_STATUS_LABELS: Record<SalesOrderStatus, string> = {
  draft: 'Draft',
  confirmed: 'Dikonfirmasi',
  processing: 'Diproses',
  ready: 'Siap Kirim/Ambil',
  delivered: 'Terkirim',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
};

export const SalesPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);

  const [orders, setOrders] = React.useState<SalesOrderBundle[]>([]);
  const [customers, setCustomers] = React.useState<Customer[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [cashAccounts, setCashAccounts] = React.useState<CashAccount[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = React.useState('');
  const [customerName, setCustomerName] = React.useState('');
  const [orderDate, setOrderDate] = React.useState(todayIsoDate);
  const [discountIdr, setDiscountIdr] = React.useState(0);
  const [paymentStatus, setPaymentStatus] = React.useState<'unpaid' | 'partial' | 'paid'>('paid');
  const [cashAccountId, setCashAccountId] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<DraftOrderLine[]>([]);

  // Quick line picker
  const [pickProductId, setPickProductId] = React.useState('');
  const [customItemName, setCustomItemName] = React.useState('');
  const [pickQty, setPickQty] = React.useState(1);
  const [pickPrice, setPickPrice] = React.useState(0);

  const canWrite = session ? hasPermission(session.role, 'sales:write') : false;

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [oList, cList, pList, cashList] = await Promise.all([
        container.sales.listOrders(ctx),
        container.customers.listCustomers(ctx),
        container.inventory.listProducts(ctx),
        container.finance.listCashAccounts(ctx).catch(() => []),
      ]);
      setOrders(oList);
      setCustomers(cList);
      setProducts(pList);
      setCashAccounts(cashList);
      if (cashList.length > 0 && !cashAccountId) {
        setCashAccountId(cashList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat pesanan penjualan.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, cashAccountId]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleAddLine = () => {
    if (pickProductId) {
      const prod = products.find((p) => p.id === pickProductId);
      if (!prod) return;
      setLines((prev) => [
        ...prev,
        {
          product_id: prod.id,
          product_name: prod.name,
          sku: prod.sku,
          quantity: Math.max(1, Math.round(pickQty)),
          unit: prod.unit,
          unit_price_idr: Math.max(0, Math.round(pickPrice || prod.sell_price_idr)),
        },
      ]);
      setPickProductId('');
      setPickQty(1);
      setPickPrice(0);
    } else if (customItemName.trim()) {
      setLines((prev) => [
        ...prev,
        {
          product_id: null,
          product_name: customItemName.trim(),
          sku: 'CUSTOM',
          quantity: Math.max(1, Math.round(pickQty)),
          unit: 'pcs',
          unit_price_idr: Math.max(0, Math.round(pickPrice)),
        },
      ]);
      setCustomItemName('');
      setPickQty(1);
      setPickPrice(0);
    }
  };

  const subtotal = lines.reduce((sum, l) => sum + l.quantity * l.unit_price_idr, 0);
  const grandTotal = Math.max(0, subtotal - Math.round(discountIdr || 0));

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    if (lines.length === 0) {
      notify({ type: 'error', title: 'Tambahkan minimal 1 produk ke pesanan' });
      return;
    }
    try {
      const cust = customers.find((c) => c.id === selectedCustomerId);
      const res = await container.sales.createOrder(
        ctx,
        {
          customer_id: cust?.id ?? null,
          customer_name: cust?.name || customerName.trim() || 'Pelanggan Umum',
          order_date: orderDate,
          discount_idr: Math.round(discountIdr || 0),
          payment_status: paymentStatus,
          processing_notes: notes,
          items: lines,
        },
        {
          deductStock: true,
          recordPaymentCashAccountId: paymentStatus === 'paid' ? cashAccountId || null : null,
        },
      );
      setModalOpen(false);
      setLines([]);
      setCustomerName('');
      setSelectedCustomerId('');
      setDiscountIdr(0);
      setNotes('');
      bumpRevision();
      notify({
        type: 'success',
        title: `Pesanan ${res.order.order_number} berhasil dibuat`,
        description: 'Stok diperbarui & tugas persiapan pesanan otomatis dibuat.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal membuat pesanan',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Penjualan & Pesanan"
        subtitle="Setiap pesanan terhubung otomatis dengan tugas persiapan, pengurangan stok, dan pencatatan kas."
        actions={
          canWrite ? (
            <Button variant="accent" size="sm" onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Pesanan Baru
            </Button>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat daftar pesanan..." />
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag className="h-6 w-6" />}
          title="Belum ada pesanan penjualan"
          description="Buat pesanan pelanggan pertama Anda untuk mengotomatiskan tugas persiapan dan pemotongan stok."
          action={
            canWrite ? (
              <Button variant="accent" onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" /> Catat Pesanan Pertama
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {orders.map(({ order, items }) => (
            <Card key={order.id} className="transition-colors hover:border-foreground/15">
              <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-foreground">{order.order_number}</span>
                    <Badge variant="navy">{order.customer_name}</Badge>
                    <Badge variant={order.payment_status === 'paid' ? 'teal' : 'amber'}>
                      {order.payment_status === 'paid' ? 'Lunas' : order.payment_status === 'partial' ? 'DP/Sebagian' : 'Belum Bayar'}
                    </Badge>
                    {order.linked_task_id && (
                      <Badge variant="blue">
                        <CheckSquare className="h-3 w-3" /> Tugas Terhubung
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Tanggal: {formatDate(order.order_date)} • {items.map((i) => `${i.product_name} ×${i.quantity}`).join(', ')}
                  </p>
                  {order.processing_notes && (
                    <p className="text-xs text-muted-foreground">Catatan: {order.processing_notes}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0">
                  <div className="lg:text-right">
                    <p className="text-[11px] text-muted-foreground">Total</p>
                    <p className="text-base font-bold tabular-nums text-[#137C66] dark:text-[#20A88A]">
                      {formatRupiah(order.total_idr)}
                    </p>
                  </div>
                  {canWrite ? (
                    <Select
                      aria-label={`Status pesanan ${order.order_number}`}
                      value={order.status}
                      className="w-40 h-8 sm:h-8 text-xs"
                      onChange={async (e) => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        await container.sales.updateOrderStatus(
                          ctx,
                          order.id,
                          e.target.value as SalesOrderStatus,
                        );
                        bumpRevision();
                        notify({ type: 'success', title: `Status ${order.order_number} diperbarui` });
                      }}
                    >
                      {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge variant="neutral">{ORDER_STATUS_LABELS[order.status]}</Badge>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create Order Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="Catat Pesanan Penjualan Baru"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={(e) => void handleCreateOrder(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="so-cust-select">Pilih Pelanggan Terdaftar</Label>
              <Select
                id="so-cust-select"
                value={selectedCustomerId}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  const found = customers.find((c) => c.id === e.target.value);
                  if (found) setCustomerName(found.name);
                }}
              >
                <option value="">— Pelanggan Umum / Tulis Manual —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone || '-'})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="so-cust-name">Nama Pelanggan *</Label>
              <Input
                id="so-cust-name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nama pembeli"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="so-date">Tanggal Pesanan</Label>
              <Input id="so-date" type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="so-pay">Status Pembayaran</Label>
              <Select
                id="so-pay"
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as 'unpaid' | 'partial' | 'paid')}
              >
                <option value="paid">Lunas (Catat ke Kas)</option>
                <option value="partial">DP / Sebagian</option>
                <option value="unpaid">Belum Dibayar</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="so-cash">Akun Kas (jika Lunas)</Label>
              <Select
                id="so-cash"
                value={cashAccountId}
                disabled={paymentStatus !== 'paid'}
                onChange={(e) => setCashAccountId(e.target.value)}
              >
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* Add Line Item */}
          <div className="rounded-xl border border-border p-3 bg-muted/30 space-y-2.5">
            <p className="text-xs font-bold">Tambah Item Pesanan</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <Select
                className="sm:col-span-2"
                value={pickProductId}
                onChange={(e) => {
                  setPickProductId(e.target.value);
                  const prod = products.find((p) => p.id === e.target.value);
                  if (prod) setPickPrice(prod.sell_price_idr);
                }}
              >
                <option value="">— Pilih dari Persediaan (atau item custom) —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stok: {p.stock_qty} • {formatRupiah(p.sell_price_idr)})
                  </option>
                ))}
              </Select>
              {!pickProductId && (
                <Input
                  className="sm:col-span-2"
                  placeholder="Nama item manual / jasa"
                  value={customItemName}
                  onChange={(e) => setCustomItemName(e.target.value)}
                />
              )}
              <Input
                type="number"
                min={1}
                value={pickQty}
                onChange={(e) => setPickQty(Number(e.target.value))}
                placeholder="Qty"
              />
              <Input
                type="number"
                min={0}
                step={500}
                value={pickPrice}
                onChange={(e) => setPickPrice(Number(e.target.value))}
                placeholder="Harga Rp"
              />
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={handleAddLine}>
              + Masukkan Item
            </Button>

            {lines.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-border">
                {lines.map((l, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs bg-card rounded-lg px-2.5 py-2 border border-border">
                    <span>
                      <strong>{l.product_name}</strong> ({l.quantity} {l.unit} × {formatRupiah(l.unit_price_idr)})
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-bold">{formatRupiah(l.quantity * l.unit_price_idr)}</span>
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-600 cursor-pointer"
                        aria-label="Hapus item"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <Label htmlFor="so-disc">Diskon (Rp)</Label>
              <Input
                id="so-disc"
                type="number"
                min={0}
                step={1000}
                value={discountIdr}
                onChange={(e) => setDiscountIdr(Number(e.target.value))}
              />
            </div>
            <div className="rounded-lg bg-[#DFF5EF] dark:bg-[#123d35] p-3 text-right">
              <p className="text-[11px] font-semibold">Total Akhir Pesanan</p>
              <p className="text-lg font-extrabold text-[#102D46] dark:text-[#6ee7cb]">
                {formatRupiah(grandTotal)}
              </p>
            </div>
          </div>

          <div>
            <Label htmlFor="so-notes">Catatan Pemrosesan</Label>
            <Textarea id="so-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Instruksi pengemasan / pengiriman..." />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">Simpan Pesanan</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
