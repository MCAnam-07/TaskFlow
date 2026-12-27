import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@/app/container';
import { validateVapidPublicKey } from '@/application/services/notification.service';
import { IntegrityError } from '@/domain/errors/domain-errors';
import type {
  LocalNotificationPayload,
  NotificationPermissionState,
  PlatformAdapter,
  WebPushSubscriptionData,
} from '@/domain/ports/platform.port';
import {
  DefaultPlatformAdapter,
  stableNotificationId,
} from '@/infrastructure/platform/platform.adapter';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import type {
  CloudSyncTransport,
  SupabaseEndpointConfig,
} from '@/infrastructure/sync/supabase-sync.client';
import { generateUuid } from '@/presentation/lib/utils';

class MockBackgroundPlatform extends DefaultPlatformAdapter implements PlatformAdapter {
  public readonly scheduled = new Map<number, LocalNotificationPayload>();
  public readonly cancelledIds: number[] = [];
  public permissionState: NotificationPermissionState = 'granted';
  public mockPushSub: WebPushSubscriptionData | null = null;

  public override async getNotificationPermissionState(): Promise<NotificationPermissionState> {
    return this.permissionState;
  }

  public override async requestNotificationPermission(): Promise<boolean> {
    this.permissionState = 'granted';
    return true;
  }

  public override async scheduleLocalNotification(
    payload: LocalNotificationPayload,
  ): Promise<void> {
    this.deliveredNotifications.push(payload);
    this.scheduled.set(payload.id, payload);
  }

  public override async cancelLocalNotification(id: number): Promise<void> {
    this.cancelledIds.push(id);
    this.scheduled.delete(id);
  }

  public override async getPendingLocalNotificationCount(): Promise<number> {
    return this.scheduled.size;
  }

  public override isWebPushSupported(): boolean {
    return true;
  }

  public override async getWebPushSubscription(): Promise<WebPushSubscriptionData | null> {
    return this.mockPushSub;
  }

  public override async subscribeWebPush(
    _vapidPublicKeyBase64Url: string,
  ): Promise<WebPushSubscriptionData> {
    this.mockPushSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/mock-device-endpoint-001',
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
      auth: 'tBHItJI5svbpez7KI4CCXg',
    };
    return this.mockPushSub;
  }

  public override async unsubscribeWebPush(): Promise<string | null> {
    const old = this.mockPushSub?.endpoint ?? null;
    this.mockPushSub = null;
    return old;
  }
}

class InMemoryPushSupabaseTransport implements CloudSyncTransport {
  public readonly subscriptions = new Map<string, { businessId: string; endpoint: string }>();
  public readonly scheduledPushes = new Map<
    string,
    { title: string; scheduledFor: string; status: string }
  >();

  public async callRpc<TResult>(
    _config: SupabaseEndpointConfig,
    rpcName: string,
    params: Record<string, unknown> = {},
  ): Promise<TResult> {
    switch (rpcName) {
      case 'tf_ping':
        return { ok: true, server_time: new Date().toISOString() } as TResult;
      case 'tf_register_workspace':
        return { ok: true, business_id: params.p_business_id } as TResult;
      case 'tf_pull_changes':
        return {
          ok: true,
          is_revoked: false,
          server_role: 'owner',
          latest_seq: 0,
          records: [],
        } as TResult;
      case 'tf_push_changes':
        return {
          ok: true,
          is_revoked: false,
          server_role: 'owner',
          accepted: 0,
          rejected: [],
          latest_seq: 0,
        } as TResult;
      case 'tf_upsert_push_subscription': {
        const endpoint = String(params.p_endpoint);
        this.subscriptions.set(endpoint, {
          businessId: String(params.p_business_id),
          endpoint,
        });
        return { ok: true } as TResult;
      }
      case 'tf_delete_push_subscription': {
        const endpoint = params.p_endpoint ? String(params.p_endpoint) : null;
        if (endpoint) {
          this.subscriptions.delete(endpoint);
        } else {
          this.subscriptions.clear();
        }
        return { ok: true } as TResult;
      }
      case 'tf_enqueue_push_reminder': {
        const key = `${params.p_business_id}:${params.p_source_key}`;
        this.scheduledPushes.set(key, {
          title: String(params.p_title),
          scheduledFor: String(params.p_scheduled_for),
          status: 'pending',
        });
        return { ok: true } as TResult;
      }
      case 'tf_cancel_push_reminder': {
        const key = `${params.p_business_id}:${params.p_source_key}`;
        const existing = this.scheduledPushes.get(key);
        if (existing) {
          existing.status = 'cancelled';
        }
        return { ok: true } as TResult;
      }
      case 'tf_list_push_status': {
        let pending = 0;
        for (const item of this.scheduledPushes.values()) {
          if (item.status === 'pending') pending += 1;
        }
        return {
          ok: true,
          active_subscriptions: this.subscriptions.size,
          pending_pushes: pending,
        } as TResult;
      }
      default:
        throw new Error(`Unknown RPC: ${rpcName}`);
    }
  }
}

