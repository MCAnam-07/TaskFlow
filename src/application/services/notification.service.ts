import type { Reminder, Task } from '@/domain/entities/types';
import { IntegrityError, ValidationError } from '@/domain/errors/domain-errors';
import type { AuthContext } from '@/domain/permissions/rbac';
import type {
  ExactAlarmPermissionState,
  NotificationPermissionState,
  PlatformAdapter,
} from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { stableNotificationId } from '@/infrastructure/platform/platform.adapter';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';
import type { CloudSyncService } from './cloud-sync.service';

const VAPID_PUBLIC_KEY_SETTING = 'web_push_vapid_public_key_v1';

export interface NotificationSystemStatus {
  platform: 'web' | 'android';
  permission: NotificationPermissionState;
  exactAlarm: ExactAlarmPermissionState;
  pendingLocalAlarms: number;
  defaultTaskReminderHours: number;
  webPushSupported: boolean;
  webPushSubscribed: boolean;
  webPushEndpoint: string | null;
  vapidPublicKey: string;
  vapidSource: 'vercel_env' | 'custom_settings' | 'unconfigured';
  cloudWorkspaceBound: boolean;
  remoteActiveSubscriptions: number;
  remotePendingPushes: number;
}

export interface AlarmResyncSummary {
  remindersScheduled: number;
  tasksScheduled: number;
  remotePushesQueued: number;
  pendingLocalAlarms: number;
}

function getEnvVapidPublicKey(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    return (env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * Validates that a supplied key is a Base64URL uncompressed EC P-256 VAPID Public Key (65 bytes -> ~87 chars)
 * and rejects accidental paste of private keys / PEM files.
 */
export function validateVapidPublicKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) {
    throw new ValidationError('VAPID Public Key wajib diisi.');
  }
  if (/BEGIN .*PRIVATE KEY/i.test(clean) || clean.includes('"d"')) {
    throw new IntegrityError(
      'DITOLAK DEMI KEAMANAN: Jangan masukkan VAPID Private Key ke aplikasi/browser! Masukkan hanya VAPID Public Key (VITE_VAPID_PUBLIC_KEY).',
    );
  }
  if (!/^[A-Za-z0-9_-]{65,120}$/.test(clean)) {
    throw new ValidationError(
      'Format VAPID Public Key tidak valid. Hasilkan kunci dengan perintah `npm run push:vapid` lalu salin bagian VITE_VAPID_PUBLIC_KEY.',
    );
  }
  return clean;
}

export class NotificationService {
  private readonly storage: StorageAdapter;
  private readonly platform: PlatformAdapter;
  private readonly cloudSync: CloudSyncService;
  private readonly appSettingRepo: GlobalRepository<'app_settings'>;
  private readonly settingsRepo: TenantRepository<'business_settings'>;
  private readonly taskRepo: TenantRepository<'tasks'>;
  private readonly reminderRepo: TenantRepository<'reminders'>;

  constructor(
    storage: StorageAdapter,
    platform: PlatformAdapter,
    cloudSync: CloudSyncService,
  ) {
    this.storage = storage;
    this.platform = platform;
    this.cloudSync = cloudSync;
    this.appSettingRepo = new GlobalRepository(storage, 'app_settings');
    this.settingsRepo = new TenantRepository(storage, 'business_settings');
    this.taskRepo = new TenantRepository(storage, 'tasks');
    this.reminderRepo = new TenantRepository(storage, 'reminders');
  }

  public async getVapidConfig(): Promise<{
    publicKey: string;
    source: 'vercel_env' | 'custom_settings' | 'unconfigured';
  }> {
    const all = await this.appSettingRepo.getAll();
    const saved = all.find((s) => s.key === VAPID_PUBLIC_KEY_SETTING);
    if (saved) {
      try {
        const parsed = JSON.parse(saved.value_json) as { publicKey?: string };
        if (parsed.publicKey?.trim()) {
          return { publicKey: parsed.publicKey.trim(), source: 'custom_settings' };
        }
      } catch {
        // Ignore malformed setting
      }
    }
    const envKey = getEnvVapidPublicKey();
    if (envKey) {
      return { publicKey: envKey, source: 'vercel_env' };
    }
    return { publicKey: '', source: 'unconfigured' };
  }

  public async saveCustomVapidPublicKey(ctx: AuthContext, rawKey: string): Promise<string> {
    const clean = validateVapidPublicKey(rawKey);
    const all = await this.appSettingRepo.getAll({ includeDeleted: true });
    const existing = all.find((s) => s.key === VAPID_PUBLIC_KEY_SETTING);
    const json = JSON.stringify({ publicKey: clean });
    if (existing) {
      await this.storage.put('app_settings', {
        ...existing,
        value_json: json,
        deleted_at: null,
        updated_at: nowIso(),
        version: existing.version + 1,
      });
    } else {
      await this.appSettingRepo.create({
        key: VAPID_PUBLIC_KEY_SETTING,
        value_json: json,
        created_by: ctx.userId,
      });
    }
    return clean;
  }

