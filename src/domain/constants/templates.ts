import type {
  AutomationActionType,
  AutomationConditionField,
  AutomationConditionOperator,
  AutomationTriggerType,
  BusinessCategory,
} from '../entities/types';

export const BRAND_TOKENS = {
  navy: '#16324F',
  deepNavy: '#102D46',
  teal: '#20A88A',
  softTeal: '#DFF5EF',
  amber: '#F4B942',
  white: '#FFFFFF',
  background: '#F4F6F8',
} as const;

export const BUSINESS_CATEGORIES: { value: BusinessCategory; label: string }[] = [
  { value: 'kuliner', label: 'Kuliner & F&B' },
  { value: 'retail', label: 'Retail & Toko' },
  { value: 'perdagangan', label: 'Perdagangan Umum' },
  { value: 'jasa', label: 'Jasa & Layanan' },
  { value: 'produksi_rumahan', label: 'Produksi Rumahan / Kerajinan' },
  { value: 'reseller_distributor', label: 'Reseller & Distributor' },
  { value: 'lainnya', label: 'Usaha Kecil Lainnya' },
];

export const INDONESIA_TIMEZONES = [
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar — UTC+8)' },
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta — UTC+7)' },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura — UTC+9)' },
] as const;

export interface SopTemplateDefinition {
  templateKey: string;
  code: string;
  title: string;
  category: string;
  summary: string;
  steps: { title: string; instruction: string; is_required: boolean }[];
}

