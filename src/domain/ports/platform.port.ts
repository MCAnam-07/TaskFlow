export interface LocalNotificationPayload {
  id: number;
  title: string;
  body: string;
  scheduleAt?: Date;
  tag?: string;
  route?: string;
  entityId?: string;
  allowWhileIdle?: boolean;
}

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';
export type ExactAlarmPermissionState = 'granted' | 'denied' | 'not_applicable';

export interface WebPushSubscriptionData {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface NotificationTapEvent {
  route?: string;
  entityId?: string;
}

export interface PlatformAdapter {
  readonly platform: 'web' | 'android';
  isNativeAndroid(): boolean;
  getDeviceId(): Promise<string>;
  getDeviceKey(): Promise<string>;
  getDeviceName(): string;
  isOnline(): boolean;

  // Local Notifications (Android OS AlarmManager + Web Service Worker / background timer)
  getNotificationPermissionState(): Promise<NotificationPermissionState>;
  requestNotificationPermission(): Promise<boolean>;
  checkExactAlarmPermission(): Promise<ExactAlarmPermissionState>;
  openExactAlarmSettings(): Promise<void>;
  scheduleLocalNotification(payload: LocalNotificationPayload): Promise<void>;
  cancelLocalNotification(id: number): Promise<void>;
  getPendingLocalNotificationCount(): Promise<number>;
  onNotificationTap(callback: (event: NotificationTapEvent) => void): () => void;

  // Web Push (VAPID) for closed-browser PWA notifications
  isWebPushSupported(): boolean;
  getWebPushSubscription(): Promise<WebPushSubscriptionData | null>;
  subscribeWebPush(vapidPublicKeyBase64Url: string): Promise<WebPushSubscriptionData>;
  unsubscribeWebPush(): Promise<string | null>;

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
