# Panduan Penggunaan TaskFlow UMKM

> **Tagline:** *"Atur Pekerjaan. Otomatiskan Proses. Kembangkan Usaha."*

## 1. Memulai Pertama Kali (Onboarding Lokal)
1. Buka TaskFlow UMKM. Pada tab **Buat Usaha Baru**, isi Nama Pemilik, Username, Password lokal (min. 6 karakter), Nama Usaha, Jenis Usaha, dan Zona Waktu (default `Asia/Makassar`).
2. Sistem otomatis membuat database lokal terisolasi dan menyiapkan:
   - 7 Template SOP operasional UMKM.
   - 7 Template Otomatisasi lokal.
   - Akun kas tunai & rekening bank, kategori keuangan, kategori produk, label tugas, dan proyek awal.

## 2. Modul Produktivitas (Prioritas Utama)
- **Pusat Produktivitas:** Kelola tugas dalam 5 tampilan (**Daftar**, **Kanban**, **Kalender Tugas**, **Tugas Saya**, **Terlambat**). Klik judul tugas untuk membuka detail lengkap berisi **Checklist**, **Lampiran Lokal** (maks. 2 MB), **Komentar**, dan **Riwayat Perubahan**.
- **Tugas Berulang:** Centang *Jadikan Tugas Berulang Otomatis* saat membuat tugas. Saat tugas selesai, sistem otomatis membuat jadwal tugas periode berikutnya lengkap dengan checklist kosong.
- **Proyek:** Kelompokkan tugas dan anggota proyek dengan target serta anggaran opsional. Progres dihitung otomatis dari persentase tugas selesai (tidak menghitung tugas berstatus *Dibatalkan*).
- **Kalender:** Tampilan Bulanan, Mingguan, Harian, Agenda, Pengingat lokal, dan jadwal berulang.
- **Tim:** Tambah anggota dengan akun login lokal dan peran (`Owner`, `Administrator`, `Supervisor`, `Staff`, `Viewer`). Pantau beban kerja dan rasio penyelesaian tiap anggota.
- **SOP & Catatan:** Jalankan checklist 7 SOP bawaan (Pembukaan Usaha, Penutupan Usaha, Pemeriksaan Stok, Penerimaan Barang, Pemrosesan Pesanan, Kebersihan, Pelayanan Pelanggan) dan klik **Buat Tugas** untuk mengubah SOP langsung menjadi tugas ber-checklist.

## 3. Automation Center
- Aktifkan/nonaktifkan aturan otomatisasi dengan sakelar switch.
- Gunakan **Uji Simulasi (Dry-Run)** untuk menguji apakah kondisi dan aksi berjalan sesuai harapan tanpa mengubah data usaha.
- Buat aturan baru dengan 11 pilihan Trigger, 8 bidang Kondisi, dan 9 jenis Aksi lokal.
- Setiap eksekusi dilindungi **Idempotency Key** (mencegah duplikasi), **Retry Terbatas** (maks 3x), dan **Proteksi Infinite Loop**.

## 4. Modul Operasional Terintegrasi
- **Pelanggan:** Catat interaksi (WhatsApp, Telepon, Toko, Marketplace) dan buat **Follow-up** yang otomatis masuk sebagai tugas di Pusat Produktivitas.
- **Penjualan:** Catat pesanan multi-item dalam Rupiah. Pesanan otomatis memotong stok persediaan, membuat tugas persiapan pesanan, dan dapat langsung mencatat pemasukan ke akun kas.
- **Persediaan:** Kelola SKU, stok minimum, mutasi stok dengan referensi wajib, dan **Stock Opname**. Jika stok turun hingga `<= stok minimum`, peringatan stok terbuka dan otomatisasi membuat **Tugas Restock**.
- **Pembelian:** Kelola pemasok, Purchase Request (PR), Purchase Order (PO) lengkap dengan tugas penerimaan barang, dan **Terima Barang (Goods Receipt)** yang langsung menambah stok secara transaksional.
- **Keuangan Sederhana:** Kelola saldo akun kas/bank/e-wallet, catat pemasukan & pengeluaran, serta pantau batas anggaran bulanan.

## 5. Dashboard, 10 Laporan & Ekspor
- Buka **Dashboard** untuk memantau KPI harian/mingguan/bulanan beserta grafik status tugas dan arus kas.
- Buka **Laporan** untuk mengakses 10 laporan langsung dari database lokal dan ekspor ke **PDF**, **XLSX**, **CSV**, atau **JSON** secara offline.

## 6. Multi-Usaha, Keamanan PIN & Backup Terenkripsi
- Buka **Pengaturan > Profil & Multi-Usaha** untuk menambah usaha baru (terisolasi per `business_id`) dan berpindah usaha lewat menu pemilih usaha di sidebar.
- Buka **Pengaturan > Keamanan & PIN** untuk mengaktifkan PIN kunci layar lokal 4–6 digit.
- Buka **Pengaturan > Backup & Restore** untuk mengunduh backup Full/Selective terenkripsi **AES-256-GCM** dan melihat pratinjau penambahan/konflik sebelum melakukan restore.
