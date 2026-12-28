import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Clock,
  Cloud,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import * as React from 'react';
import type { NotificationSystemStatus } from '@/application/services/notification.service';
import { hasPermission } from '@/domain/permissions/rbac';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  Switch,
} from '@/presentation/components/ui/primitives';
import { useAppStore } from '@/presentation/store/app-store';

interface NotificationSettingsTabProps {
  onOpenSyncTab: () => void;
  onOpenSecurityTab: () => void;
}

const LEAD_TIME_OPTIONS = [
  { value: 0.5, label: '30 menit sebelum tenggat' },
  { value: 1, label: '1 jam sebelum tenggat' },
  { value: 2, label: '2 jam sebelum tenggat' },
  { value: 6, label: '6 jam sebelum tenggat' },
  { value: 12, label: '12 jam sebelum tenggat' },
  { value: 24, label: '24 jam (1 hari) sebelum tenggat' },
  { value: 48, label: '48 jam (2 hari) sebelum tenggat' },
] as const;

export const NotificationSettingsTab: React.FC<NotificationSettingsTabProps> = ({
  onOpenSyncTab,
  onOpenSecurityTab,
}) => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const notify = useAppStore((s) => s.notify);

  const [status, setStatus] = React.useState<NotificationSystemStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [leadHours, setLeadHours] = React.useState<number>(24);
  const [vapidInput, setVapidInput] = React.useState('');
  const [feedback, setFeedback] = React.useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const canWriteSettings = session ? hasPermission(session.role, 'settings:write') : false;

  const loadStatus = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    try {
      const s = await container.notifications.getStatus(ctx);
      setStatus(s);
      setLeadHours(s.defaultTaskReminderHours);
      setVapidInput((prev) => (prev ? prev : s.vapidPublicKey));
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal memuat status notifikasi',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, notify]);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleRequestPermission = async () => {
    if (!container) return;
    setBusy(true);
    setFeedback(null);
    try {
      const granted = await container.notifications.requestPermission();
      await loadStatus();
      if (granted) {
        setFeedback({
          type: 'success',
          message: 'Izin notifikasi diberikan! Pengingat tugas dan jadwal kini dapat tampil di perangkat ini.',
        });
        notify({ type: 'success', title: 'Izin notifikasi aktif' });
      } else {
        setFeedback({
          type: 'error',
          message:
            'Izin notifikasi belum diberikan atau diblokir. Aktifkan izin notifikasi pada pengaturan browser / HP Anda.',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTestNotification = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await container.notifications.sendTestNotification(ctx);
      await loadStatus();
      if (res.delivered) {
        setFeedback({
          type: 'success',
          message:
            'Notifikasi uji coba dikirim! Periksa bilah notifikasi perangkat / sistem operasi Anda.',
        });
        notify({ type: 'success', title: 'Notifikasi uji coba terkirim' });
      } else {
        setFeedback({
          type: 'info',
          message:
            'Notifikasi uji coba tercatat, namun izin OS/browser belum diberikan (status: ' +
            res.permission +
            '). Izinkan notifikasi di browser/HP agar muncul sebagai pop-up.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim notifikasi uji coba.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleResyncAlarms = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const summary = await container.notifications.resyncAllUpcomingAlarms(ctx);
      await loadStatus();
      setFeedback({
        type: 'success',
        message: `Sinkronisasi selesai: ${summary.remindersScheduled} pengingat kalender & ${summary.tasksScheduled} tenggat tugas dijadwalkan (${summary.remotePushesQueued} masuk antrean Web Push & Email).`,
      });
      notify({
        type: 'success',
        title: 'Jadwal notifikasi disinkronkan',
        description: `${summary.remindersScheduled} pengingat • ${summary.tasksScheduled} tenggat tugas`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyinkronkan jadwal pengingat.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLeadTime = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      await container.business.updateSettings(ctx, {
        default_task_reminder_hours: leadHours,
      });
      await refreshWorkspace();
      const summary = await container.notifications.resyncAllUpcomingAlarms(ctx);
      await loadStatus();
      setFeedback({
        type: 'success',
        message: `Pengingat otomatis tenggat tugas disimpan dan ${summary.tasksScheduled} alarm tugas diperbarui.`,
      });
      notify({ type: 'success', title: 'Waktu pengingat tenggat disimpan' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan pengingat.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmailNotif = async (enabled: boolean) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const sec = await container.auth.setEmailNotificationsEnabled(
        ctx.userId,
        ctx.businessId,
        enabled,
      );
      await container.cloudSync
        .syncMyEmailPreferences(ctx, {
          email: sec.email || undefined,
          emailVerifiedAt: sec.emailVerifiedAt,
          emailNotificationsEnabled: enabled,
        })
        .catch(() => {});
      await loadStatus();
      setFeedback({
        type: 'success',
        message: enabled
          ? `Notifikasi pesan & tugas via email diaktifkan untuk ${sec.email || 'akun Anda'}.`
          : 'Notifikasi pesan & tugas via email untuk akun Anda dimatikan.',
      });
      notify({
        type: 'success',
        title: enabled ? 'Notifikasi email diaktifkan' : 'Notifikasi email dimatikan',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menyimpan preferensi notifikasi email.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleQueueTestEmail = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await container.notifications.queueTestEmailNotification(ctx);
      await loadStatus();
      setFeedback({
        type: res.queued ? 'success' : 'info',
        message: res.queued
          ? `Email uji coba untuk ${res.recipientEmail} masuk antrean gratis ($0) di Supabase! Pesan akan dikirim oleh Edge Function pada siklus cron berikutnya (~1 menit).`
          : 'Antrean tidak dapat dihubungi saat ini (periksa koneksi internet atau deployment SQL Supabase terbaru).',
      });
      if (res.queued) {
        notify({
          type: 'success',
          title: 'Email uji coba masuk antrean gratis!',
          description: res.recipientEmail,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengantrekan email uji coba.';
      setFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Belum dapat mengirim email uji coba', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableWebPush = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await container.notifications.enableWebPush(
        ctx,
        vapidInput.trim() || undefined,
      );
      await loadStatus();
      setFeedback({
        type: 'success',
        message: `Web Push latar belakang aktif! ${res.resynced.remotePushesQueued} pengingat mendatang masuk antrean Supabase untuk dikirim walau browser ditutup.`,
      });
      notify({ type: 'success', title: 'Web Push Latar Belakang Aktif!' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengaktifkan Web Push.';
      setFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Gagal mengaktifkan Web Push', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableWebPush = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      await container.notifications.disableWebPush(ctx);
      await loadStatus();
      setFeedback({
        type: 'info',
        message: 'Web Push pada browser ini dinonaktifkan. Alarm lokal saat tab terbuka tetap berjalan.',
      });
      notify({ type: 'info', title: 'Web Push dinonaktifkan' });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal menonaktifkan Web Push.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (loading || !status) {
    return (
      <Card>
        <CardContent className="p-6 text-xs text-muted-foreground">
          Memuat pengaturan notifikasi latar belakang...
        </CardContent>
      </Card>
    );
  }

  const permBadgeVariant =
    status.permission === 'granted'
      ? 'teal'
      : status.permission === 'denied'
        ? 'destructive'
        : 'amber';

  const permLabel =
    status.permission === 'granted'
      ? 'Diizinkan'
      : status.permission === 'denied'
        ? 'Diblokir OS/Browser'
        : status.permission === 'prompt'
          ? 'Belum Diminta'
          : 'Tidak Didukung';

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="status"
          data-testid="notif-feedback-banner"
          className={`rounded-xl border p-3.5 text-xs ${
            feedback.type === 'success'
              ? 'border-[#20A88A]/40 bg-[#DFF5EF]/60 dark:bg-[#123d35]/40 text-foreground'
              : feedback.type === 'error'
                ? 'border-destructive/40 bg-destructive/10 text-destructive'
                : 'border-border bg-muted/40 text-foreground'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* 1. Local OS / Browser Background Notification Status */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <BellRing className="h-4 w-4 text-[#20A88A]" /> Notifikasi Pengingat Latar Belakang
              </CardTitle>
              <CardDescription>
                {status.platform === 'android'
                  ? 'Mode Android APK: menggunakan AlarmManager OS (@capacitor/local-notifications + allowWhileIdle) sehingga tetap berbunyi 100% offline walau aplikasi ditutup.'
                  : 'Mode Web PWA: notifikasi lokal berjalan otomatis saat tab aktif/di-minimize (100% offline), dan mendukung Web Push VAPID + Email Gratis ($0) saat browser ditutup penuh.'}
              </CardDescription>
            </div>
            <Badge variant={permBadgeVariant} data-testid="badge-notif-permission">
              Izin: {permLabel}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-muted-foreground">Platform Aktif</p>
              <p className="font-bold mt-0.5 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-[#20A88A]" />
                {status.platform === 'android'
                  ? 'Android Native (Offline & Tertutup)'
                  : 'Web PWA (Browser / Vercel)'}
              </p>
            </div>
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-muted-foreground">Alarm Lokal Terjadwal</p>
              <p className="font-bold mt-0.5" data-testid="notif-pending-count">
                {status.pendingLocalAlarms} pengingat aktif
              </p>
            </div>
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-muted-foreground">
                {status.platform === 'android' ? 'Android Exact Alarm' : 'Web Push (Browser Tutup)'}
              </p>
              <p className="font-bold mt-0.5">
                {status.platform === 'android'
                  ? status.exactAlarm === 'granted'
                    ? 'Tepat Waktu (Aktif)'
                    : 'Perlu Izin Alarm Tepat'
                  : status.webPushSubscribed
                    ? 'Aktif (Terdaftar)'
                    : 'Belum Aktif'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {status.permission !== 'granted' && (
              <Button
                type="button"
                variant="accent"
                size="sm"
                data-testid="btn-request-notif-permission"
                disabled={busy}
                onClick={() => void handleRequestPermission()}
              >
                <Bell className="h-3.5 w-3.5" /> Aktifkan Izin Notifikasi
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="btn-test-notification"
              disabled={busy}
              onClick={() => void handleTestNotification()}
            >
              <Send className="h-3.5 w-3.5" /> Kirim Notifikasi Uji Coba
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="btn-resync-alarms"
              disabled={busy}
              onClick={() => void handleResyncAlarms()}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sinkronkan Ulang Jadwal
            </Button>
            {status.platform === 'android' && status.exactAlarm === 'denied' && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void container?.notifications.openExactAlarmSettings()}
              >
                Buka Pengaturan Alarm Tepat Android
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 2. Free ($0) Email Notifications for Owner & Non-Owner Team Members */}
      <Card data-testid="card-free-email-notifications">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Mail className="h-4 w-4 text-[#20A88A]" /> Notifikasi Pesan &amp; Tugas Lewat Email (Gratis Rp 0)
              </CardTitle>
              <CardDescription>
                Terima pengingat tenggat tugas, penugasan baru, dan pesan komentar langsung ke email akun Anda — 100% gratis tanpa biaya langganan tambahan (Google Apps Script Gmail / Brevo Free / Resend Free).
              </CardDescription>
            </div>
            <Badge
              variant={
                !status.userEmail
                  ? 'destructive'
                  : status.emailVerified && status.emailNotificationsEnabled
                    ? 'teal'
                    : 'amber'
              }
              data-testid="badge-email-notif-status"
            >
              {!status.userEmail
                ? 'Email Belum Diisi'
                : !status.emailVerified
                  ? 'Perlu Verifikasi Email'
                  : status.emailNotificationsEnabled
                    ? 'Email Aktif & Terverifikasi'
                    : 'Notif Email Dimatikan'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
            <div className="space-y-0.5">
              <p className="font-bold text-foreground">
                Email Akun Anda:{' '}
                <span className="font-mono" data-testid="notif-user-email">
                  {status.userEmail || '(Belum diatur)'}
                </span>
              </p>
              <p className="text-[11px] text-muted-foreground">
                {status.emailVerified
                  ? 'Terverifikasi — siap menerima notifikasi penugasan, komentar, dan pengingat tenggat.'
                  : 'Demi keamanan & mencegah spam, notifikasi email otomatis hanya dikirim setelah email diverifikasi seperti Owner.'}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-muted-foreground font-semibold">Terima Email</span>
              <Switch
                checked={status.emailNotificationsEnabled}
                ariaLabel="Aktifkan notifikasi pesan lewat email"
                onCheckedChange={(checked) => void handleToggleEmailNotif(checked)}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(!status.userEmail || !status.emailVerified) && (
              <Button
                type="button"
                variant="accent"
                size="sm"
                data-testid="btn-goto-verify-email"
                onClick={onOpenSecurityTab}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {status.userEmail ? 'Verifikasi Email Sekarang' : 'Tambahkan & Verifikasi Email'}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="btn-test-email-notif"
              disabled={busy || !status.userEmail || !status.emailVerified || !status.cloudWorkspaceBound}
              onClick={() => void handleQueueTestEmail()}
            >
              <Mail className="h-3.5 w-3.5" /> Antrekan Email Uji Coba (Gratis)
            </Button>
            {!status.cloudWorkspaceBound && (
              <Button type="button" variant="outline" size="sm" onClick={onOpenSyncTab}>
                Hubungkan Supabase Gratis ($0)
              </Button>
            )}
          </div>

          <details className="rounded-lg border border-border bg-muted/20 p-3 text-[11px]">
            <summary className="cursor-pointer font-semibold text-foreground select-none">
              Cara Aktifkan Pengiriman Email 100% Gratis ($0 — Tanpa Kartu Kredit)
            </summary>
            <div className="mt-2 space-y-1.5 text-muted-foreground leading-relaxed">
              <p>
                <strong>Opsi 1 (Termudah &amp; $0 Pakai Gmail Pribadi — Tanpa Beli Domain):</strong> Tempel skrip{' '}
                <code>docs/gas-email-relay.gs</code> ke <strong>Google Apps Script</strong> (<code>script.google.com</code>), Deploy sebagai Web App, lalu pasang secret{' '}
                <code>EMAIL_PROVIDER=apps_script</code>, <code>APPS_SCRIPT_WEBHOOK_URL</code>, dan{' '}
                <code>APPS_SCRIPT_SECRET</code> di Supabase Edge Function (~100 email/hari gratis).
              </p>
              <p>
                <strong>Opsi 2 (Brevo Free — $0, 300 email/hari tanpa kartu kredit):</strong> Pasang{' '}
                <code>EMAIL_PROVIDER=brevo</code>, <code>BREVO_API_KEY</code>, dan <code>EMAIL_FROM</code>.
              </p>
              <p>
                <strong>Opsi 3 (Resend Free — $0, 3.000 email/bulan tanpa kartu kredit):</strong> Pasang{' '}
                <code>EMAIL_PROVIDER=resend</code>, <code>RESEND_API_KEY</code>, dan <code>EMAIL_FROM</code>.
              </p>
            </div>
          </details>
        </CardContent>
      </Card>

      {/* 3. Automatic Task Deadline Reminder Timing */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#20A88A]" /> Pengingat Otomatis Tenggat Tugas
          </CardTitle>
          <CardDescription>
            Setiap tugas baru yang memiliki tenggat waktu otomatis dijadwalkan ke alarm notifikasi latar belakang &amp; email, dan otomatis dibatalkan saat tugas selesai atau dihapus.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3 text-xs">
          <div className="min-w-[240px] flex-1 max-w-sm">
            <Label htmlFor="select-task-reminder-hours">Waktu Pengingat Sebelum Tenggat</Label>
            <Select
              id="select-task-reminder-hours"
              data-testid="select-task-reminder-hours"
              value={String(leadHours)}
              onChange={(e) => setLeadHours(Number(e.target.value))}
              disabled={!canWriteSettings}
            >
              {LEAD_TIME_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
          {canWriteSettings && (
            <Button
              type="button"
              variant="accent"
              size="sm"
              data-testid="btn-save-reminder-hours"
              disabled={busy}
              onClick={() => void handleSaveLeadTime()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Simpan &amp; Perbarui Alarm Tugas
            </Button>
          )}
        </CardContent>
      </Card>

      {/* 4. Closed-Browser Web Push (VAPID + Supabase Edge Function) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Cloud className="h-4 w-4 text-[#20A88A]" /> Web Push Latar Belakang Saat Browser Ditutup (PWA / Vercel + Supabase)
              </CardTitle>
              <CardDescription>
                Memungkinkan HP &amp; Laptop yang memakai versi Web PWA (Vercel) tetap menerima notifikasi pengingat meski tab/browser ditutup penuh — gratis ($0) memakai standar terbuka VAPID + Supabase Edge Function.
              </CardDescription>
            </div>
            <Badge
              variant={status.webPushSubscribed ? 'teal' : 'neutral'}
              data-testid="badge-web-push-status"
            >
              {status.webPushSubscribed ? 'Web Push Aktif' : 'Belum Aktif'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3.5 text-xs">
          {status.platform === 'android' ? (
            <div className="rounded-lg border border-[#20A88A]/40 bg-[#DFF5EF]/50 dark:bg-[#123d35]/30 p-3">
              Anda sedang memakai <strong>Android Native APK</strong>. Alarm latar belakang OS Android sudah aktif 100% offline walau aplikasi ditutup tanpa membutuhkan Web Push server.
            </div>
          ) : (
            <>
              {!status.cloudWorkspaceBound && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-amber-900 dark:text-amber-200">
                    Untuk mengirim Web Push saat browser ditutup, hubungkan usaha ini ke <strong>Sinkronisasi Online (Supabase)</strong> terlebih dahulu.
                  </p>
                  <Button type="button" size="sm" variant="outline" onClick={onOpenSyncTab}>
                    Buka Pengaturan Supabase
                  </Button>
                </div>
              )}

              {status.cloudWorkspaceBound && (
                <div className="rounded-lg bg-muted/40 border border-border p-3 flex flex-wrap gap-4">
                  <span>
                    Perangkat Web Push Terdaftar di Usaha Ini:{' '}
                    <strong>{status.remoteActiveSubscriptions}</strong>
                  </span>
                  <span>
                    Antrean Pengingat Push &amp; Email Mendatang:{' '}
                    <strong>{status.remotePendingPushes}</strong>
                  </span>
                </div>
              )}

              <form onSubmit={(e) => void handleEnableWebPush(e)} className="space-y-3">
                <div>
                  <Label htmlFor="input-vapid-public-key">
                    VAPID Public Key ({status.vapidSource === 'vercel_env' ? 'Terisi Otomatis dari Vercel Env' : 'Opsional jika belum diset di Vercel'})
                  </Label>
                  <Input
                    id="input-vapid-public-key"
                    data-testid="input-vapid-public-key"
                    value={vapidInput}
                    onChange={(e) => setVapidInput(e.target.value)}
                    placeholder="Bxxxxxxxxxxxxxxxx... (hasil perintah npm run push:vapid)"
                    className="font-mono text-[11px]"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Hanya masukkan <strong>Public Key</strong>. Private Key hanya boleh disimpan di <em>Supabase Edge Function Secrets</em>.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    variant="accent"
                    size="sm"
                    data-testid="btn-enable-web-push"
                    disabled={busy || !status.cloudWorkspaceBound}
                  >
                    <BellRing className="h-3.5 w-3.5" />
                    {status.webPushSubscribed
                      ? 'Perbarui Langganan Web Push'
                      : 'Aktifkan Web Push Latar Belakang'}
                  </Button>
                  {status.webPushSubscribed && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleDisableWebPush()}
                    >
                      <BellOff className="h-3.5 w-3.5" /> Nonaktifkan Web Push
                    </Button>
                  )}
                </div>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

