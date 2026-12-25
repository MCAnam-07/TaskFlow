import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import type { LocalNotificationPayload, PlatformAdapter } from '@/domain/ports/platform.port';
import { bytesToBase64, bytesToHex, randomBytes, sha256Hex } from '@/infrastructure/crypto/crypto.service';

const DEVICE_ID_PREF_KEY = 'taskflow_device_id';
const DEVICE_KEY_PREF_KEY = 'taskflow_device_key';

function formatCodeGroups(prefix: string, hexUpper: string): string {
  return `${prefix}-${hexUpper.slice(0, 4)}-${hexUpper.slice(4, 8)}-${hexUpper.slice(8, 12)}`;
}

export class DefaultPlatformAdapter implements PlatformAdapter {
  public readonly platform: 'web' | 'android';
  private readonly memoryPrefs = new Map<string, string>();
  public readonly deliveredNotifications: LocalNotificationPayload[] = [];

  constructor() {
    this.platform = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
      ? 'android'
      : 'web';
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

  public async requestNotificationPermission(): Promise<boolean> {
    try {
      if (this.isNativeAndroid()) {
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

  public async scheduleLocalNotification(payload: LocalNotificationPayload): Promise<void> {
    this.deliveredNotifications.push(payload);
    try {
      if (this.isNativeAndroid()) {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: payload.id,
              title: payload.title,
              body: payload.body,
              schedule: payload.scheduleAt ? { at: payload.scheduleAt } : undefined,
            },
          ],
        });
        return;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(payload.title, { body: payload.body });
      }
    } catch {
      // Safe no-op in headless/test environments without native notification daemon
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