export const DEFAULT_SOP_TEMPLATES: readonly SopTemplateDefinition[] = [
  {
    templateKey: 'sop_pembukaan_usaha',
    code: 'SOP-OPS-001',
    title: 'SOP Pembukaan Usaha Harian',
    category: 'Operasional Harian',
    summary: 'Checklist wajib sebelum toko atau outlet mulai menerima pelanggan setiap hari.',
    steps: [
      { title: 'Buka area kerja & cek keamanan', instruction: 'Periksa kunci pintu, listrik, pencahayaan, dan kebersihan area depan.', is_required: true },
      { title: 'Verifikasi kas awal harian', instruction: 'Hitung uang modal kasir dan cocokkan dengan saldo kas di TaskFlow.', is_required: true },
      { title: 'Cek ketersediaan stok harian', instruction: 'Pastikan produk utama tersedia dan tidak berada di bawah stok minimum.', is_required: true },
      { title: 'Tinjau daftar tugas & pesanan hari ini', instruction: 'Buka modul Produktivitas dan Penjualan untuk melihat target prioritas.', is_required: true },
    ],
  },
  {
    templateKey: 'sop_penutupan_usaha',
    code: 'SOP-OPS-002',
    title: 'SOP Penutupan Usaha Harian',
    category: 'Operasional Harian',
    summary: 'Langkah penutupan harian untuk memastikan kas, stok, dan area kerja aman.',
    steps: [
      { title: 'Rekap penjualan & transaksi kas', instruction: 'Cocokkan pemasukan dan pengeluaran harian di modul Keuangan.', is_required: true },
      { title: 'Perbarui status tugas harian', instruction: 'Tandai tugas selesai dan jadwalkan ulang tugas yang tertunda.', is_required: true },
      { title: 'Rapikan stok dan simpan bahan', instruction: 'Pastikan bahan baku dan produk tersimpan aman sesuai standar.', is_required: true },
      { title: 'Matikan peralatan & kunci tempat usaha', instruction: 'Pastikan kompor/listrik non-esensial mati dan seluruh pintu terkunci.', is_required: true },
    ],
  },
  {
    templateKey: 'sop_pemeriksaan_stok',
    code: 'SOP-INV-003',
    title: 'SOP Pemeriksaan Stok Berkala',
    category: 'Persediaan',
    summary: 'Prosedur pemeriksaan fisik stok untuk mencegah selisih dan kekosongan barang.',
    steps: [
      { title: 'Siapkan daftar SKU aktif', instruction: 'Buka modul Persediaan dan sortir berdasarkan kategori produk.', is_required: true },
      { title: 'Hitung stok fisik di rak dan gudang', instruction: 'Catat jumlah fisik aktual tanpa melihat angka sistem terlebih dahulu.', is_required: true },
      { title: 'Input hasil stock opname', instruction: 'Masukkan jumlah fisik melalui fitur Stock Opname agar tercatat di audit trail.', is_required: true },
      { title: 'Tindak lanjuti barang di bawah minimum', instruction: 'Buat Purchase Request atau tugas restock untuk barang menipis.', is_required: true },
    ],
  },
  {
    templateKey: 'sop_penerimaan_barang',
    code: 'SOP-PRC-004',
    title: 'SOP Penerimaan Barang dari Pemasok',
    category: 'Pembelian',
    summary: 'Standar verifikasi jumlah, kualitas, dan pencatatan barang masuk dari pemasok.',
    steps: [
      { title: 'Cocokkan surat jalan dengan Purchase Order', instruction: 'Pastikan nomor PO, nama barang, dan jumlah sesuai pesanan.', is_required: true },
      { title: 'Periksa kondisi fisik & tanggal kedaluwarsa', instruction: 'Pisahkan barang rusak atau tidak layak sebelum diterima.', is_required: true },
      { title: 'Catat Penerimaan Barang (Goods Receipt)', instruction: 'Konfirmasi penerimaan di modul Pembelian agar stok otomatis bertambah.', is_required: true },
      { title: 'Simpan bukti nota & jadwalkan pembayaran', instruction: 'Catat transaksi keuangan jika sudah dibayar atau buat pengingat jatuh tempo.', is_required: true },
    ],
  },
  {
    templateKey: 'sop_pemrosesan_pesanan',
    code: 'SOP-SLS-005',
    title: 'SOP Pemrosesan Pesanan Pelanggan',
    category: 'Penjualan',
    summary: 'Alur penanganan pesanan dari konfirmasi hingga serah terima ke pelanggan.',
    steps: [
      { title: 'Verifikasi detail pesanan & stok', instruction: 'Pastikan item, jumlah, alamat, dan ketersediaan stok akurat.', is_required: true },
      { title: 'Siapkan dan kemas pesanan', instruction: 'Selesaikan tugas persiapan pesanan yang otomatis dibuat oleh sistem.', is_required: true },
      { title: 'Cek ulang kualitas sebelum kirim', instruction: 'Pastikan kelengkapan item dan label pengiriman tidak tertukar.', is_required: true },
      { title: 'Perbarui status pesanan & kirim konfirmasi', instruction: 'Ubah status ke Selesai dan jadwalkan follow-up kepuasan pelanggan.', is_required: true },
    ],
  },
  {
    templateKey: 'sop_kebersihan_tempat',
    code: 'SOP-HSE-006',
    title: 'SOP Kebersihan Tempat Usaha',
    category: 'Kebersihan & K3',
    summary: 'Panduan standar kebersihan harian area pelayanan, produksi, dan penyimpanan.',
    steps: [
      { title: 'Bersihkan area etalase dan kasir', instruction: 'Lap permukaan meja, rak display, dan area tunggu pelanggan.', is_required: true },
      { title: 'Sanitasi area produksi / dapur', instruction: 'Cuci peralatan, bersihkan meja kerja, dan pastikan tidak ada sisa bahan.', is_required: true },
      { title: 'Buang sampah dan ganti plastik', instruction: 'Pisahkan sampah basah dan kering sebelum jam tutup.', is_required: true },
      { title: 'Periksa ventilasi dan tempat penyimpanan', instruction: 'Pastikan gudang kering, bebas hama, dan tertata rapi.', is_required: false },
    ],
  },
  {
    templateKey: 'sop_pelayanan_pelanggan',
    code: 'SOP-CRM-007',
    title: 'SOP Pelayanan & Penanganan Pelanggan',
    category: 'Pelayanan Pelanggan',
    summary: 'Standar komunikasi ramah, cepat tanggap, dan pencatatan keluhan pelanggan.',
    steps: [
      { title: 'Sambut pelanggan dengan ramah', instruction: 'Berikan salam dan dengarkan kebutuhan pelanggan secara aktif.', is_required: true },
      { title: 'Berikan informasi produk & harga transparan', instruction: 'Jelaskan spesifikasi, ketersediaan, dan estimasi waktu pengerjaan.', is_required: true },
      { title: 'Catat interaksi penting di modul Pelanggan', instruction: 'Simpan preferensi, komplain, atau permintaan khusus pelanggan.', is_required: true },
      { title: 'Lakukan follow-up pasca pembelian', instruction: 'Hubungi pelanggan dalam 2-3 hari untuk memastikan kepuasan.', is_required: true },
    ],
  },
];

export interface AutomationTemplateDefinition {
  templateKey: string;
  name: string;
  description: string;
  triggerType: AutomationTriggerType;
  triggerConfig: Record<string, unknown>;
  conditions: {
    field: AutomationConditionField;
    operator: AutomationConditionOperator;
    expectedValue: string;
  }[];
  actions: {
    actionType: AutomationActionType;
    config: Record<string, unknown>;
  }[];
  scheduleCronHint?: string;
}

