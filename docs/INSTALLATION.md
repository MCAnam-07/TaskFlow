# Panduan Instalasi & Build — TaskFlow UMKM

## 1. Prasyarat Lingkungan

- **Node.js:** v22 LTS (`>= 22.0.0`)
- **npm:** v10+ atau v12+
- **Untuk Build Android APK (Opsional):**
  - Java JDK 21 (`JAVA_HOME`)
  - Android SDK (`ANDROID_HOME`) dengan Platform API 35/36 dan Build-Tools 35.0.0+
  - Gradle Wrapper (`android/gradlew`, tersedia otomatis setelah sinkronisasi Capacitor)

## 2. Instalasi Dependensi

```bash
git clone https://github.com/MCAnam-07/TaskFlow.git
cd TaskFlow
npm install
```

## 3. Menjalankan Mode Pengembangan (Web)

```bash
npm run dev
```

Buka URL lokal yang ditampilkan Vite di browser.

## 4. Build Produksi Web PWA (Offline-First)

```bash
npm run build
npm run preview
```

Build produksi menghasilkan:
- `dist/manifest.webmanifest` (Web App Manifest)
- `dist/sw.js` & `dist/workbox-*.js` (Service Worker precaching seluruh aset JS/CSS/font/ikon/HTML)
- `dist/offline.html` (Halaman fallback offline)

Setelah aplikasi dibuka sekali dan aset ter-cache, pengguna dapat memasang PWA (*Add to Home Screen* / *Install App*) dan menggunakannya sepenuhnya tanpa internet.

## 5. Build Aplikasi Android (Capacitor + SQLite)

### Langkah 1: Build Web & Sinkronisasi ke Proyek Android
```bash
npm run build
npx cap sync android
```

### Langkah 2: Build Debug APK
```bash
./android/gradlew -p android assembleDebug
```
File APK hasil build tersedia di:
`android/app/build/outputs/apk/debug/app-debug.apk`

### Langkah 3: Build Release APK / AAB (Signed)
1. Buat Android keystore rilis Anda (simpan di luar repository):
   ```bash
   keytool -genkey -v -keystore taskflow-release.keystore -alias taskflow -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Konfigurasikan `signingConfigs.release` di `android/app/build.gradle` (mengambil password dari environment variable atau `gradle.properties` lokal yang tidak di-commit).
3. Jalankan:
   ```bash
   ./android/gradlew -p android assembleRelease
   # atau untuk Play Store:
   ./android/gradlew -p android bundleRelease
   ```

## 6. Menjalankan Seluruh Pengujian

```bash
# Type-checking strict TypeScript
npm run typecheck

# Unit, Integration, Security, Backup & License Tests (Vitest)
npm test

# End-to-End & Offline Tests (Playwright — Desktop & Mobile Android)
npm run build
npm run test:e2e
```
