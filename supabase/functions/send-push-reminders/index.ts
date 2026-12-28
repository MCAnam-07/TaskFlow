/**
 * TaskFlow UMKM — Supabase Edge Function: `send-push-reminders`
 *
 * Mengirim notifikasi latar belakang ke anggota tim melalui DUA jalur gratis ($0):
 *   1. Web Push Notification (VAPID RFC 8292 + AES-128-GCM RFC 8291) ke perangkat Web PWA.
 *   2. Notifikasi Email GRATIS ($0 tanpa biaya tambahan / tanpa kartu kredit), mendukung:
 *      - `EMAIL_PROVIDER=apps_script` (Direkomendasikan untuk UMKM — $0 pakai Gmail pribadi via docs/gas-email-relay.gs)
 *      - `EMAIL_PROVIDER=brevo`       (Gratis 300 email/hari tanpa kartu kredit)
 *      - `EMAIL_PROVIDER=resend`      (Gratis 3.000 email/bulan tanpa kartu kredit)
 *
 * Required Supabase Edge Function Secrets:
 *   - SUPABASE_URL (otomatis disediakan Supabase)
 *   - SUPABASE_SERVICE_ROLE_KEY (otomatis disediakan Supabase)
 *   - PUSH_CRON_SECRET (token rahasia untuk memanggil fungsi ini dari pg_cron)
 *
 * Optional Web Push Secrets (aktifkan jika ingin Web Push saat browser ditutup):
 *   - VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 *
 * Optional Free Email Secrets (pilih salah satu penyedia $0 di atas):
 *   - EMAIL_PROVIDER ("apps_script" | "brevo" | "resend")
 *   - Apps Script: APPS_SCRIPT_WEBHOOK_URL, APPS_SCRIPT_SECRET
 *   - Brevo: BREVO_API_KEY, EMAIL_FROM, EMAIL_FROM_NAME
 *   - Resend: RESEND_API_KEY, EMAIL_FROM, EMAIL_FROM_NAME
 *   - Optional: APP_PUBLIC_URL (URL Vercel aplikasi), EMAIL_ALLOW_UNVERIFIED ("true"|"false", default "false")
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
  send_email?: boolean;
  attempts: number;
}

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface MemberEmailRow {
  member_id: string;
  full_name: string;
  email: string;
  email_verified_at: string | null;
  email_notifications_enabled: boolean;
  is_active: boolean;
}

interface WorkspaceRow {
  business_id: string;
  business_name: string;
}

interface FreeEmailConfig {
  provider: 'apps_script' | 'brevo' | 'resend';
  fromEmail: string;
  fromName: string;
  appsScriptUrl: string;
  appsScriptSecret: string;
  brevoApiKey: string;
  resendApiKey: string;
  appPublicUrl: string;
  allowUnverified: boolean;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveFreeEmailConfig(): FreeEmailConfig | null {
  const providerRaw = (Deno.env.get('EMAIL_PROVIDER') ?? '').trim().toLowerCase();
  const appsScriptUrl = (Deno.env.get('APPS_SCRIPT_WEBHOOK_URL') ?? '').trim();
  const appsScriptSecret = (Deno.env.get('APPS_SCRIPT_SECRET') ?? '').trim();
  const brevoApiKey = (Deno.env.get('BREVO_API_KEY') ?? '').trim();
  const resendApiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const fromEmail = (Deno.env.get('EMAIL_FROM') ?? '').trim();
  const fromName = (Deno.env.get('EMAIL_FROM_NAME') ?? 'TaskFlow UMKM').trim() || 'TaskFlow UMKM';
  const appPublicUrl = (Deno.env.get('APP_PUBLIC_URL') ?? '').trim().replace(/\/+$/, '');
  const allowUnverified =
    (Deno.env.get('EMAIL_ALLOW_UNVERIFIED') ?? 'false').trim().toLowerCase() === 'true';

  let provider: 'apps_script' | 'brevo' | 'resend' | null = null;
  if (providerRaw === 'apps_script' || (!providerRaw && appsScriptUrl && appsScriptSecret)) {
    if (appsScriptUrl && appsScriptSecret) provider = 'apps_script';
  } else if (providerRaw === 'brevo' || (!providerRaw && brevoApiKey && fromEmail)) {
    if (brevoApiKey && fromEmail) provider = 'brevo';
  } else if (providerRaw === 'resend' || (!providerRaw && resendApiKey && fromEmail)) {
    if (resendApiKey && fromEmail) provider = 'resend';
  }

  if (!provider) return null;
  return {
    provider,
    fromEmail,
    fromName,
    appsScriptUrl,
    appsScriptSecret,
    brevoApiKey,
    resendApiKey,
    appPublicUrl,
    allowUnverified,
  };
}

function buildEmailBodies(params: {
  businessName: string;
  recipientName: string;
  title: string;
  body: string;
  route: string;
  appPublicUrl: string;
}): { subject: string; text: string; html: string } {
  const subject = `[TaskFlow — ${params.businessName}] ${params.title}`;
  const openUrl = params.appPublicUrl
    ? `${params.appPublicUrl}/?route=${encodeURIComponent(params.route || 'productivity')}`
    : '';
  const text = [
    `Halo ${params.recipientName},`,
    '',
    params.title,
    params.body,
    '',
    openUrl ? `Buka TaskFlow UMKM: ${openUrl}` : 'Buka aplikasi TaskFlow UMKM untuk melihat detail lengkap.',
    '',
    `— ${params.businessName} (Notifikasi Otomatis TaskFlow UMKM)`,
  ].join('\n');

  const safeBiz = escapeHtml(params.businessName);
  const safeName = escapeHtml(params.recipientName);
  const safeTitle = escapeHtml(params.title);
  const safeBody = escapeHtml(params.body).replace(/\n/g, '<br/>');
  const ctaHtml = openUrl
    ? `<p style="margin:20px 0 0;"><a href="${escapeHtml(openUrl)}" style="display:inline-block;background:#20A88A;color:#081822;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;font-size:13px;">Buka TaskFlow UMKM</a></p>`
    : '';

  const html = `<!doctype html>
<html lang="id">
<body style="margin:0;padding:20px;background:#F4F6F8;font-family:Inter,Arial,sans-serif;color:#16324F;">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:#102D46;color:#FFFFFF;padding:18px 22px;">
      <div style="font-size:12px;color:#DFF5EF;font-weight:600;letter-spacing:0.4px;">TASKFLOW UMKM • ${safeBiz}</div>
      <div style="font-size:17px;font-weight:700;margin-top:4px;">${safeTitle}</div>
    </div>
    <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 10px;">Halo <strong>${safeName}</strong>,</p>
      <p style="margin:0;color:#334155;">${safeBody}</p>
      ${ctaHtml}
    </div>
    <div style="padding:12px 22px;background:#F8FAFC;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Notifikasi otomatis dari <strong>${safeBiz}</strong> melalui TaskFlow UMKM. Anda dapat mematikan notifikasi email kapan saja di menu Pengaturan → Notifikasi &amp; Pengingat.
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

async function dispatchFreeEmail(
  cfg: FreeEmailConfig,
  params: { to: string; subject: string; text: string; html: string },
): Promise<void> {
  if (cfg.provider === 'apps_script') {
    const res = await fetch(cfg.appsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        secret: cfg.appsScriptSecret,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
        fromName: cfg.fromName,
      }),
    });
    const bodyText = await res.text();
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
    }
    try {
      const parsed = JSON.parse(bodyText) as { ok?: boolean; error?: string };
      if (parsed.ok === false) {
        throw new Error(`Apps Script error: ${parsed.error || 'unknown'}`);
      }
    } catch (parseErr) {
      if (parseErr instanceof Error && parseErr.message.startsWith('Apps Script error:')) {
        throw parseErr;
      }
    }
    return;
  }

  if (cfg.provider === 'brevo') {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': cfg.brevoApiKey,
      },
      body: JSON.stringify({
        sender: { name: cfg.fromName, email: cfg.fromEmail },
        to: [{ email: params.to }],
        subject: params.subject,
        textContent: params.text,
        htmlContent: params.html,
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Brevo HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
    }
    return;
  }

  if (cfg.provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.resendApiKey}`,
      },
      body: JSON.stringify({
        from: `${cfg.fromName} <${cfg.fromEmail}>`,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Resend HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
    }
  }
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
  const vapidPublicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
  const vapidPrivateKey = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@taskflow-umkm.local';
  const cronSecret = Deno.env.get('PUSH_CRON_SECRET') ?? '';
  const emailConfig = resolveFreeEmailConfig();
  const webPushEnabled = Boolean(vapidPublicKey && vapidPrivateKey);

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({
        error: 'Missing required secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (!webPushEnabled && !emailConfig) {
    return new Response(
      JSON.stringify({
        error:
          'Konfigurasikan minimal salah satu jalur notifikasi: Web Push (VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY) atau Email Gratis (EMAIL_PROVIDER=apps_script/brevo/resend).',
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

  if (webPushEnabled) {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  }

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

    const workspaceNameCache = new Map<string, string>();
    let sentReminders = 0;
    let totalEmailsSent = 0;
    let failedReminders = 0;
    let deactivatedSubscriptions = 0;

    for (const item of dueItems ?? []) {
      try {
        let pushDelivered = 0;
        let emailDelivered = 0;
        let lastPushErr = '';
        let lastEmailErr = '';

        // 2A. Web Push channel (if VAPID configured)
        let pushAttempted = false;
        if (webPushEnabled) {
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

          if (subs && subs.length > 0) {
            pushAttempted = true;
            const pushPayload = JSON.stringify({
              title: item.title,
              body: item.body,
              route: item.route || 'calendar',
              entityId: item.entity_id,
              tag: item.source_key,
            });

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
                pushDelivered += 1;
              } catch (pushErr: unknown) {
                const statusCode =
                  typeof pushErr === 'object' && pushErr !== null && 'statusCode' in pushErr
                    ? Number((pushErr as { statusCode?: number }).statusCode)
                    : 0;
                lastPushErr = pushErr instanceof Error ? pushErr.message : String(pushErr);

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
          }
        }

        // 2B. Free Email channel ($0 Apps Script / Brevo / Resend) for active members with verified email
        let emailAttempted = false;
        if (emailConfig && item.send_email !== false) {
          let bizName = workspaceNameCache.get(item.business_id);
          if (!bizName) {
            const wsRows = await supabaseRest<WorkspaceRow[]>(
              supabaseUrl,
              serviceRoleKey,
              `/rest/v1/taskflow_workspaces?select=business_id,business_name&business_id=eq.${encodeURIComponent(item.business_id)}&limit=1`,
              { method: 'GET' },
            );
            bizName = wsRows?.[0]?.business_name || 'Workspace UMKM';
            workspaceNameCache.set(item.business_id, bizName);
          }

          const memQuery = new URLSearchParams({
            select: 'member_id,full_name,email,email_verified_at,email_notifications_enabled,is_active',
            business_id: `eq.${item.business_id}`,
            is_active: 'eq.true',
            email_notifications_enabled: 'eq.true',
          });
          if (item.target_member_id) {
            memQuery.set('member_id', `eq.${item.target_member_id}`);
          }

          const members = await supabaseRest<MemberEmailRow[]>(
            supabaseUrl,
            serviceRoleKey,
            `/rest/v1/taskflow_sync_members?${memQuery.toString()}`,
            { method: 'GET' },
          );

          const eligibleRecipients = (members ?? []).filter((m) => {
            const addr = (m.email ?? '').trim().toLowerCase();
            if (!addr || !addr.includes('@')) return false;
            if (!emailConfig.allowUnverified && !m.email_verified_at) return false;
            return true;
          });

          const dedupedEmails = new Set<string>();
          for (const rec of eligibleRecipients) {
            const addr = rec.email.trim().toLowerCase();
            if (dedupedEmails.has(addr)) continue;
            dedupedEmails.add(addr);
            emailAttempted = true;
            try {
              const mail = buildEmailBodies({
                businessName: bizName,
                recipientName: rec.full_name || 'Tim TaskFlow',
                title: item.title,
                body: item.body,
                route: item.route || 'productivity',
                appPublicUrl: emailConfig.appPublicUrl,
              });
              await dispatchFreeEmail(emailConfig, {
                to: addr,
                subject: mail.subject,
                text: mail.text,
                html: mail.html,
              });
              emailDelivered += 1;
              totalEmailsSent += 1;
            } catch (mailErr: unknown) {
              lastEmailErr = mailErr instanceof Error ? mailErr.message : String(mailErr);
            }
          }
        }

        const totalDelivered = pushDelivered + emailDelivered;
        const nothingEligible = !pushAttempted && !emailAttempted;

        if (totalDelivered > 0 || nothingEligible) {
          if (totalDelivered > 0) sentReminders += 1;
          await supabaseRest(
            supabaseUrl,
            serviceRoleKey,
            `/rest/v1/taskflow_scheduled_pushes?id=eq.${encodeURIComponent(item.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: 'sent',
                sent_at: new Date().toISOString(),
                email_sent_count: emailDelivered,
                email_last_error: lastEmailErr ? lastEmailErr.slice(0, 400) : null,
                last_error: nothingEligible
                  ? 'Tidak ada perangkat Web Push atau email terverifikasi aktif untuk target ini.'
                  : lastPushErr && pushDelivered === 0
                    ? lastPushErr.slice(0, 400)
                    : null,
                updated_at: new Date().toISOString(),
              }),
            },
          );
        } else {
          failedReminders += 1;
          const nextStatus = item.attempts >= 3 ? 'failed' : 'pending';
          await supabaseRest(
            supabaseUrl,
            serviceRoleKey,
            `/rest/v1/taskflow_scheduled_pushes?id=eq.${encodeURIComponent(item.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify({
                status: nextStatus,
                sent_at: null,
                email_sent_count: emailDelivered,
                email_last_error: lastEmailErr ? lastEmailErr.slice(0, 400) : null,
                last_error: (lastPushErr || lastEmailErr || 'Pengiriman gagal').slice(0, 400),
                updated_at: new Date().toISOString(),
              }),
            },
          );
        }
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
        totalEmailsSent,
        emailProvider: emailConfig?.provider ?? 'disabled',
        webPushEnabled,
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