  private async getDefaultTaskReminderHours(businessId: string): Promise<number> {
    const list = await this.settingsRepo.list(businessId);
    const hours = list[0]?.default_task_reminder_hours;
    return typeof hours === 'number' && hours > 0 ? hours : 24;
  }

  public async getStatus(ctx: AuthContext): Promise<NotificationSystemStatus> {
    const [
      permission,
      exactAlarm,
      pendingLocalAlarms,
      defaultTaskReminderHours,
      pushSub,
      vapidCfg,
      binding,
      remoteQueue,
    ] = await Promise.all([
      this.platform.getNotificationPermissionState(),
      this.platform.checkExactAlarmPermission(),
      this.platform.getPendingLocalNotificationCount(),
      this.getDefaultTaskReminderHours(ctx.businessId),
      this.platform.getWebPushSubscription(),
      this.getVapidConfig(),
      this.cloudSync.getWorkspaceBinding(ctx.businessId),
      this.cloudSync.getPushQueueStatus(ctx),
    ]);

    return {
      platform: this.platform.platform,
      permission,
      exactAlarm,
      pendingLocalAlarms,
      defaultTaskReminderHours,
      webPushSupported: this.platform.isWebPushSupported(),
      webPushSubscribed: Boolean(pushSub),
      webPushEndpoint: pushSub?.endpoint ?? null,
      vapidPublicKey: vapidCfg.publicKey,
      vapidSource: vapidCfg.source,
      cloudWorkspaceBound: Boolean(binding && !binding.isRevoked),
      remoteActiveSubscriptions: remoteQueue?.activeSubscriptions ?? 0,
      remotePendingPushes: remoteQueue?.pendingPushes ?? 0,
    };
  }

  public async requestPermission(): Promise<boolean> {
    return await this.platform.requestNotificationPermission();
  }

  public async openExactAlarmSettings(): Promise<void> {
    await this.platform.openExactAlarmSettings();
  }

  /**
   * Immediately delivers a real test notification via Android OS or Web Service Worker/Notification API.
   */
  public async sendTestNotification(ctx: AuthContext): Promise<{ delivered: boolean; permission: NotificationPermissionState }> {
    const granted = await this.platform.requestNotificationPermission();
    const permission = await this.platform.getNotificationPermissionState();
    await this.platform.scheduleLocalNotification({
      id: stableNotificationId(`test:${ctx.businessId}`),
      title: 'Tes Notifikasi TaskFlow UMKM Berhasil',
      body: this.platform.isNativeAndroid()
        ? 'Alarm latar belakang Android aktif — pengingat akan tetap berbunyi walau aplikasi ditutup.'
        : 'Notifikasi browser aktif — pengingat jadwal & tenggat tugas siap bekerja.',
      tag: 'taskflow-test-notification',
      route: 'calendar',
      allowWhileIdle: true,
    });
    return { delivered: granted, permission };
  }

  /**
   * Schedules both local OS/Web alarm AND optional closed-browser Supabase Web Push for a reminder.
   */
  public async scheduleReminderAlarm(ctx: AuthContext, reminder: Reminder): Promise<boolean> {
    const sourceKey = `reminder:${reminder.id}`;
    const notifId = stableNotificationId(sourceKey);

    if (reminder.is_dismissed || reminder.is_triggered || reminder.deleted_at) {
      await this.cancelReminderAlarm(ctx, reminder.id);
      return false;
    }

    const remindDate = new Date(reminder.remind_at);
    if (Number.isNaN(remindDate.getTime()) || remindDate.getTime() <= Date.now()) {
      return false;
    }

    const title = reminder.title;
    const body = reminder.message || 'Pengingat jadwal dari TaskFlow UMKM';

    await this.platform.scheduleLocalNotification({
      id: notifId,
      title,
      body,
      scheduleAt: remindDate,
      tag: sourceKey,
      route: reminder.linked_entity_type === 'task' ? 'productivity' : 'calendar',
      entityId: reminder.linked_entity_id ?? reminder.id,
      allowWhileIdle: true,
    });

    const pushed = await this.cloudSync.enqueuePushReminder(ctx, {
      sourceKey,
      targetMemberId: reminder.target_member_id ?? ctx.memberId,
      title,
      body,
      route: reminder.linked_entity_type === 'task' ? 'productivity' : 'calendar',
      entityId: reminder.linked_entity_id ?? reminder.id,
      scheduledFor: remindDate.toISOString(),
    });

    return pushed;
  }

  public async cancelReminderAlarm(ctx: AuthContext, reminderId: string): Promise<void> {
    const sourceKey = `reminder:${reminderId}`;
    await this.platform.cancelLocalNotification(stableNotificationId(sourceKey));
    await this.cloudSync.cancelPushReminder(ctx, sourceKey);
  }

