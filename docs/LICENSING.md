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

## 3. Arsitektur Verifikasi Offline (Tanpa Kendala Vendor Seal)

TaskFlow UMKM menggunakan **Verifikasi Kriptografi Offline 3-Lapis**:

1. **Sertifikat Kunci Penerbit Mandiri (`issuerPublicKey`, Public-Only) + Tanda Tangan ECDSA P-256 + Checksum SHA-256 (`integrityHash`)**:
   - Setiap file `.tflowlic.json` yang diterbitkan dari **License Generator Admin** (GUI maupun CLI) otomatis menyertakan kunci publik penerbit (`kty`, `crv`, `x`, `y` — **tidak pernah** menyertakan private key `d`), tanda tangan digital ECDSA P-256 atas payload kanonikal, serta checksum integritas SHA-256.
   - Dalam mode bawaan (**Mode Verifikasi Mandiri**, `STRICT_ISSUER_KEY_ONLY = false`), penjual dapat langsung membuat pasangan kunci baru di **License Generator Admin** dan menerbitkan lisensi yang **langsung dapat dibuka & diaktifkan di website TaskFlow** tanpa terblokir ketidakcocokan Vendor Seal dan tanpa perlu rebuild source code.
   - Setiap perubahan sekecil apa pun pada isi file (paket, masa berlaku, kuota, maupun ID perangkat) akan langsung ditolak oleh validasi `integrityHash` dan verifikasi matematis ECDSA P-256.
   - File `.tflowlic.json` format klasik (tanpa `issuerPublicKey`) tetap didukung melalui kunci bawaan di `src/infrastructure/crypto/license-public-key.ts` atau melalui opsi unggah `taskflow.public.jwk.json`.

2. **Identitas Unik Perangkat (BERBEDA di setiap perangkat/browser — Anti-Share)**:
   - **`ID Perangkat` (`TFDEV-XXXX-XXXX-XXXX`)**: Dibuat secara acak kriptografis saat aplikasi pertama kali dijalankan pada perangkat/browser dan disimpan permanen di database lokal (`app_settings`) + storage platform.
   - **`Device Key` (`TFKEY-XXXX-XXXX-XXXX`)**: Sidik jari SHA-256 dari 256-bit entropi unik per perangkat sebagai verifikasi ganda.
   - **`Kode Permintaan Aktivasi` (`TFREQ:...`)**: Paket ringkas berisi `device_id`, `device_key`, nama perangkat, dan nama usaha. Pembeli menyalin kode ini dari **Pengaturan > Lisensi Offline** lalu mengirimkannya ke penjual (mis. lewat WhatsApp).

3. **Mode Kunci Penerbit Ketat (Opsional untuk Build Komersial Massal)**:
   - Jika penjual ingin mengunci sebuah build rilis agar **hanya** menerima lisensi dari 1 Private Key tertentu, centang **Aktifkan Mode Kunci Penerbit Ketat** pada Tab 2 **License Generator Admin**, klik **Simpan Konfigurasi ke Website TaskFlow (1-Klik)**, lalu jalankan `npm run build`.
   - **Private Key:** Hanya disimpan secara offline pada mesin penerbit lisensi penjual. **DILARANG keras menanam atau meng-commit private key ke dalam repository atau bundle aplikasi (`src/`).**

## 4. Alat Penerbit Lisensi Terpisah (`tools/license-issuer/`)

### Opsi A: Menggunakan License Generator Admin GUI (Direkomendasikan)
Jalankan server lokal (hanya `127.0.0.1`, 100% offline):
```bash
npm run license:admin
```
Lalu buka `http://127.0.0.1:4310` di browser komputer Anda:
1. **Siapkan Kunci Penerbit:** Muat file `taskflow.private.jwk.json` Anda **atau** klik tombol **Buat Kunci Baru & Mulai** (simpan backup private key dari Tab 2 di folder aman offline Anda).
2. **Impor Kode Permintaan Pembeli (`TFREQ:...`):** Tempel pesan WhatsApp atau kode `TFREQ:...` dari pembeli lalu klik **Isi Otomatis dari Kode TFREQ**. Nama usaha, `ID Perangkat (TFDEV-...)`, dan `Device Key (TFKEY-...)` terisi otomatis dalam mode **Terkunci ke Perangkat Pembeli (Anti-Share)**.
3. **Terbitkan & Kirim:** Pilih paket (*Personal* / *Business* / *Business Plus*) dan masa berlaku, klik **Generate & Tanda Tangani Lisensi**, lalu unduh `.tflowlic.json` atau salin JSON / pesan WhatsApp siap kirim. File langsung dapat dibuka di Website TaskFlow!
4. **Verifikasi & Rekap:** Uji keaslian checksum SHA-256, tanda tangan ECDSA P-256, dan status penguncian perangkat di tab **Verifikasi File Lisensi**, serta ekspor rekap CSV di tab **Riwayat Penerbitan**.

### Opsi B: Menggunakan CLI — Membuat Kunci & Menerbitkan File Lisensi
```bash
npm run license:keygen
```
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
2. Penjual menempel kode `TFREQ:...` di **License Generator Admin** dan mengirimkan file `.tflowlic.json` (atau teks JSON) yang sudah ditandatangani.
3. Pembeli mengunggah file atau menempel JSON di **Pengaturan > Lisensi Offline** lalu menekan **Verifikasi & Aktifkan Lisensi**.
4. Aplikasi memverifikasi integritas SHA-256, tanda tangan digital ECDSA P-256, mencocokkan `allowed_device_ids` & `allowed_device_keys` (jika bertipe *Device-Bound*), mendaftarkan slot perangkat, dan mencatat seluruh percobaan ke `license_audit_logs`.
5. **Kebijakan Transfer Perangkat:** Untuk lisensi universal, nonaktifkan perangkat lama lewat tombol **Transfer** sebelum mengaktifkan di perangkat baru. Untuk lisensi *Device-Bound*, pembeli cukup mengirim kode `TFREQ:...` perangkat barunya kepada penjual untuk menerbitkan ulang file lisensi bagi perangkat pengganti.
