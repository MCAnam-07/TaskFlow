export interface LocalNotificationPayload {
  id: number;
  title: string;
  body: string;
  scheduleAt?: Date;
}

export interface PlatformAdapter {
  readonly platform: 'web' | 'android';
  isNativeAndroid(): boolean;
  getDeviceId(): Promise<string>;
  getDeviceKey(): Promise<string>;
  getDeviceName(): string;
  isOnline(): boolean;

  // Local Notifications
  requestNotificationPermission(): Promise<boolean>;
  scheduleLocalNotification(payload: LocalNotificationPayload): Promise<void>;

  // File export / save
  saveTextFile(fileName: string, content: string, mimeType: string): Promise<void>;
  saveBinaryFile(fileName: string, bytes: Uint8Array, mimeType: string): Promise<void>;

  // Secure / Persistent key-value storage (Preferences / Capacitor secure store, NEVER main DB)
  getPreference(key: string): Promise<string | null>;
  setPreference(key: string, value: string): Promise<void>;
  removePreference(key: string): Promise<void>;

  // App lifecycle hook (Android resume/pause, Web visibilitychange)
  onAppResume(callback: () => void): () => void;
}