  /**
   * Automatically arms (or cancels) a background reminder notification for a task's due date
   * based on `business_settings.default_task_reminder_hours`.
   */
  public async syncTaskDeadlineAlarm(ctx: AuthContext, task: Task): Promise<boolean> {
    const sourceKey = `task_due:${task.id}`;
    const notifId = stableNotificationId(sourceKey);

    const isClosed =
      task.deleted_at !== null ||
      task.status === 'completed' ||
      task.status === 'cancelled' ||
      !task.due_date;

    if (isClosed) {
      await this.platform.cancelLocalNotification(notifId);
      await this.cloudSync.cancelPushReminder(ctx, sourceKey);
      return false;
    }

    const dueMs = new Date(task.due_date!).getTime();
    const now = Date.now();
    if (Number.isNaN(dueMs) || dueMs <= now) {
      await this.platform.cancelLocalNotification(notifId);
      return false;
    }

    const leadHours = await this.getDefaultTaskReminderHours(ctx.businessId);
    const leadMs = Math.max(0.25, leadHours) * 3600_000;
    const candidateMs = dueMs - leadMs;
    const scheduleDate = new Date(candidateMs > now + 5_000 ? candidateMs : dueMs);

    const leadLabel =
      leadHours < 1 ? `${Math.round(leadHours * 60)} menit` : `${leadHours} jam`;
    const title = `Pengingat Tenggat: ${task.title}`;
    const body =
      candidateMs > now + 5_000
        ? `Tugas jatuh tempo dalam ${leadLabel}. Buka TaskFlow UMKM untuk memeriksa progres.`
        : `Tugas "${task.title}" telah mencapai batas waktu tenggat.`;

    await this.platform.scheduleLocalNotification({
      id: notifId,
      title,
      body,
      scheduleAt: scheduleDate,
      tag: sourceKey,
      route: 'productivity',
      entityId: task.id,
      allowWhileIdle: true,
    });

    const pushed = await this.cloudSync.enqueuePushReminder(ctx, {
      sourceKey,
      targetMemberId: task.assignee_member_id ?? null,
      title,
      body,
      route: 'productivity',
      entityId: task.id,
      scheduledFor: scheduleDate.toISOString(),
    });

    return pushed;
  }

  /**
   * Re-arms all upcoming local OS/Web notifications (and remote Web Push queue if bound)
   * on app open, resume, or after syncing changes from other team devices.
   */
  public async resyncAllUpcomingAlarms(ctx: AuthContext): Promise<AlarmResyncSummary> {
    const [reminders, tasks] = await Promise.all([
      this.reminderRepo.list(ctx.businessId),
      this.taskRepo.list(ctx.businessId),
    ]);

    const now = Date.now();
    let remindersScheduled = 0;
    let tasksScheduled = 0;
    let remotePushesQueued = 0;

    for (const r of reminders) {
      if (r.is_dismissed || r.is_triggered) continue;
      if (new Date(r.remind_at).getTime() > now) {
        const queued = await this.scheduleReminderAlarm(ctx, r);
        remindersScheduled += 1;
        if (queued) remotePushesQueued += 1;
      }
    }

    for (const t of tasks) {
      if (t.status === 'completed' || t.status === 'cancelled' || !t.due_date) continue;
      if (new Date(t.due_date).getTime() > now) {
        const queued = await this.syncTaskDeadlineAlarm(ctx, t);
        tasksScheduled += 1;
        if (queued) remotePushesQueued += 1;
      }
    }

    const pendingLocalAlarms = await this.platform.getPendingLocalNotificationCount();
    return {
      remindersScheduled,
      tasksScheduled,
      remotePushesQueued,
      pendingLocalAlarms,
    };
  }

  /**
   * Enables closed-browser Web Push notifications via browser PushManager + Supabase VAPID queue.
   */
  public async enableWebPush(
    ctx: AuthContext,
    overrideVapidPublicKey?: string,
  ): Promise<{ endpoint: string; resynced: AlarmResyncSummary }> {
    let vapidKey = overrideVapidPublicKey?.trim() ?? '';
    if (vapidKey) {
      vapidKey = await this.saveCustomVapidPublicKey(ctx, vapidKey);
    } else {
      const cfg = await this.getVapidConfig();
      vapidKey = cfg.publicKey;
    }
    const validKey = validateVapidPublicKey(vapidKey);

    const binding = await this.cloudSync.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) {
      throw new ValidationError(
        'Web Push (saat browser ditutup) membutuhkan "Sinkronisasi Online (Supabase)" aktif pada usaha ini terlebih dahulu.',
      );
    }

    const subscription = await this.platform.subscribeWebPush(validKey);
    await this.cloudSync.upsertPushSubscription(ctx, subscription);
    const resynced = await this.resyncAllUpcomingAlarms(ctx);

    return { endpoint: subscription.endpoint, resynced };
  }

  public async disableWebPush(ctx: AuthContext): Promise<void> {
    const oldEndpoint = await this.platform.unsubscribeWebPush();
    await this.cloudSync.deletePushSubscription(ctx, oldEndpoint ?? undefined);
  }
}
