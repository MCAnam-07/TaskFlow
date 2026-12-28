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
   - Klik tombol **Buat Kode Undangan Tim** pada kartu anggota → sistem menerbitkan pasangan dua lapis:
     - **Kode Undangan ringkas** (`XXXX-XXXX`, 8 karakter tanpa huruf rancu, sekali pakai, default berlaku **24 jam** — dapat diatur 1 jam / 24 jam / 72 jam).
     - **PIN Verifikasi 6 angka** yang disimpan dalam bentuk hash **SHA-256** di PostgreSQL Supabase dan **tidak pernah disisipkan ke URL**.
   - Klik **Salin WA (Tanpa PIN — Paling Aman)** lalu kirim **PIN 6 angka** secara terpisah (chat kedua / telepon / langsung) untuk pertahanan data maksimal.

### B. Di Perangkat Anggota Tim (HP / Laptop Lain)
1. Staf cukup buka **Tautan Gabung 1-Klik** (atau buka URL Vercel → pilih tab **Gabung Tim** → ketik kode 8 karakter `XXXX-XXXX` → klik **Cek Kode** untuk memverifikasi nama usaha & peran).
2. Staf memasukkan **PIN Verifikasi 6 angka** dari Owner, membuat password lokal untuk perangkatnya sendiri, lalu klik **Gabung & Sinkronkan Data Usaha**.
   - **Proteksi Brute-Force di Server:** Jika seseorang salah memasukkan PIN sebanyak **5 kali**, PostgreSQL Supabase otomatis **mengunci permanen** kode undangan tersebut (`Terkunci (Salah PIN)` terlihat di Pengaturan Owner) sehingga data usaha tetap aman meskipun kode bocor.
3. Data usaha otomatis tertarik ke database lokal perangkat staf, dan menu serta izin tulis otomatis dibatasi persis sesuai **role** yang diberikan Owner:
   - **Viewer:** Hanya baca (*read-only*, ditolak database jika mencoba menulis).
   - **Staff:** Dapat mengerjakan tugas, checklist, catatan, pelanggan, pesanan penjualan, dan pergerakan stok, tetapi diblokir mengubah pengaturan usaha, anggota, keuangan, dan lisensi.
   - **Supervisor:** Mengelola operasional penuh (tugas, proyek, SOP, stok, penjualan, pembelian, keuangan) tanpa akses mengubah profil usaha atau anggota.
   - **Owner:** Kendali penuh atas seluruh data, perubahan role jarak jauh, serta tombol **Cabut Akses (Revoke)** di **Pengaturan → Sinkronisasi Online → Perangkat Tim Terhubung** yang langsung memutus perangkat staf secara jarak jauh.

---

## 5. Keamanan Akun: Email Wajib, Verifikasi Email Supabase & 2FAS Auth (TOTP)

1. **Email Pemilik Wajib:** Setiap pembuatan usaha baru oleh Owner mewajibkan alamat email aktif yang juga dapat dipakai untuk login (`Email atau Username`) serta pemulihan akun jika lupa password.
2. **2FAS Auth / Authenticator TOTP (Direkomendasikan — 100% Offline & Bebas Ekosistem Google):**
   - Buka **Pengaturan → Keamanan, Email & 2FA** → pilih **2FAS Auth** (atau Aegis, Ente Auth, Bitwarden, Google Authenticator) → klik **Siapkan 2FAS Auth / Authenticator**.
   - Pindai **QR Code** (dihasilkan 100% lokal di perangkat tanpa dikirim ke server mana pun) atau salin kunci manual Base32, masukkan kode 6 digit untuk aktivasi, dan simpan **8 Kode Pemulihan Darurat**.
   - Jika lupa password, kode 6 digit dari **2FAS Auth** atau kode pemulihan dapat langsung mereset password baik saat **offline maupun online**.
3. **Verifikasi Email OTP / Magic Link (Online via Supabase Auth Gratis):**
   - Di Dashboard Supabase, buka **Authentication → URL Configuration**:
     - Isi **Site URL** dengan URL Vercel Anda (mis. `https://taskflow-umkm.vercel.app`) dan tambahkan juga ke **Redirect URLs**.
   - *(Opsional agar inbox menampilkan kode OTP 6 digit langsung selain tautan Magic Link)*: buka **Authentication → Email Templates → Magic Link**, tambahkan baris `<p>Kode OTP verifikasi Anda: <strong>{{ .Token }}</strong></p>` lalu simpan.
   - Akun lama yang sebelumnya dibuat tanpa email dapat menambahkan email kapan saja melalui **Pengaturan → Keamanan, Email & 2FA**, atau memulihkan akun melalui **Lupa Password / Kendala Masuk?** memakai 2FAS Auth, Verifikasi Email, maupun PIN Lokal (khusus akun lama).

---

## 6. Notifikasi Pengingat Latar Belakang (Android APK & Web Push PWA/Vercel)

