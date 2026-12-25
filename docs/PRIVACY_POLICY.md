# Kebijakan Privasi (Privacy Policy) — TaskFlow UMKM

**Berlaku efektif:** 25 Desember 2026

## 1. Komitmen Privasi Local-First
TaskFlow UMKM dirancang dengan prinsip **Offline-First dan Local-First**. Seluruh data operasional usaha Anda — termasuk daftar tugas, proyek, jadwal, anggota tim, SOP, catatan, pelanggan, pesanan penjualan, stok barang, pembelian, catatan keuangan sederhana, lampiran lokal, dan jejak audit — disimpan **secara eksklusif di penyimpanan lokal perangkat Anda** (IndexedDB pada Web PWA atau SQLite lokal pada Android).

## 2. Tidak Ada Pengumpulan Data Usaha ke Cloud
- TaskFlow UMKM **tidak** mengirimkan, menyinkronkan, menjual, atau membagikan data usaha Anda ke server pihak ketiga, layanan analitik pihak ketiga, maupun layanan AI online.
- Proses verifikasi lisensi offline dan enkripsi/dekripsi backup dijalankan 100% secara lokal menggunakan Web Crypto API di perangkat Anda.

## 3. Keamanan Data Lokal
- Kata sandi dan PIN lokal disimpan hanya dalam bentuk hash kriptografi kuat (`PBKDF2-SHA256` dengan salt acak).
- File backup terenkripsi dilindungi dengan `AES-256-GCM` menggunakan kata sandi yang hanya Anda ketahui. Pengembang tidak memiliki salinan kata sandi maupun akses ke file backup Anda.
- Data setiap usaha diisolasi berdasarkan `business_id` dan dilindungi kontrol akses berbasis peran (RBAC).

## 4. Hak & Kendali Penuh Pengguna
Anda memegang kendali penuh atas data Anda:
- Anda dapat mengekspor data dan laporan ke format PDF, XLSX, CSV, dan JSON kapan saja.
- Anda dapat mencadangkan (backup), memulihkan (restore), atau menghapus data lokal perangkat kapan saja, tanpa penguncian data (*zero data lockout*).

## 5. Tanggung Jawab Keamanan Perangkat
Karena seluruh data disimpan secara lokal di perangkat Anda, kami sangat menyarankan pengguna untuk:
1. Mengaktifkan kunci layar perangkat dan PIN opsional di TaskFlow UMKM.
2. Membuat backup terenkripsi secara berkala dan menyimpannya di media penyimpanan cadangan yang aman.
