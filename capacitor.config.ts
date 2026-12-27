import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'id.taskflow.umkm',
  appName: 'TaskFlow UMKM',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#16324F',
  },
  plugins: {
    CapacitorSQLite: {
      iosDatabaseLocation: 'Library/CapacitorDatabase',
      iosIsEncryption: false,
      androidIsEncryption: false,
      androidBiometric: {
        biometricAuth: false,
        biometricTitle: 'Verifikasi TaskFlow UMKM',
        biometricSubTitle: 'Masuk menggunakan biometrik perangkat',
      },
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_taskflow',
      iconColor: '#20A88A',
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
};

export default config;