- **Android APK (Offline & Tertutup Total):** Otomatis bekerja 100% offline memakai AlarmManager OS Android (`POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`, `allowWhileIdle: true`). Cukup izinkan notifikasi di **Pengaturan → Notifikasi & Pengingat**.
- **Web PWA (Tab Terbuka / Di-minimize):** Bekerja 100% offline melalui Service Worker `showNotification` + pengecekan berkala otomatis.
- **Web Push Saat Browser Ditutup Total (Opsional, Gratis \$0 di Supabase Free Tier):**
  1. Jalankan ulang [`supabase/schema.sql`](../supabase/schema.sql) di Supabase SQL Editor (membuat tabel `taskflow_push_subscriptions` & `taskflow_scheduled_pushes` + 6 RPC aman).
  2. Buat pasangan kunci VAPID standar RFC 8292 di terminal lokal:
     ```bash
     npm run push:vapid
     ```
  3. Tambahkan **`VITE_VAPID_PUBLIC_KEY`** ke **Vercel → Environment Variables** lalu redeploy (JANGAN masukkan Private Key ke Vercel!).
  4. Pasang secret & deploy Edge Function [`supabase/functions/send-push-reminders/index.ts`](../supabase/functions/send-push-reminders/index.ts):
     ```bash
     npx supabase secrets set VAPID_PUBLIC_KEY="..." VAPID_PRIVATE_KEY="..." VAPID_SUBJECT="mailto:owner@usahaanda.id" PUSH_CRON_SECRET="..."
     npx supabase functions deploy send-push-reminders --no-verify-jwt
     ```
  5. Jadwalkan pemanggilan otomatis setiap 1 menit di **Supabase SQL Editor** (aktifkan ekstensi `pg_cron` & `pg_net` di Dashboard → Database → Extensions):
     ```sql
     SELECT cron.schedule(
       'taskflow-push-reminders-every-min',
       '* * * * *',
       $$
       SELECT net.http_post(
         url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-push-reminders',
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer <PUSH_CRON_SECRET>'
         ),
         body := '{}'::jsonb
       );
       $$
     );
     ```
  6. Di aplikasi Web PWA (Vercel), buka **Pengaturan → Notifikasi & Pengingat → Aktifkan Web Push Latar Belakang**.

---

## 7. Email Anggota Tim (Non-Owner), Verifikasi Seperti Owner & Notifikasi Email Gratis (\$0)

1. **Email Wajib & Verifikasi Setara Owner:**
   - Saat Owner menambahkan anggota tim (**Administrator / Supervisor / Staff / Viewer**), **Email Anggota** kini wajib diisi.
   - Setelah anggota bergabung lewat **Kode Verifikasi (`XXXX-XXXX`) + PIN 6 angka**, anggota otomatis diarahkan ke **Pengaturan → Keamanan, Email & 2FA** untuk melakukan **Verifikasi Email OTP / Magic Link** (Supabase Auth gratis \$0) dan memasang **2FAS Auth** — persis seperti Owner.
   - Status **Email Terverifikasi** otomatis tersinkronisasi aman ke server lewat RPC `tf_update_my_email_prefs` (khusus data email dirinya sendiri, tidak bisa mengubah role!) dan langsung tampil di kartu anggota milik Owner.
2. **Notifikasi Pesan, Tugas Baru, Komentar & Tenggat Lewat Email (100% Gratis \$0 — Tanpa Kartu Kredit):**
   - Edge Function [`supabase/functions/send-push-reminders/index.ts`](../supabase/functions/send-push-reminders/index.ts) otomatis mengirim notifikasi ke email anggota yang **aktif** dan **emailnya sudah terverifikasi** (serta menyalakan sakelar *Terima Email*).
   - Pilih salah satu penyedia **100% gratis (\$0)** berikut cukup lewat Supabase Edge Function Secrets:
     - **Opsi 1 — Paling Mudah untuk UMKM (\$0 pakai Gmail pribadi, TANPA beli domain & TANPA kartu kredit, ~100 email/hari):**
       1. Buka [script.google.com](https://script.google.com) dengan akun Gmail Anda → **New project**.
       2. Tempel seluruh isi [`docs/gas-email-relay.gs`](gas-email-relay.gs), ganti `RELAY_SECRET` dengan teks acak panjang, lalu **Deploy → New deployment → Web app** (*Execute as: Me*, *Who has access: Anyone*).
       3. Pasang secret di Supabase:
          ```bash
          npx supabase secrets set \
            EMAIL_PROVIDER="apps_script" \
            APPS_SCRIPT_WEBHOOK_URL="https://script.google.com/macros/s/XXXX/exec" \
            APPS_SCRIPT_SECRET="<RELAY_SECRET_YANG_SAMA>" \
            APP_PUBLIC_URL="https://taskflow-umkm.vercel.app"
          npx supabase functions deploy send-push-reminders --no-verify-jwt
          ```
     - **Opsi 2 — Brevo Free (\$0 selamanya, 300 email/hari tanpa kartu kredit):**
       ```bash
       npx supabase secrets set \
         EMAIL_PROVIDER="brevo" \
         BREVO_API_KEY="xkeysib-..." \
         EMAIL_FROM="notifikasi@usahaanda.id" \
         EMAIL_FROM_NAME="TaskFlow UMKM"
       ```
     - **Opsi 3 — Resend Free (\$0 selamanya, 3.000 email/bulan tanpa kartu kredit):**
       ```bash
       npx supabase secrets set \
         EMAIL_PROVIDER="resend" \
         RESEND_API_KEY="re_..." \
         EMAIL_FROM="notifikasi@usahaanda.id"
       ```
   - *(Opsional tanpa server)* Di modal undangan tim, tersedia juga tombol **Kirim Email (Gratis, Tanpa PIN)** berbasis `mailto:` yang langsung membuka aplikasi email perangkat tanpa biaya maupun konfigurasi server.



