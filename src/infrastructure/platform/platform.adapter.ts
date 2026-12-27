import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import type {
  ExactAlarmPermissionState,
  LocalNotificationPayload,
  NotificationPermissionState,
  NotificationTapEvent,
  PlatformAdapter,
  WebPushSubscriptionData,
} from '@/domain/ports/platform.port';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  randomBytes,
  sha256Hex,
} from '@/infrastructure/crypto/crypto.service';

const DEVICE_ID_PREF_KEY = 'taskflow_device_id';
const DEVICE_KEY_PREF_KEY = 'taskflow_device_key';
const ANDROID_REMINDER_CHANNEL_ID = 'taskflow_reminders';
const MAX_WEB_TIMEOUT_MS = 2_147_000_000; // ~24.8 days (32-bit signed setTimeout limit)

function formatCodeGroups(prefix: string, hexUpper: string): string {
  return `${prefix}-${hexUpper.slice(0, 4)}-${hexUpper.slice(4, 8)}-${hexUpper.slice(8, 12)}`;
}

/**
 * Deterministic positive 31-bit integer ID from a string key (e.g. "reminder:<uuid>", "task_due:<uuid>").
 * Ensures re-scheduling updates the same alarm slot cleanly and cancellation matches reliably.
 */
export function stableNotificationId(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const positive = (hash >>> 0) % 1_900_000_000;
  return positive + 10_000;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function extractPushSubscriptionData(sub: PushSubscription): WebPushSubscriptionData {
  const json = sub.toJSON();
  let p256dh = json.keys?.p256dh ?? '';
  let auth = json.keys?.auth ?? '';
  if (!p256dh && typeof sub.getKey === 'function') {
    const k = sub.getKey('p256dh');
    if (k) p256dh = bytesToBase64Url(new Uint8Array(k));
  }
  if (!auth && typeof sub.getKey === 'function') {
    const k = sub.getKey('auth');
    if (k) auth = bytesToBase64Url(new Uint8Array(k));
  }
  if (!sub.endpoint || !p256dh || !auth) {
    throw new Error('Langganan Web Push browser tidak lengkap (endpoint/p256dh/auth kosong).');
  }
  return { endpoint: sub.endpoint, p256dh, auth };
}

export class DefaultPlatformAdapter implements PlatformAdapter {
  public readonly platform: 'web' | 'android';
  private readonly memoryPrefs = new Map<string, string>();
  public readonly deliveredNotifications: LocalNotificationPayload[] = [];
  private readonly webTimers = new Map<
    number,
    { timerId: ReturnType<typeof setTimeout>; payload: LocalNotificationPayload }
  >();
  private androidChannelReady = false;

  constructor() {
    this.platform =
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' ? 'android' : 'web';
  }

  public isNativeAndroid(): boolean {
    return this.platform === 'android';
  }

  public isOnline(): boolean {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine;
  }

  public getDeviceName(): string {
    if (this.isNativeAndroid()) {
      return 'Android Device (TaskFlow UMKM)';
    }
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent;
      if (ua.includes('Android')) return 'Browser Android';
      if (ua.includes('Windows')) return 'Browser Desktop Windows';
      if (ua.includes('Mac')) return 'Browser Desktop macOS';
      if (ua.includes('Linux')) return 'Browser Desktop Linux';
    }
    return 'Perangkat Lokal TaskFlow';
  }

  public async getDeviceId(): Promise<string> {
    const existing = await this.getPreference(DEVICE_ID_PREF_KEY);
    if (existing) return existing;
    const hex = bytesToHex(randomBytes(6)).toUpperCase();
    const created = formatCodeGroups('TFDEV', hex);
    await this.setPreference(DEVICE_ID_PREF_KEY, created);
    return created;
  }

  /**
   * Generates a unique per-device cryptographic key fingerprint (TFKEY-XXXX-XXXX-XXXX)
   * derived from 256 bits of local device entropy. Always unique across different devices.
   */
  public async getDeviceKey(): Promise<string> {
    const existing = await this.getPreference(DEVICE_KEY_PREF_KEY);
    if (existing) return existing;
    const rawSecretHex = bytesToHex(randomBytes(32));
    let fingerprintHex: string;
    try {
      fingerprintHex = (await sha256Hex(`taskflow-device-key:${rawSecretHex}`)).toUpperCase();
    } catch {
      fingerprintHex = rawSecretHex.toUpperCase();
    }
    const created = formatCodeGroups('TFKEY', fingerprintHex);
    await this.setPreference(DEVICE_KEY_PREF_KEY, created);
    return created;
  }

  private async ensureAndroidNotificationChannel(): Promise<void> {
    if (!this.isNativeAndroid() || this.androidChannelReady) return;
    try {
      await LocalNotifications.createChannel({
        id: ANDROID_REMINDER_CHANNEL_ID,
        name: 'Pengingat & Tenggat TaskFlow',
        description: 'Notifikasi pengingat jadwal, tenggat tugas, dan otomatisasi usaha TaskFlow UMKM.',
        importance: 4,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: '#20A88A',
      });
      this.androidChannelReady = true;
    } catch {
      // Safe no-op on older Android API < 26
    }
  }

  public async getNotificationPermissionState(): Promise<NotificationPermissionState> {
    try {
      if (this.isNativeAndroid()) {
        const res = await LocalNotifications.checkPermissions();
        if (res.display === 'granted') return 'granted';
        if (res.display === 'denied') return 'denied';
        return 'prompt';
      }
      if (typeof Notification === 'undefined') return 'unsupported';
      if (Notification.permission === 'granted') return 'granted';
      if (Notification.permission === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }

  public async requestNotificationPermission(): Promise<boolean> {
    try {
      if (this.isNativeAndroid()) {
        await this.ensureAndroidNotificationChannel();
        const res = await LocalNotifications.requestPermissions();
        return res.display === 'granted';
      }
      if (typeof Notification !== 'undefined') {
        if (Notification.permission === 'granted') return true;
        if (Notification.permission === 'denied') return false;
        const perm = await Notification.requestPermission();
        return perm === 'granted';
      }
      return false;
    } catch {
      return false;
    }
  }

  public async checkExactAlarmPermission(): Promise<ExactAlarmPermissionState> {
    if (!this.isNativeAndroid()) return 'not_applicable';
    try {
      const res = await LocalNotifications.checkExactNotificationSetting();
      return res.exact_alarm === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'not_applicable';
    }
  }

  public async openExactAlarmSettings(): Promise<void> {
    if (!this.isNativeAndroid()) return;
    try {
      await LocalNotifications.changeExactNotificationSetting();
    } catch {
      // Safe no-op when unsupported
    }
  }

  private async deliverWebNotification(payload: LocalNotificationPayload): Promise<void> {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const notifOptions: NotificationOptions = {
      body: payload.body,
      icon: '/icons/icon-192.svg',
      badge: '/icons/icon-192.svg',
      tag: payload.tag ?? `tf-${payload.id}`,
      data: {
        route: payload.route ?? 'calendar',
        entityId: payload.entityId ?? null,
      },
    };
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(payload.title, notifOptions);
          return;
        }
      }
    } catch {
      // Fall back to Window Notification constructor below
    }
    try {
      new Notification(payload.title, notifOptions);
    } catch {
      // Safe no-op in headless/restricted contexts
    }
  }

  public async scheduleLocalNotification(payload: LocalNotificationPayload): Promise<void> {
    this.deliveredNotifications.push(payload);
    try {
      if (this.isNativeAndroid()) {
        await this.ensureAndroidNotificationChannel();
        await LocalNotifications.schedule({
          notifications: [
            {
              id: payload.id,
              title: payload.title,
              body: payload.body,
              channelId: ANDROID_REMINDER_CHANNEL_ID,
              smallIcon: 'ic_stat_taskflow',
              iconColor: '#20A88A',
              extra: {
                route: payload.route ?? 'calendar',
                entityId: payload.entityId ?? null,
              },
              schedule: payload.scheduleAt
                ? {
                    at: payload.scheduleAt,
                    allowWhileIdle: payload.allowWhileIdle ?? true,
                  }
                : undefined,
            },
          ],
        });
        return;
      }

      // Web PWA: clear any existing timer for this same notification ID first
      const existingTimer = this.webTimers.get(payload.id);
      if (existingTimer) {
        clearTimeout(existingTimer.timerId);
        this.webTimers.delete(payload.id);
      }

      const now = Date.now();
      const targetMs = payload.scheduleAt ? payload.scheduleAt.getTime() : now;
      const delayMs = targetMs - now;

      if (delayMs > 1500) {
        // Schedule background-tab timer when within JS 32-bit timeout window
        if (delayMs <= MAX_WEB_TIMEOUT_MS) {
          const timerId = setTimeout(() => {
            this.webTimers.delete(payload.id);
            void this.deliverWebNotification(payload);
          }, delayMs);
          this.webTimers.set(payload.id, { timerId, payload });
        }
        return;
      }

      // Immediate notification (due now or test notification)
      await this.deliverWebNotification(payload);
    } catch {
      // Safe no-op in headless/test environments without native notification daemon
    }
  }

  public async cancelLocalNotification(id: number): Promise<void> {
    const existingTimer = this.webTimers.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer.timerId);
      this.webTimers.delete(id);
    }
    if (this.isNativeAndroid()) {
      try {
        await LocalNotifications.cancel({ notifications: [{ id }] });
      } catch {
        // Safe no-op
      }
    }
  }

  public async getPendingLocalNotificationCount(): Promise<number> {
    if (this.isNativeAndroid()) {
      try {
        const res = await LocalNotifications.getPending();
        return res.notifications.length;
      } catch {
        return 0;
      }
    }
    return this.webTimers.size;
  }

  public onNotificationTap(callback: (event: NotificationTapEvent) => void): () => void {
    if (this.isNativeAndroid()) {
      const handlePromise = LocalNotifications.addListener(
        'localNotificationActionPerformed',
        (action) => {
          const extra = (action.notification.extra ?? {}) as {
            route?: string;
            entityId?: string;
          };
          callback({ route: extra.route, entityId: extra.entityId });
        },
      );
      return () => {
        void handlePromise.then((h) => h.remove());
      };
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const handler = (ev: MessageEvent) => {
        const data = ev.data as { type?: string; route?: string; entityId?: string } | null;
        if (data?.type === 'TF_NOTIFICATION_CLICK') {
          callback({ route: data.route, entityId: data.entityId });
        }
      };
      navigator.serviceWorker.addEventListener('message', handler);
      return () => navigator.serviceWorker.removeEventListener('message', handler);
    }
    return () => {};
  }

  public isWebPushSupported(): boolean {
    if (this.isNativeAndroid()) return false;
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      typeof Notification !== 'undefined'
    );
  }

  public async getWebPushSubscription(): Promise<WebPushSubscriptionData | null> {
    if (!this.isWebPushSupported()) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return null;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return null;
      return extractPushSubscriptionData(sub);
    } catch {
      return null;
    }
  }

  public async subscribeWebPush(
    vapidPublicKeyBase64Url: string,
  ): Promise<WebPushSubscriptionData> {
    if (!this.isWebPushSupported()) {
      throw new Error(
        'Browser ini tidak mendukung Web Push API (atau buka melalui HTTPS / PWA yang terinstal).',
      );
    }
    const cleanKey = vapidPublicKeyBase64Url.trim();
    if (!cleanKey || cleanKey.length < 40) {
      throw new Error('VAPID Public Key tidak valid.');
    }
    const granted = await this.requestNotificationPermission();
    if (!granted) {
      throw new Error(
        'Izin notifikasi ditolak browser. Aktifkan izin notifikasi di pengaturan browser terlebih dahulu.',
      );
    }

    const reg =
      (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.ready);
    if (!reg) {
      throw new Error(
        'Service Worker PWA belum aktif. Muat ulang halaman pada build produksi HTTPS (Vercel) lalu coba lagi.',
      );
    }

    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      return extractPushSubscriptionData(existing);
    }

    const rawBytes = base64ToBytes(cleanKey);
    const appServerKey = rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength,
    ) as ArrayBuffer;

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey,
    });
    return extractPushSubscriptionData(sub);
  }

  public async unsubscribeWebPush(): Promise<string | null> {
    if (!this.isWebPushSupported()) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return null;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return null;
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      return endpoint;
    } catch {
      return null;
    }
  }

  public async saveTextFile(fileName: string, content: string, mimeType: string): Promise<void> {
    if (this.isNativeAndroid()) {
      await Filesystem.writeFile({
        path: `TaskFlow/${fileName}`,
        data: content,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return;
    }
    this.triggerBrowserDownload(fileName, new Blob([content], { type: mimeType }));
  }

  public async saveBinaryFile(
    fileName: string,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<void> {
    if (this.isNativeAndroid()) {
      await Filesystem.writeFile({
        path: `TaskFlow/${fileName}`,
        data: bytesToBase64(bytes),
        directory: Directory.Documents,
        recursive: true,
      });
      return;
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    this.triggerBrowserDownload(fileName, new Blob([copy], { type: mimeType }));
  }

  private triggerBrowserDownload(fileName: string, blob: Blob): void {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2500);
  }

  public async getPreference(key: string): Promise<string | null> {
    try {
      const res = await Preferences.get({ key });
      if (res.value !== null && res.value !== undefined) return res.value;
    } catch {
      // Fallback to in-memory preference map in non-browser tests
    }
    return this.memoryPrefs.get(key) ?? null;
  }

  public async setPreference(key: string, value: string): Promise<void> {
    this.memoryPrefs.set(key, value);
    try {
      await Preferences.set({ key, value });
    } catch {
      // Safe fallback in test environment
    }
  }

  public async removePreference(key: string): Promise<void> {
    this.memoryPrefs.delete(key);
    try {
      await Preferences.remove({ key });
    } catch {
      // Safe fallback
    }
  }

  public onAppResume(callback: () => void): () => void {
    if (this.isNativeAndroid()) {
      const handlePromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) callback();
      });
      return () => {
        void handlePromise.then((h) => h.remove());
      };
    }
    if (typeof document !== 'undefined') {
      const handler = () => {
        if (document.visibilityState === 'visible') callback();
      };
      document.addEventListener('visibilitychange', handler);
      return () => document.removeEventListener('visibilitychange', handler);
    }
    return () => {};
  }
}
