# Release Checklist — TaskFlow UMKM v1.0.0

## 1. Arsitektur & Offline-First
- [x] Zero cloud dependency (tanpa Supabase, Firebase, backend wajib, atau API AI online)
- [x] Pemisahan 6 lapis: `domain`, `application`, `infrastructure`, `storage adapter`, `platform adapter`, `presentation`
- [x] 51 tabel terdefinisi pada Dexie IndexedDB (Web PWA) dan SQLite DDL (Capacitor Android)
- [x] Migrasi skema berversi (`schema_migrations` v1 -> v2) idempoten
- [x] Transaksi database untuk seluruh operasi lintas tabel (register, task/project, inventory, sales, procurement, finance, backup restore, license activation)
- [x] Nominal uang Rupiah menggunakan integer (`*_idr`)

## 2. Fungsionalitas Inti
- [x] Profil multi-usaha dengan isolasi `business_id` di seluruh query
- [x] Autentikasi lokal PBKDF2-SHA256 + PIN opsional + RBAC 5 peran pada domain layer
- [x] Pusat Produktivitas: List, Kanban, Kalender, Tugas Saya, Terlambat, Checklist, Komentar, Lampiran lokal (validasi ukuran & MIME), Label, Riwayat, Tugas Berulang auto-spawn
- [x] Manajemen Proyek dengan formula progres otomatis terdokumentasi
- [x] Kalender Bulanan, Mingguan, Harian, Agenda, Pengingat lokal, dan Jadwal Berulang
- [x] Tim, beban kerja, matriks izin, riwayat aktivitas
- [x] SOP & Catatan: 7 template SOP UMKM, checklist interaktif, versi dokumen, arsip, Buat Tugas dari SOP
- [x] Automation Center: 11 trigger, 8 kondisi, 9 aksi, 7 template UMKM, idempotency key, retry terbatas, proteksi infinite loop, uji simulasi dry-run, log eksekusi
- [x] Modul Terintegrasi: Pelanggan (follow-up -> tugas), Penjualan (pesanan -> stok & tugas), Persediaan (SKU, mutasi ber-referensi, stock opname, peringatan minimum -> restock), Pembelian (pemasok, PR, PO, Goods Receipt -> update stok), Keuangan Sederhana (dipisahkan tegas dari double-entry)
- [x] Dashboard KPI + 10 Laporan dinamis dari DB lokal + Ekspor PDF, XLSX, CSV, JSON

## 3. Keamanan, Backup & Lisensi Offline
- [x] Backup Full & Selective JSON + Enkripsi AES-256-GCM + Checksum SHA-256
- [x] Restore Preview + Deteksi Konflik + Pilihan strategi resolusi konflik
- [x] Lisensi offline tanda tangan digital ECDSA P-256 (hanya public key di `src/`, penerbit terpisah di `tools/license-issuer/`)
- [x] Kebijakan non-lockout: ekspor & restore selalu tersedia
- [x] Tidak ada private key atau secret di source code maupun audit log

## 4. Platform & Pengujian
- [x] `npm run typecheck` lulus tanpa error
- [x] `npm test` (Unit, Integration, Security, Backup/Restore, License, UI Component tests) lulus 100%
- [x] `npm run build` menghasilkan bundle PWA + `manifest.webmanifest` + `sw.js` precaching
- [x] `npm run test:e2e` (Playwright Desktop + Mobile Android + Offline persistence) lulus 100%
- [x] Proyek Android Capacitor (`android/`) disinkronkan dan diverifikasi build APK (`assembleDebug`)

## 5. Sebelum Publikasi Produksi (Operator Action)
- [ ] Jalankan `npm run license:keygen` pada mesin offline penerbit lisensi, ganti JWK public key di `src/infrastructure/crypto/license-public-key.ts`, dan simpan private key di brankas offline.
- [ ] Siapkan Android release keystore untuk menandatangani APK/AAB produksi (`assembleRelease` / `bundleRelease`).
- [ ] Verifikasi instalasi PWA pada HTTPS host/CDN statis Anda.
