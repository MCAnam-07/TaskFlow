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

## 3. Arsitektur Keamanan Kunci

- **Private Key:** Hanya disimpan secara offline pada mesin penerbit lisensi vendor. **DILARANG keras menanam atau meng-commit private key ke dalam repository atau bundle aplikasi (`src/`).**
- **Public Key:** Hanya kunci publik JWK (`kty`, `crv`, `x`, `y`) yang ditanam di `src/infrastructure/crypto/license-public-key.ts` untuk memverifikasi integritas file `.tflowlic.json`.

## 4. Alat Penerbit Lisensi Terpisah (`tools/license-issuer/`)

### Membuat Pasangan Kunci ECDSA P-256 (Sekali pada Mesin Vendor)
```bash
npm run license:keygen
```
Salin isi `tools/license-issuer/keys/taskflow.public.jwk.json` ke `src/infrastructure/crypto/license-public-key.ts` sebelum build rilis. Simpan `taskflow.private.jwk.json` secara aman dan terpisah (file ini otomatis diabaikan oleh `.gitignore`).

### Opsi A: Menggunakan License Generator Admin GUI (Tanpa Terminal)
Jalankan server lokal (hanya `127.0.0.1`, 100% offline):
```bash
npm run license:admin
```
Lalu buka `http://127.0.0.1:4310` di browser komputer Anda:
1. Pada tab **Kunci Vendor (Keypair)**, buat pasangan kunci baru atau muat `taskflow.private.jwk.json` Anda.
2. Pada tab **Terbitkan Lisensi Pembeli**, pilih paket (*Personal* / *Business* / *Business Plus*), isi nama & email pembeli, pilih masa berlaku (30 hari / 1 tahun / Lifetime / custom), lalu klik **Generate & Tanda Tangani Lisensi**.
3. Unduh file `.tflowlic.json` dan salin template pesan WhatsApp siap kirim untuk pembeli.
4. Pantau & ekspor rekap penjualan CSV di tab **Riwayat Penerbitan**, serta uji file lisensi di tab **Verifikasi File Lisensi**.

### Opsi B: Menggunakan CLI — Menerbitkan File Lisensi Pelanggan
```bash
node tools/license-issuer/issue-license.mjs \
  --private-key tools/license-issuer/keys/taskflow.private.jwk.json \
  --tier business \
  --name "Kopi Nusantara Makassar" \
  --email "owner@kopinusantara.id" \
  --days 365 \
  --out kopi-nusantara.tflowlic.json
```

## 5. Aktivasi & Transfer Perangkat
1. Pemilik usaha (`Owner`) membuka **Pengaturan > Lisensi Offline**.
2. Unggah atau tempel isi file `.tflowlic.json`, lalu klik **Verifikasi & Aktifkan Lisensi**.
3. Aplikasi memverifikasi tanda tangan digital secara lokal, mendaftarkan `device_id`, dan mencatat aktivitas ke `license_audit_logs`.
4. **Kebijakan Transfer Perangkat:** Untuk memindahkan lisensi ke perangkat baru saat kuota perangkat penuh, klik tombol **Transfer** pada perangkat lama untuk menonaktifkan slotnya, lalu impor file lisensi di perangkat baru.
