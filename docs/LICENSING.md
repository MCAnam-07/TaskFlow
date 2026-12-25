# Dokumentasi Manajemen Lisensi Offline — TaskFlow UMKM

## 1. Model Lisensi Offline

TaskFlow UMKM menggunakan sistem lisensi offline berbasis **tanda tangan digital asimetris ECDSA P-256 (SHA-256)** tanpa memerlukan server aktivasi online.

| Paket Lisensi | Maks. Usaha | Maks. Anggota / Usaha | Maks. Aturan Otomasi Aktif | Maks. Perangkat | Ekspor & Restore Data |
|---|---:|---:|---:|---:|:---:|
| Uji Coba Lokal | 2 | 5 | 10 | 1 | Selalu Tersedia |
| **Personal** | 1 | 3 | 10 | 1 | Selalu Tersedia |
| **Business** | 3 | 25 | 100 | 3 | Selalu Tersedia |
| **Business Plus** | Tidak dibatasi (999) | Tidak dibatasi (999) | Tidak dibatasi (999) | 10 | Selalu Tersedia |

## 2. Kebijakan Non-Lockout Data

Apabila lisensi kedaluwarsa, tidak valid, atau bermasalah:
- **Data usaha pengguna TIDAK PERNAH dikunci atau dihapus.**
- Akses baca data, ekspor laporan (PDF/XLSX/CSV/JSON), pembuatan backup terenkripsi, dan pemulihan data (**Restore**) tetap berfungsi penuh.
- Sistem hanya membatasi penambahan usaha/anggota/aturan otomatisasi baru sesuai kebijakan lisensi yang berlaku.

## 3. Arsitektur Keamanan Kunci & Identitas Perangkat Unik

Penting membedakan dua identitas kriptografi pada lisensi offline:

1. **Identitas Unik Perangkat (BERBEDA di setiap perangkat/browser):**
   - **`ID Perangkat` (`TFDEV-XXXX-XXXX-XXXX`)**: Dibuat secara acak kriptografis saat aplikasi pertama kali dijalankan pada sebuah perangkat/browser dan disimpan permanen di database lokal (`app_settings`) + storage platform.
   - **`Device Key` (`TFKEY-XXXX-XXXX-XXXX`)**: Sidik jari SHA-256 dari 256-bit entropi unik per perangkat sebagai verifikasi ganda.
   - **`Kode Permintaan Aktivasi` (`TFREQ:...`)**: Paket ringkas berisi `device_id`, `device_key`, nama perangkat, nama usaha, dan fingerprint Vendor Seal. Pembeli menyalin kode ini dari **Pengaturan > Lisensi Offline** lalu mengirimkannya ke penjual (mis. lewat WhatsApp).

2. **Kunci Verifikasi Penerbit / Vendor Seal (SAMA di semua perangkat untuk rilis vendor yang sama):**
   - **Private Key:** Hanya disimpan secara offline pada mesin penerbit lisensi vendor. **DILARANG keras menanam atau meng-commit private key ke dalam repository atau bundle aplikasi (`src/`).**
   - **Public Key (Vendor Seal):** Hanya kunci publik JWK (`kty`, `crv`, `x`, `y`) yang ditanam di `src/infrastructure/crypto/license-public-key.ts` untuk memverifikasi keaslian file `.tflowlic.json`. Nilai ini **memang harus sama** di seluruh perangkat yang menginstal aplikasi rilis Anda agar file lisensi yang Anda tanda tangani dapat diverifikasi secara offline.

## 4. Alat Penerbit Lisensi Terpisah (`tools/license-issuer/`)

### Membuat Pasangan Kunci ECDSA P-256 (Sekali pada Mesin Vendor)
```bash
npm run license:keygen
```
Atau gunakan tombol **Buat Pasangan Kunci ECDSA P-256 Baru** di License Generator Admin lalu klik **Sinkronkan Public Key ke Website TaskFlow (1-Klik)**. Simpan `taskflow.private.jwk.json` secara aman di media offline Anda (file ini otomatis diabaikan oleh `.gitignore`).

