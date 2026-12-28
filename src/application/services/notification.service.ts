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
  userEmail: string;
  emailVerified: boolean;
  emailNotificationsEnabled: boolean;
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
  private readonly userRepo: GlobalRepository<'users'>;
  private readonly memberRepo: TenantRepository<'business_members'>;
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
    this.userRepo = new GlobalRepository(storage, 'users');
    this.memberRepo = new TenantRepository(storage, 'business_members');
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
      user,
      member,
    ] = await Promise.all([
      this.platform.getNotificationPermissionState(),
      this.platform.checkExactAlarmPermission(),
      this.platform.getPendingLocalNotificationCount(),
      this.getDefaultTaskReminderHours(ctx.businessId),
      this.platform.getWebPushSubscription(),
      this.getVapidConfig(),
      this.cloudSync.getWorkspaceBinding(ctx.businessId),
      this.cloudSync.getPushQueueStatus(ctx),
      this.userRepo.getById(ctx.userId),
      this.memberRepo.getById(ctx.businessId, ctx.memberId),
    ]);

    const userEmail = (user?.email ?? member?.email ?? '').trim().toLowerCase();
    const emailVerified = Boolean(user?.email_verified_at || member?.email_verified_at);
    const emailNotificationsEnabled = member?.email_notifications_enabled ?? true;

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
      userEmail,
      emailVerified,
      emailNotificationsEnabled,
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
   * Queues an immediate test message on Supabase's $0 free email + push worker for the current user.
   */
  public async queueTestEmailNotification(ctx: AuthContext): Promise<{
    queued: boolean;
    recipientEmail: string;
  }> {
    const [user, member] = await Promise.all([
      this.userRepo.getById(ctx.userId),
      this.memberRepo.getById(ctx.businessId, ctx.memberId),
    ]);
    const email = (user?.email ?? member?.email ?? '').trim().toLowerCase();
    if (!email) {
      throw new ValidationError(
        'Email akun Anda belum diisi. Tambahkan email di Pengaturan → Keamanan, Email & 2FA terlebih dahulu.',
      );
    }
    const verifiedAt = user?.email_verified_at ?? member?.email_verified_at ?? null;
    if (!verifiedAt) {
      throw new ValidationError(
        `Email ${email} belum diverifikasi. Lakukan verifikasi OTP/tautan di tab Keamanan, Email & 2FA agar notifikasi email gratis dapat dikirim.`,
      );
    }
    if (member?.email_notifications_enabled === false) {
      throw new ValidationError(
        'Notifikasi email untuk akun Anda sedang dimatikan. Aktifkan sakelar notifikasi email terlebih dahulu.',
      );
    }
    const binding = await this.cloudSync.getWorkspaceBinding(ctx.businessId);
    if (!binding || binding.isRevoked) {
      throw new ValidationError(
        'Aktifkan "Sinkronisasi Online (Supabase)" agar worker notifikasi email gratis ($0) dapat mengirim pesan latar belakang.',
      );
    }

    // Ensure server has latest email + verified status before queueing
    await this.cloudSync.syncMyEmailPreferences(ctx, {
      email,
      emailVerifiedAt: verifiedAt,
      emailNotificationsEnabled: true,
    });

    const queued = await this.cloudSync.enqueuePushReminder(ctx, {
      sourceKey: `email_test:${ctx.memberId}:${Date.now()}`,
      targetMemberId: ctx.memberId,
      title: 'Tes Notifikasi Email Gratis TaskFlow UMKM',
      body: `Halo ${ctx.actorName}, jalur notifikasi email gratis ($0) untuk ${email} telah terhubung dan siap mengirim pengingat tugas serta pesan tim.`,
      route: 'settings',
      entityId: ctx.memberId,
      scheduledFor: nowIso(),
      sendEmail: true,
    });
    return { queued, recipientEmail: email };
  }

  /**
   * Notifies an assigned team member when a task is assigned/re-assigned to them
   * (triggers both Web Push & $0 Free Email channel when online).
   */
  public async notifyTaskAssigned(ctx: AuthContext, task: Task): Promise<boolean> {
    if (!task.assignee_member_id || task.assignee_member_id === ctx.memberId) {
      return false;
    }
    const dueLabel = task.due_date
      ? ` • Tenggat: ${new Date(task.due_date).toLocaleDateString('id-ID')}`
      : '';
    return await this.cloudSync.enqueuePushReminder(ctx, {
      sourceKey: `task_assign:${task.id}:${task.assignee_member_id}:${task.version}`,
      targetMemberId: task.assignee_member_id,
      title: `Tugas Baru untuk Anda: ${task.title}`,
      body: `${ctx.actorName} menugaskan "${task.title}" (prioritas: ${task.priority}${dueLabel}).`,
      route: 'productivity',
      entityId: task.id,
      scheduledFor: nowIso(),
      sendEmail: true,
    });
  }

  /**
   * Notifies the task assignee when another member leaves a message/comment on their task.
   */
  public async notifyTaskComment(
    ctx: AuthContext,
    task: Task,
    commentId: string,
    commentText: string,
  ): Promise<boolean> {
    if (!task.assignee_member_id || task.assignee_member_id === ctx.memberId) {
      return false;
    }
    const snippet = commentText.trim().slice(0, 180);
    return await this.cloudSync.enqueuePushReminder(ctx, {
      sourceKey: `task_comment:${commentId}`,
      targetMemberId: task.assignee_member_id,
      title: `Pesan Baru pada Tugas: ${task.title}`,
      body: `${ctx.actorName}: "${snippet}"`,
      route: 'productivity',
      entityId: task.id,
      scheduledFor: nowIso(),
      sendEmail: true,
    });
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
