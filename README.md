# TaskFlow UMKM

> **"Atur Pekerjaan. Otomatiskan Proses. Kembangkan Usaha."**

**TaskFlow UMKM** adalah sistem **Integrated Business Productivity and Automation System** berbasis **Offline-First & Local-First** untuk UMKM Indonesia, tersedia untuk **Responsive Web PWA** dan **Android (Capacitor + SQLite)** dari satu codebase domain TypeScript.

---

## Fitur Utama

### 1. Produktivitas Inti (Prioritas Utama)
- **Manajemen Tugas:** Tampilan *List*, *Kanban*, *Kalender Tugas*, *Tugas Saya*, dan *Terlambat*; prioritas (`Rendah`, `Normal`, `Tinggi`, `Mendesak`), status (`Backlog`, `Todo`, `In Progress`, `Review`, `Completed`, `Cancelled`), checklist, label berwarna, komentar, lampiran lokal (validasi ukuran & MIME), riwayat perubahan, serta **tugas berulang otomatis**.
- **Manajemen Proyek:** Target, anggaran opsional (Rupiah), anggota tim, daftar tugas, dan **progres otomatis** berdasarkan formula terdokumentasi.
- **Kalender & Jadwal:** Tampilan Bulanan, Mingguan, Harian, Agenda, pengingat lokal, tenggat tugas, dan jadwal berulang.
- **Manajemen Tim & RBAC:** 5 peran (`Owner`, `Administrator`, `Supervisor`, `Staff`, `Viewer`) dengan penegakan hak akses di *domain layer*, pemantauan beban kerja, dan riwayat aktivitas.
- **SOP & Catatan Usaha:** 7 template SOP operasional UMKM bawaan, checklist interaktif, versioning dokumen, arsip, serta fitur **Buat Tugas dari SOP**.

### 2. Automation Center (Local Rule Engine)
- 11 Trigger (`task_created`, `task_completed`, `task_overdue`, `deadline_approaching`, `project_created`, `project_deadline_approaching`, `stock_below_minimum`, `new_order_created`, `purchase_received`, `expense_recorded`, `scheduled_event`).
- 8 Field Kondisi (`status`, `priority`, `date`, `category`, `assignee_id`, `stock_value`, `transaction_amount`, `business_id`).
- 9 Aksi Lokal (`create_task`, `update_task`, `assign_task`, `create_reminder`, `create_notification`, `create_follow_up`, `update_status`, `create_restock_task`, `generate_local_report`).
- 7 Template Otomatisasi UMKM siap pakai.
- Dilengkapi **Idempotency Key**, **Proteksi Infinite Loop**, **Retry Terbatas**, **Uji Simulasi (Dry-Run)**, dan **Log Eksekusi**.

### 3. Modul Bisnis Terintegrasi
- **Pelanggan:** Kontak, segmen, riwayat interaksi, dan follow-up yang otomatis membuat tugas.
- **Penjualan:** Pesanan multi-item Rupiah yang terhubung dengan pengurangan stok, tugas persiapan pesanan, dan pencatatan kas.
- **Persediaan:** SKU unik, kategori, mutasi stok wajib referensi & audit trail, **Stock Opname**, dan peringatan stok minimum yang memicu tugas restock.
- **Pembelian:** Pemasok, Purchase Request (PR), Purchase Order (PO) + tugas penerimaan, serta Goods Receipt yang otomatis menambah stok.
- **Ringkasan Keuangan Sederhana:** Akun kas/bank/e-wallet, pemasukan & pengeluaran (integer Rupiah), anggaran bulanan, dan arus kas sederhana (terpisah secara tegas dari sistem pembukuan akuntansi double-entry).

### 4. Dashboard, 10 Laporan & Ekspor Offline
- Dashboard KPI dengan filter periode, proyek, dan anggota serta visualisasi Recharts.
- 10 laporan dinamis langsung dari database lokal dengan ekspor **PDF**, **XLSX**, **CSV**, dan **JSON**.

### 5. Offline-First, Multi-Usaha, Keamanan, Backup & Lisensi
- **Penyimpanan Lokal 51 Tabel:** IndexedDB (`Dexie.js`) di Web PWA dan SQLite (`@capacitor-community/sqlite`) di Android dengan migrasi berversi (`schema_migrations`).
- **Isolasi Multi-Usaha:** Seluruh data operasional dipisahkan secara ketat per `business_id`.
- **Keamanan Lokal:** Password & PIN opsional di-hash menggunakan `PBKDF2-SHA256`.
- **Backup & Restore:** Full/Selective JSON dan **AES-256-GCM Encrypted Backup** dengan checksum `SHA-256`, validasi tamper, pratinjau restore, dan resolusi konflik.
- **Lisensi Offline:** Verifikasi tanda tangan digital **ECDSA P-256** lokal (hanya *public key* di aplikasi; alat penerbit terpisah di `tools/license-issuer/`) dengan kebijakan **Non-Lockout** (ekspor & restore selalu terbuka).
- **Sinkronisasi Online Multi-Perangkat (Opsional — Supabase + Vercel):** Tetap 100% offline-first, sekaligus mendukung kolaborasi tim lintas perangkat melalui `supabase/schema.sql` dengan penegakan RBAC per peran di level PostgreSQL, kode/link undangan `TFJOIN:...`, serta kendali penuh & pencabutan akses perangkat jarak jauh (*kill-switch*) di tangan Owner.

---

## Quick Start

```bash
# 1. Instal dependensi
npm install

# 2. Jalankan mode development
npm run dev

# 3. Jalankan pengujian unit, integrasi & keamanan
npm test

# 4. Build produksi Web PWA (offline-first)
npm run build

# 5. Jalankan pengujian E2E & offline Playwright
npm run test:e2e

# 6. Sinkronisasi & Build Android APK
npm run android:build
```

---

## Dokumentasi Lengkap

- [Panduan Deploy Online (Supabase Free + Vercel) & Sinkronisasi Tim Multi-Perangkat](docs/DEPLOY_SUPABASE_VERCEL.md)
- [Arsitektur & Skema 51 Tabel](docs/ARCHITECTURE.md)
- [Panduan Instalasi & Build PWA / Android APK](docs/INSTALLATION.md)
- [Panduan Penggunaan Aplikasi](docs/USER_GUIDE.md)
- [Dokumentasi Lisensi Offline & CLI Penerbit](docs/LICENSING.md)
- [Kebijakan Privasi (Privacy Policy)](docs/PRIVACY_POLICY.md)
- [Release Checklist](docs/RELEASE_CHECKLIST.md)