# Panduan Menjalankan TaskFlow UMKM Online di Supabase + Vercel (Gratis \$0)

Panduan ini menjelaskan cara menghubungkan **TaskFlow UMKM** ke **Supabase (Free Tier — \$0 tanpa kartu kredit)** dan mempublikasikannya ke **Vercel** agar anggota tim dapat terhubung dari perangkat masing-masing (HP/Laptop) sesuai **role**, sementara **Owner tetap memegang kendali penuh data** dan aplikasi tetap berjalan **offline-first** saat internet putus.

---

## 1. Jaminan Bebas Tagihan Tidak Terduga
- **Supabase Free Tier (\$0):** Tidak memerlukan kartu kredit. Jika kuota 500 MB database / 5 GB bandwidth penuh, layanan hanya dibatasi — **tidak akan menagih Anda**.
- **Vercel Hobby (\$0):** Gratis untuk deployment dari repository GitHub pribadi tanpa kartu kredit.
- **Catatan Proyek Gratis Supabase:** Supabase otomatis mem-pause proyek gratis jika tidak ada aktivitas sama sekali selama 7 hari berturut-turut (data tidak hilang; cukup klik **Restore** di dashboard Supabase). Tetap gunakan fitur **Backup AES-256-GCM lokal** di TaskFlow UMKM secara berkala.

---

## 2. Langkah 1 — Siapkan Proyek Supabase (3 Menit)

1. Buka [supabase.com](https://supabase.com), daftar/masuk, lalu klik **New Project** (pilih paket **Free — \$0**, region terdekat mis. **Singapore**).
2. Setelah proyek siap, buka menu **SQL Editor** → klik **New query**.
3. Salin seluruh isi file [`supabase/schema.sql`](../supabase/schema.sql) dari repository ini, tempel ke SQL Editor, lalu klik **Run**.
   - File ini membuat 5 tabel sinkronisasi dengan **Row-Level Security (RLS) ketat (`DENY ALL` akses langsung dari browser)** serta 10 fungsi `SECURITY DEFINER` yang menegakkan peran RBAC (`Owner`, `Administrator`, `Supervisor`, `Staff`, `Viewer`) langsung di database PostgreSQL.
4. Buka **Project Settings → API Keys**, lalu salin:
   - **Project URL** (`https://xxxxxxxx.supabase.co`)
   - **Publishable Key** (`sb_publishable_...`) *(atau Legacy `anon` key `eyJ...`)*
   > **PENTING:** **JANGAN PERNAH** menyalin atau menempel **Secret Key (`sb_secret_...`)** atau **`service_role` key** ke Vercel frontend maupun browser!

---

## 3. Langkah 2 — Hubungkan & Deploy ke Vercel (2 Menit)

1. Buka [vercel.com](https://vercel.com), masuk dengan GitHub, klik **Add New → Project**, lalu impor repository **`MCAnam-07/TaskFlow`**.
2. Konfigurasi build otomatis terbaca dari [`vercel.json`](../vercel.json) (`Framework: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
3. Pada bagian **Environment Variables** di Vercel, tambahkan 2 variabel berikut *(opsional — jika dikosongkan, setiap Owner UMKM tetap bisa mengisi Supabase miliknya sendiri lewat menu Pengaturan)*:
   - `VITE_SUPABASE_URL` = `https://xxxxxxxx.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...`
4. Klik **Deploy**. Setelah selesai, Anda mendapatkan URL live HTTPS (mis. `https://taskflow-umkm.vercel.app`) yang siap diinstal sebagai **PWA** di HP & Laptop tim.

---

## 4. Langkah 3 — Alur Kerja Multi-Perangkat (Owner & Tim)

### A. Di Perangkat Owner (Kendali Penuh)
1. Buka URL Vercel TaskFlow UMKM, buat akun **Owner** & profil usaha (atau masuk jika sudah ada).
2. Buka **Pengaturan → Sinkronisasi Online (Supabase)**:
   - Jika variabel Vercel sudah diisi, status otomatis menampilkan **Vercel Env**. Jika belum, tempel URL & Publishable Key lalu klik **Simpan & Uji Koneksi**.
   - Klik **Aktifkan Ruang Kerja Online Usaha Ini** → seluruh data usaha Anda langsung tersinkronisasi aman ke Supabase.
3. Buka menu **Tim**:
   - Tambahkan anggota baru dengan peran sesuai kebutuhan (**Administrator**, **Supervisor**, **Staff Operasional**, atau **Viewer**).
   - Klik tombol **Undang ke Perangkat Lain (Online)** pada kartu anggota → salin **Tautan Gabung 1-Klik** atau **Pesan WhatsApp** lalu kirim ke HP/Laptop staf.

### B. Di Perangkat Anggota Tim (HP / Laptop Lain)
1. Staf cukup klik **Tautan Gabung 1-Klik** (atau buka URL Vercel → pilih tab **Gabung Tim** → tempel kode `TFJOIN:...`).
2. Staf membuat password lokal untuk perangkatnya sendiri lalu klik **Gabung & Sinkronkan Data Usaha**.
3. Data usaha otomatis tertarik ke database lokal perangkat staf, dan menu serta izin tulis otomatis dibatasi persis sesuai **role** yang diberikan Owner:
   - **Viewer:** Hanya baca (*read-only*, ditolak database jika mencoba menulis).
   - **Staff:** Dapat mengerjakan tugas, checklist, catatan, pelanggan, pesanan penjualan, dan pergerakan stok, tetapi diblokir mengubah pengaturan usaha, anggota, keuangan, dan lisensi.
   - **Supervisor:** Mengelola operasional penuh (tugas, proyek, SOP, stok, penjualan, pembelian, keuangan) tanpa akses mengubah profil usaha atau anggota.
   - **Owner:** Kendali penuh atas seluruh data, perubahan role jarak jauh, serta tombol **Cabut Akses (Revoke)** di **Pengaturan → Sinkronisasi Online → Perangkat Tim Terhubung** yang langsung memutus perangkat staf secara jarak jauh.