### Opsi A: Menggunakan License Generator Admin GUI (Direkomendasikan)
Jalankan server lokal (hanya `127.0.0.1`, 100% offline):
```bash
npm run license:admin
```
Lalu buka `http://127.0.0.1:4310` di browser komputer Anda:
1. **Sinkronisasi Public Key Otomatis:** Banner di bagian atas otomatis memeriksa apakah kunci vendor yang Anda muat **COCOK / SINKRON** dengan `src/infrastructure/crypto/license-public-key.ts`. Jika Anda mengganti pasangan kunci vendor, klik **Sinkronkan Public Key ke Website TaskFlow** (server lokal menolak komponen private key `d`), lalu rebuild aplikasi (`npm run build`).
2. **Muat Kunci Privat:** Muat file `taskflow.private.jwk.json` di tab **Terbitkan Lisensi Pembeli** atau **Kunci Vendor (Keypair)**.
3. **Impor Kode Permintaan Pembeli (`TFREQ:...`):** Tempel pesan WhatsApp atau kode `TFREQ:...` dari pembeli lalu klik **Isi Otomatis dari Kode TFREQ**. Nama usaha, `ID Perangkat (TFDEV-...)`, dan `Device Key (TFKEY-...)` akan terisi otomatis dan mode penguncian berubah ke **Terkunci ke Perangkat Pembeli (Anti-Share)**.
4. **Terbitkan & Kirim:** Pilih paket (*Personal* / *Business* / *Business Plus*) dan masa berlaku, klik **Generate & Tanda Tangani Lisensi**, lalu unduh `.tflowlic.json` atau salin pesan WhatsApp siap kirim.
5. **Verifikasi & Rekap:** Uji keaslian dan status penguncian perangkat di tab **Verifikasi File Lisensi**, serta ekspor rekap CSV di tab **Riwayat Penerbitan**.

### Opsi B: Menggunakan CLI — Menerbitkan File Lisensi Pelanggan
**Lisensi Terkunci ke Perangkat Pembeli (Device-Bound / Anti-Share):**
```bash
node tools/license-issuer/issue-license.mjs \
  --private-key tools/license-issuer/keys/taskflow.private.jwk.json \
  --tier business \
  --name "Kopi Nusantara Makassar" \
  --email "owner@kopinusantara.id" \
  --device-ids "TFDEV-1A2B-3C4D-5E6F" \
  --device-keys "TFKEY-9A8B-7C6D-5E4F" \
  --days 365 \
  --out kopi-nusantara.tflowlic.json
```

**Lisensi Universal Multi-Perangkat (tanpa `--device-ids`):**
```bash
node tools/license-issuer/issue-license.mjs \
  --private-key tools/license-issuer/keys/taskflow.private.jwk.json \
  --tier business_plus \
  --name "Kopi Nusantara Makassar" \
  --days 365 \
  --out kopi-nusantara-universal.tflowlic.json
```

## 5. Aktivasi & Transfer Perangkat
1. Pemilik usaha (`Owner`) membuka **Pengaturan > Lisensi Offline**, melihat **ID Perangkat (`TFDEV-...`)** & **Device Key (`TFKEY-...`)** unik miliknya, lalu menekan **Salin Kode Permintaan (TFREQ)** atau **Salin Pesan WA ke Penjual**.
2. Penjual menempel kode `TFREQ:...` di **License Generator Admin** dan mengirimkan file `.tflowlic.json` yang sudah ditandatangani.
3. Pembeli mengunggah file atau menempel JSON di **Pengaturan > Lisensi Offline** lalu menekan **Verifikasi & Aktifkan Lisensi**.
4. Aplikasi memverifikasi tanda tangan digital ECDSA P-256, mencocokkan `allowed_device_ids` & `allowed_device_keys` (jika lisensi bertipe *Device-Bound*), mendaftarkan slot perangkat, dan mencatat seluruh percobaan ke `license_audit_logs`.
5. **Kebijakan Transfer Perangkat:** Untuk lisensi universal, nonaktifkan perangkat lama lewat tombol **Transfer** sebelum mengaktifkan di perangkat baru. Untuk lisensi *Device-Bound*, pembeli cukup mengirim kode `TFREQ:...` perangkat barunya kepada penjual untuk menerbitkan ulang file lisensi bagi perangkat pengganti.