describe('Background Reminder Notifications (Android Local Alarm, Web SW Timer & Closed-Browser Web Push VAPID)', () => {
  it('computes deterministic positive 31-bit notification IDs and strictly rejects VAPID private keys', () => {
    const id1 = stableNotificationId('reminder:abc-123');
    const id2 = stableNotificationId('reminder:abc-123');
    const id3 = stableNotificationId('task_due:abc-123');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1).toBeGreaterThanOrEqual(10_000);
    expect(id1).toBeLessThan(2_000_000_000);

    // Must block PEM or JWK private keys from ever entering frontend/browser settings
    expect(() =>
      validateVapidPublicKey('-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEG...'),
    ).toThrow(IntegrityError);
    expect(() =>
      validateVapidPublicKey('{"kty":"EC","crv":"P-256","d":"secret-private-d"}'),
    ).toThrow(IntegrityError);

    // Valid RFC 8292 base64url VAPID public key passes cleanly
    const validVapidPub =
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    expect(validateVapidPublicKey(validVapidPub)).toBe(validVapidPub);
  });

  it('auto-schedules & cancels task deadline alarms, reminder alarms, Web Push queue, and test notifications', async () => {
    const storage = new DexieStorageAdapter(`tf_notif_${generateUuid()}`);
    const platform = new MockBackgroundPlatform();
    const transport = new InMemoryPushSupabaseTransport();
    const app = await createAppContainer({ storage, platform, syncTransport: transport });

    const reg = await app.auth.registerOwnerAndBusiness({
      fullName: 'Dewi Owner',
      username: 'dewi.notif',
      email: 'dewi@toko.id',
      phone: '081200001111',
      password: 'Password123!',
      businessName: 'Toko Dewi Mandiri',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ctx = app.auth.toAuthContext(reg.session);

    // Bind workspace to Supabase so closed-browser Web Push queueing is also exercised
    await app.cloudSync.saveConfig(ctx, {
      supabaseUrl: 'https://demo-push.supabase.co',
      supabaseKey: 'sb_publishable_demo_public_key_999999',
      autoSyncEnabled: true,
    });
    await app.cloudSync.enableWorkspaceSync(ctx);

    // Enable Web Push VAPID subscription
    const validVapidPub =
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    const pushEnable = await app.notifications.enableWebPush(ctx, validVapidPub);
    expect(pushEnable.endpoint).toContain('https://fcm.googleapis.com/');
    expect(transport.subscriptions.size).toBe(1);

    // 1. Creating a task with a future due_date auto-schedules local OS/Web alarm + Supabase Push
    const futureDue = new Date(Date.now() + 48 * 3600_000).toISOString();
    const task = await app.tasks.createTask(ctx, {
      title: 'Bayar Tagihan Pemasok Beras',
      due_date: futureDue,
      priority: 'high',
    });
    const taskAlarmId = stableNotificationId(`task_due:${task.id}`);
    expect(platform.scheduled.has(taskAlarmId)).toBe(true);
    expect(platform.scheduled.get(taskAlarmId)?.allowWhileIdle).toBe(true);
    expect(platform.scheduled.get(taskAlarmId)?.route).toBe('productivity');
    expect(transport.scheduledPushes.get(`${ctx.businessId}:task_due:${task.id}`)?.status).toBe(
      'pending',
    );

    // Completing the task automatically cancels BOTH local alarm & queued Supabase Web Push
    await app.tasks.changeStatus(ctx, task.id, 'completed');
    expect(platform.scheduled.has(taskAlarmId)).toBe(false);
    expect(platform.cancelledIds).toContain(taskAlarmId);
    expect(transport.scheduledPushes.get(`${ctx.businessId}:task_due:${task.id}`)?.status).toBe(
      'cancelled',
    );

    // 2. Creating a calendar reminder schedules local alarm + Web Push, dismissing cancels both
    const futureRemind = new Date(Date.now() + 3 * 3600_000).toISOString();
    const reminder = await app.calendar.createReminder(ctx, {
      title: 'Cek Suhu Freezer Gudang',
      message: 'Pastikan suhu di bawah -15°C sebelum toko tutup.',
      remind_at: futureRemind,
    });
    const remAlarmId = stableNotificationId(`reminder:${reminder.id}`);
    expect(platform.scheduled.has(remAlarmId)).toBe(true);
    expect(transport.scheduledPushes.get(`${ctx.businessId}:reminder:${reminder.id}`)?.status).toBe(
      'pending',
    );

    await app.calendar.dismissReminder(ctx, reminder.id);
    expect(platform.scheduled.has(remAlarmId)).toBe(false);
    expect(transport.scheduledPushes.get(`${ctx.businessId}:reminder:${reminder.id}`)?.status).toBe(
      'cancelled',
    );

    // 3. Test notification + resync upcoming alarms + disable Web Push
    const activeTask = await app.tasks.createTask(ctx, {
      title: 'Restock Kemasan Kopi',
      due_date: new Date(Date.now() + 12 * 3600_000).toISOString(),
    });
    platform.scheduled.clear(); // Simulate OS reboot / fresh session before resync
    const resync = await app.notifications.resyncAllUpcomingAlarms(ctx);
    expect(resync.tasksScheduled).toBeGreaterThanOrEqual(1);
    expect(platform.scheduled.has(stableNotificationId(`task_due:${activeTask.id}`))).toBe(true);

    const testRes = await app.notifications.sendTestNotification(ctx);
    expect(testRes.delivered).toBe(true);

    const status = await app.notifications.getStatus(ctx);
    expect(status.webPushSubscribed).toBe(true);
    expect(status.remoteActiveSubscriptions).toBe(1);
    expect(status.remotePendingPushes).toBeGreaterThanOrEqual(1);

    await app.notifications.disableWebPush(ctx);
    expect(transport.subscriptions.size).toBe(0);
    expect((await app.notifications.getStatus(ctx)).webPushSubscribed).toBe(false);

    await storage.close();
  });
});
