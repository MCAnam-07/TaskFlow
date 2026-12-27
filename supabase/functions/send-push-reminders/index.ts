/**
 * TaskFlow UMKM — Supabase Edge Function: `send-push-reminders`
 *
 * Mengirim Web Push Notification (VAPID RFC 8292 + AES-128-GCM RFC 8291) ke perangkat Web PWA
 * meskipun browser/HP sedang ditutup penuh. Berjalan di Supabase Free Tier ($0 / 500k invocations/bulan).
 *
 * Required Supabase Edge Function Secrets:
 *   - SUPABASE_URL (otomatis disediakan Supabase)
 *   - SUPABASE_SERVICE_ROLE_KEY (otomatis disediakan Supabase)
 *   - VAPID_PUBLIC_KEY (hasil dari `npm run push:vapid`)
 *   - VAPID_PRIVATE_KEY (RAHASIA, hasil dari `npm run push:vapid`)
 *   - VAPID_SUBJECT (contoh: "mailto:owner@usahaanda.id")
 *   - PUSH_CRON_SECRET (token rahasia untuk memanggil fungsi ini dari pg_cron / cron eksternal)
 *
 * Deploy:
 *   npx supabase functions deploy send-push-reminders --no-verify-jwt
 */

import webpush from 'npm:web-push@3.6.7';

interface DuePushReminder {
  id: string;
  business_id: string;
  source_key: string;
  target_member_id: string | null;
  title: string;
  body: string;
  route: string;
  entity_id: string | null;
  scheduled_for: string;
  attempts: number;
}

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function supabaseRest<T>(
  supabaseUrl: string,
  serviceRoleKey: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase REST ${path} failed (${res.status}): ${text}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@taskflow-umkm.local';
  const cronSecret = Deno.env.get('PUSH_CRON_SECRET') ?? '';

  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey) {
    return new Response(
      JSON.stringify({
        error:
          'Missing required secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Require PUSH_CRON_SECRET or SUPABASE_SERVICE_ROLE_KEY in Authorization: Bearer <token>
  const authHeader = req.headers.get('Authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const allowedByCron = Boolean(cronSecret) && constantTimeEqual(bearer, cronSecret);
  const allowedByServiceRole = constantTimeEqual(bearer, serviceRoleKey);
  if (!bearer || (!allowedByCron && !allowedByServiceRole)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  try {
    // 1. Atomically claim up to 50 due reminders (FOR UPDATE SKIP LOCKED inside PostgreSQL)
    const dueItems = await supabaseRest<DuePushReminder[]>(
      supabaseUrl,
      serviceRoleKey,
      '/rest/v1/rpc/tf_claim_due_push_reminders',
      {
        method: 'POST',
        body: JSON.stringify({ p_limit: 50 }),
      },
    );

    let sentReminders = 0;
    let failedReminders = 0;
    let deactivatedSubscriptions = 0;

    for (const item of dueItems ?? []) {
      try {
        // 2. Fetch active Web Push subscriptions for target member (or all active members in business)
        const query = new URLSearchParams({
          select: 'id,endpoint,p256dh,auth',
          business_id: `eq.${item.business_id}`,
          is_active: 'eq.true',
        });
        if (item.target_member_id) {
          query.set('member_id', `eq.${item.target_member_id}`);
        }

        const subs = await supabaseRest<PushSubscriptionRow[]>(
          supabaseUrl,
          serviceRoleKey,
          `/rest/v1/taskflow_push_subscriptions?${query.toString()}`,
          { method: 'GET' },
        );

        if (!subs || subs.length === 0) {
          // No subscribed devices right now — mark sent so queue does not spin endlessly
          await supabaseRest(
            supabaseUrl,
            serviceRoleKey,
            `/rest/v1/taskflow_scheduled_pushes?id=eq.${encodeURIComponent(item.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'sent',
                sent_at: new Date().toISOString(),
                last_error: 'Tidak ada perangkat Web Push aktif untuk target ini.',
                updated_at: new Date().toISOString(),
              }),
            },
          );
          continue;
        }

        const pushPayload = JSON.stringify({
          title: item.title,
          body: item.body,
          route: item.route || 'calendar',
          entityId: item.entity_id,
          tag: item.source_key,
        });

        let deliveredCount = 0;
        let lastErrMsg = '';

        for (const sub of subs) {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              pushPayload,
              { TTL: 3600 },
            );
            deliveredCount += 1;
          } catch (pushErr: unknown) {
            const statusCode =
              typeof pushErr === 'object' && pushErr !== null && 'statusCode' in pushErr
                ? Number((pushErr as { statusCode?: number }).statusCode)
                : 0;
            lastErrMsg = pushErr instanceof Error ? pushErr.message : String(pushErr);

            // Deactivate expired/unsubscribed browser endpoints (HTTP 404 or 410 Gone)
            if (statusCode === 404 || statusCode === 410) {
              deactivatedSubscriptions += 1;
              await supabaseRest(
                supabaseUrl,
                serviceRoleKey,
                `/rest/v1/taskflow_push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`,
                {
                  method: 'PATCH',
                  body: JSON.stringify({
                    is_active: false,
                    updated_at: new Date().toISOString(),
                  }),
                },
              );
            }
          }
        }

        const nextStatus =
          deliveredCount > 0 ? 'sent' : item.attempts >= 3 ? 'failed' : 'pending';
        if (deliveredCount > 0) {
          sentReminders += 1;
        } else {
          failedReminders += 1;
        }

        await supabaseRest(
          supabaseUrl,
          serviceRoleKey,
          `/rest/v1/taskflow_scheduled_pushes?id=eq.${encodeURIComponent(item.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: nextStatus,
              sent_at: deliveredCount > 0 ? new Date().toISOString() : null,
              last_error: deliveredCount > 0 ? null : lastErrMsg.slice(0, 400),
              updated_at: new Date().toISOString(),
            }),
          },
        );
      } catch (itemErr: unknown) {
        failedReminders += 1;
        const msg = itemErr instanceof Error ? itemErr.message : String(itemErr);
        await supabaseRest(
          supabaseUrl,
          serviceRoleKey,
          `/rest/v1/taskflow_scheduled_pushes?id=eq.${encodeURIComponent(item.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: item.attempts >= 3 ? 'failed' : 'pending',
              last_error: msg.slice(0, 400),
              updated_at: new Date().toISOString(),
            }),
          },
        );
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        claimed: dueItems?.length ?? 0,
        sentReminders,
        failedReminders,
        deactivatedSubscriptions,
        checkedAt: new Date().toISOString(),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ ok: false, error: msg }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
