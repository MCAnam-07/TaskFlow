# Arsitektur Teknis TaskFlow UMKM

## 1. Prinsip Arsitektur

- **Offline-First & Local-First:** Seluruh fitur utama (produktivitas, proyek, kalender, tim, SOP, otomatisasi, pelanggan, penjualan, stok, pembelian, keuangan sederhana, laporan, backup, lisensi) bekerja tanpa internet dan tanpa ketergantungan layanan cloud (tanpa Supabase, Firebase, backend eksternal, atau API AI online).
- **Single Domain Codebase (Web PWA & Android):** Seluruh logika bisnis berada pada lapisan `domain` dan `application`. Perbedaan platform diisolasi di `infrastructure` melalui `StorageAdapter` dan `PlatformAdapter`.
- **Isolasi Multi-Usaha (Multi-Tenant Lokal):** Seluruh 40 tabel operasional menyimpan `business_id` dan diakses melalui `TenantRepository<K>`, yang memeriksa kecocokan `business_id` di setiap baca, daftar, ubah, dan hapus.
- **RBAC di Domain Layer:** Hak akses 5 peran (`owner`, `administrator`, `supervisor`, `staff`, `viewer`) ditegakkan melalui `assertPermission()` di setiap metode layanan aplikasi, bukan hanya menyembunyikan tombol UI.

## 2. Pemisahan 6 Lapisan

```
src/
├── domain/          # Entitas 51 tabel, error domain, RBAC, kalkulator murni, Zod schemas, ports
├── application/     # 17 Application Services, DomainEventBus, seeder idempoten
├── infrastructure/  # Dexie IndexedDB adapter, Capacitor SQLite adapter, repositories, WebCrypto, PlatformAdapter
├── app/             # Composition root (DI Container)
└── presentation/    # Zustand store, shadcn/ui components, AppShell (Desktop + Mobile), 15 halaman
```

## 3. Desain Database (51 Tabel & Migrasi Berversi)

Kedua adapter (`DexieStorageAdapter` untuk Web/PWA dan `CapacitorSqliteStorageAdapter` untuk Capacitor Android) mengimplementasikan kontrak `StorageAdapter` yang sama untuk 51 tabel:

- **Business (6):** `businesses`, `business_settings`, `users`, `business_members`, `roles`, `permissions`
- **Productivity (7):** `tasks`, `task_checklists`, `task_comments`, `task_attachments`, `task_labels`, `projects`, `project_members`
- **Calendar (4):** `calendars`, `events`, `reminders`, `recurring_schedules`
- **Documents (3):** `notes`, `sop_documents`, `sop_steps`
- **Automation (5):** `automation_rules`, `automation_triggers`, `automation_conditions`, `automation_actions`, `automation_logs`
- **Customer & Sales (6):** `customers`, `customer_interactions`, `follow_ups`, `sales_orders`, `sales_order_items`, `sales_activities`
- **Inventory & Procurement (8):** `product_categories`, `products`, `stock_movements`, `stock_alerts`, `suppliers`, `purchase_requests`, `purchase_orders`, `goods_receipts`
- **Finance (4):** `cash_accounts`, `expense_categories`, `financial_transactions`, `budgets`
- **License & System (8):** `license_records`, `device_activations`, `license_audit_logs`, `audit_logs`, `app_settings`, `backup_history`, `import_history`, `schema_migrations`

Aturan integritas data:
- Primary key UUID v4.
- Kolom audit standar: `created_at`, `updated_at`, `deleted_at`, `created_by`, `version` (optimistic concurrency).
- Seluruh nominal uang Rupiah disimpan sebagai **integer** (`*_idr`), bukan floating point.
- Operasi lintas tabel berjalan di dalam **transaksi database** (`db.transaction` di Dexie, `BEGIN/COMMIT/ROLLBACK` di SQLite).
- Skema migrasi berversi dicatat idempoten di `schema_migrations` (saat ini `v2`).

## 4. Formula Progres Proyek (Terdokumentasi)

Didefinisikan di `src/domain/services/domain-calculators.ts` (`calculateProjectProgress`):

```
eligibleTasks = tugas proyek dengan deleted_at === null DAN status !== 'cancelled'
completedTasks = eligibleTasks dengan status === 'completed'
progressPercent = eligibleTasks.length === 0 ? 0 : Math.round((completedTasks.length / eligibleTasks.length) * 100)
```

## 5. Keamanan & Kriptografi Lokal

- **Hashing Password & PIN:** `PBKDF2-SHA256` (100.000 iterasi, salt acak 16 byte, perbandingan constant-time). Tidak pernah menyimpan plaintext.
- **Backup Terenkripsi:** `AES-256-GCM` (IV acak 12 byte) dengan kunci yang diturunkan dari kata sandi pengguna melalui `PBKDF2-SHA256` (150.000 iterasi, salt acak 16 byte) + checksum `SHA-256`. Kunci enkripsi tidak pernah ditanam di source code.
- **Lisensi Offline:** Tanda tangan digital asimetris `ECDSA P-256 + SHA-256`. Hanya **public key** yang ditanam di aplikasi (`src/infrastructure/crypto/license-public-key.ts`); private key berada terpisah di alat penerbit `tools/license-issuer/`.
- **Redaksi Audit Trail:** Field sensitif (`password`, `token`, `secret`, `passphrase`, `private`) otomatis disensor (`[REDACTED]`) sebelum disimpan ke `audit_logs`.

## 6. Asumsi & Batasan Platform

1. **Background Scheduler:** Sesuai batasan OS Web/Android, pengecekan aturan jadwal (`task_overdue`, `deadline_approaching`, `scheduled_event`, pengingat jatuh tempo) berjalan saat aplikasi dibuka, saat aplikasi kembali aktif (`appStateChange` / `visibilitychange`), dan secara manual melalui tombol *Jalankan Cek Jadwal*, dengan idempotency key harian agar tidak terjadi duplikasi.
2. **Keuangan Sederhana:** Modul Keuangan menyediakan pencatatan arus kas masuk/keluar, saldo akun kas, dan anggaran — bukan pembukuan akuntansi *double-entry* (jurnal umum/neraca).
3. **Lampiran Lokal:** Dibatasi maksimal 2 MB per file dengan validasi MIME type (PNG, JPG, WEBP, PDF, TXT, CSV, JSON) agar performa IndexedDB/SQLite tetap ringan.