export const DEFAULT_AUTOMATION_TEMPLATES: readonly AutomationTemplateDefinition[] = [
  {
    templateKey: 'tpl_pengingat_tugas',
    name: 'Pengingat Tugas Mendekati Tenggat',
    description: 'Otomatis membuat pengingat dan notifikasi lokal ketika tugas prioritas tinggi/mendesak dibuat atau mendekati tenggat.',
    triggerType: 'deadline_approaching',
    triggerConfig: { hours_before: 24 },
    conditions: [{ field: 'priority', operator: 'in', expectedValue: 'high,urgent,normal' }],
    actions: [
      {
        actionType: 'create_reminder',
        config: { titleTemplate: 'Tenggat mendekat: {{title}}', messageTemplate: 'Segera selesaikan tugas "{{title}}" sebelum jatuh tempo.' },
      },
      {
        actionType: 'create_notification',
        config: { titleTemplate: 'Pengingat Tenggat Tugas', bodyTemplate: 'Tugas "{{title}}" akan segera jatuh tempo.' },
      },
    ],
  },
  {
    templateKey: 'tpl_tugas_stok_ulang',
    name: 'Tugas Stok Ulang Otomatis',
    description: 'Membuat tugas restock prioritas tinggi dan notifikasi ketika stok produk turun di bawah batas minimum.',
    triggerType: 'stock_below_minimum',
    triggerConfig: {},
    conditions: [],
    actions: [
      {
        actionType: 'create_restock_task',
        config: {
          titleTemplate: 'Restock: {{productName}} (Stok {{currentQty}}/{{minStockQty}})',
          priority: 'high',
        },
      },
      {
        actionType: 'create_notification',
        config: {
          titleTemplate: 'Peringatan Stok Minimum',
          bodyTemplate: 'Stok {{productName}} tersisa {{currentQty}} {{unit}} (minimum {{minStockQty}}).',
        },
      },
    ],
  },
  {
    templateKey: 'tpl_followup_pelanggan',
    name: 'Follow-up Pelanggan Setelah Pesanan',
    description: 'Membuat jadwal follow-up pelanggan secara otomatis 2 hari setelah pesanan baru dibuat.',
    triggerType: 'new_order_created',
    triggerConfig: {},
    conditions: [{ field: 'transaction_amount', operator: 'gte', expectedValue: '1' }],
    actions: [
      {
        actionType: 'create_follow_up',
        config: {
          titleTemplate: 'Follow-up pesanan {{orderNumber}} — {{customerName}}',
          daysAfter: 2,
          notesTemplate: 'Pastikan pelanggan puas dengan pesanan {{orderNumber}}.',
        },
      },
    ],
  },
  {
    templateKey: 'tpl_persiapan_pesanan',
    name: 'Persiapan Pesanan Baru',
    description: 'Secara otomatis membuat tugas operasional untuk menyiapkan dan mengemas setiap pesanan penjualan baru.',
    triggerType: 'new_order_created',
    triggerConfig: {},
    conditions: [],
    actions: [
      {
        actionType: 'create_task',
        config: {
          titleTemplate: 'Siapkan pesanan {{orderNumber}} ({{customerName}})',
          descriptionTemplate: 'Cek item pesanan {{orderNumber}}, kemas sesuai SOP, dan jadwalkan pengiriman.',
          priority: 'high',
          dueInHours: 12,
        },
      },
    ],
  },
  {
    templateKey: 'tpl_pemeriksaan_stok_mingguan',
    name: 'Pemeriksaan Stok Mingguan',
    description: 'Membuat tugas rutin stock opname mingguan sesuai SOP Pemeriksaan Stok setiap hari Senin.',
    triggerType: 'scheduled_event',
    triggerConfig: { scheduleKey: 'weekly_stock_audit' },
    conditions: [],
    actions: [
      {
        actionType: 'create_task',
        config: {
          titleTemplate: 'Pemeriksaan Stok Mingguan (Stock Opname)',
          descriptionTemplate: 'Jalankan SOP-INV-003 untuk mencocokkan stok fisik dengan sistem.',
          priority: 'normal',
          dueInHours: 48,
        },
      },
    ],
    scheduleCronHint: 'Setiap Senin 08:00',
  },
  {
    templateKey: 'tpl_laporan_aktivitas_harian',
    name: 'Laporan Aktivitas Harian',
    description: 'Menyusun ringkasan laporan produktivitas & operasional lokal harian secara otomatis.',
    triggerType: 'scheduled_event',
    triggerConfig: { scheduleKey: 'daily_activity_report' },
    conditions: [],
    actions: [
      {
        actionType: 'generate_local_report',
        config: {
          reportType: 'daily_activity',
          titleTemplate: 'Ringkasan Aktivitas Harian — {{date}}',
        },
      },
    ],
    scheduleCronHint: 'Setiap Hari 17:30',
  },
  {
    templateKey: 'tpl_pemeriksaan_operasional_bulanan',
    name: 'Pemeriksaan Operasional Bulanan',
    description: 'Membuat tugas evaluasi bulanan untuk meninjau performa proyek, stok, keuangan, dan backup data.',
    triggerType: 'scheduled_event',
    triggerConfig: { scheduleKey: 'monthly_ops_review' },
    conditions: [],
    actions: [
      {
        actionType: 'create_task',
        config: {
          titleTemplate: 'Evaluasi Operasional & Backup Bulanan',
          descriptionTemplate: 'Review laporan produktivitas, arus kas sederhana, stok opname, dan buat backup terenkripsi.',
          priority: 'high',
          dueInHours: 72,
        },
      },
    ],
    scheduleCronHint: 'Tanggal 1 Setiap Bulan 09:00',
  },
];
