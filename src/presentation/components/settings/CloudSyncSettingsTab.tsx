import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Laptop,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import * as React from 'react';
import type {
  CloudConnectedDevice,
  CloudSyncConfig,
  CloudTeamInviteRecord,
  WorkspaceSyncBinding,
} from '@/application/services/cloud-sync.service';
import { hasPermission, ROLE_LABELS } from '@/domain/permissions/rbac';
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
} from '@/presentation/components/ui/primitives';
import { formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

export const CloudSyncSettingsTab: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const refreshCloudSyncStatus = useAppStore((s) => s.refreshCloudSyncStatus);
  const triggerCloudSync = useAppStore((s) => s.triggerCloudSync);
  const cloudSyncStatus = useAppStore((s) => s.cloudSyncStatus);
  const setRoute = useAppStore((s) => s.setRoute);
  const notify = useAppStore((s) => s.notify);

  const [config, setConfig] = React.useState<CloudSyncConfig | null>(null);
  const [urlInput, setUrlInput] = React.useState('');
  const [keyInput, setKeyInput] = React.useState('');
  const [binding, setBinding] = React.useState<WorkspaceSyncBinding | null>(null);
  const [devices, setDevices] = React.useState<CloudConnectedDevice[]>([]);
  const [invites, setInvites] = React.useState<CloudTeamInviteRecord[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  const isOwner = session?.role === 'owner';
  const canManageTeam = session ? hasPermission(session.role, 'team:manage') : false;
  const canWriteSettings = session ? hasPermission(session.role, 'settings:write') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadState = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const [cfg, bind] = await Promise.all([
      container.cloudSync.getConfig(),
      container.cloudSync.getWorkspaceBinding(ctx.businessId),
    ]);
    setConfig(cfg);
    setUrlInput(cfg.supabaseUrl);
    setKeyInput(cfg.supabaseKey);
    setBinding(bind);

    if (bind && !bind.isRevoked && canManageTeam && cfg.supabaseUrl && cfg.supabaseKey) {
      try {
        const overview = await container.cloudSync.getOwnerOverview(ctx);
        setDevices(overview.devices);
        setInvites(overview.invites);
      } catch {
        // Offline or unreachable — keep last known state cleanly
      }
    } else {
      setDevices([]);
      setInvites([]);
    }
  }, [container, getAuthContext, canManageTeam]);

  React.useEffect(() => {
    void loadState();
  }, [loadState, cloudSyncStatus.lastSyncedAt]);

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const saved = await container.cloudSync.saveConfig(ctx, {
        supabaseUrl: urlInput,
        supabaseKey: keyInput,
        autoSyncEnabled: true,
      });
      setConfig(saved);
      const ping = await container.cloudSync.testConnection({
        supabaseUrl: saved.supabaseUrl,
        supabaseKey: saved.supabaseKey,
      });
      await refreshCloudSyncStatus();
      const msg = `Terhubung ke ${ping.service} (Skema v${ping.schemaVersion}). Koneksi Supabase siap dipakai!`;
      setFeedback({ type: 'success', message: msg });
      notify({ type: 'success', title: 'Koneksi Supabase Berhasil', description: msg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungkan ke Supabase.';
      setFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Koneksi Supabase Gagal', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableWorkspace = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { binding: newBind, syncResult } = await container.cloudSync.enableWorkspaceSync(ctx);
      setBinding(newBind);
      await refreshCloudSyncStatus();
      await loadState();
      const msg = `Ruang kerja "${activeBusiness?.name ?? ''}" aktif di Supabase! ${syncResult.pushedCount} data usaha berhasil diunggah. Sekarang Anda bisa mengundang perangkat tim di menu Tim.`;
      setFeedback({ type: 'success', message: msg });
      notify({ type: 'success', title: 'Ruang Kerja Online Aktif!', description: msg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengaktifkan ruang kerja online.';
      setFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Aktivasi Online Gagal', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string, label: string) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    try {
      await container.cloudSync.revokeDevice(ctx, deviceId);
      await loadState();
      notify({
        type: 'info',
        title: `Akses perangkat "${label}" dicabut`,
        description: 'Perangkat tersebut otomatis terputus dan terkunci pada sinkronisasi berikutnya.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal mencabut perangkat',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (inviteCode: string) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setBusy(true);
    try {
      await container.cloudSync.revokeInvite(ctx, inviteCode);
      await loadState();
      notify({ type: 'info', title: `Kode undangan ${inviteCode} dibatalkan` });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal membatalkan undangan',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="sync-feedback-banner"
          className={`rounded-xl border p-3 text-xs flex items-start gap-2 ${
            feedback.type === 'success'
              ? 'border-[#20A88A] bg-[#DFF5EF]/60 dark:bg-[#123d35]/60 text-[#0f5c4b] dark:text-[#6ee7cb]'
              : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Card 1: Supabase Connection Config */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Cloud className="h-4 w-4 text-[#20A88A]" /> Koneksi Supabase (Gratis &amp; Opsional)
              </CardTitle>
              <Badge
                variant={
                  config?.source === 'vercel_env' || config?.source === 'custom_settings'
                    ? 'teal'
                    : 'neutral'
                }
              >
                {config?.source === 'vercel_env'
                  ? 'Vercel Env'
                  : config?.source === 'custom_settings'
                    ? 'Supabase Kustom'
                    : 'Offline Saja'}
              </Badge>
            </div>
            <CardDescription>
              Hubungkan ke proyek <strong>Supabase Free Tier ($0 tanpa kartu kredit)</strong> untuk sinkronisasi multi-perangkat. Data tetap tersimpan lokal (offline-first).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground space-y-1">
              <p className="font-semibold text-foreground">Langkah Cepat (1x Setup):</p>
              <p>1. Jalankan file <code>supabase/schema.sql</code> di menu <strong>SQL Editor</strong> Supabase Anda.</p>
              <p>2. Tempel <strong>Project URL</strong> &amp; <strong>Publishable Key</strong> (<code>sb_publishable_...</code>) di Vercel Env Vars atau pada form di bawah.</p>
              <p className="text-amber-700 dark:text-amber-300 font-medium">
                Jangan pernah memasukkan Secret Key (<code>sb_secret_...</code>) atau <code>service_role</code> key!
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveAndTest(e)} className="space-y-3">
              <div>
                <Label htmlFor="sync-supa-url">Supabase Project URL</Label>
                <Input
                  id="sync-supa-url"
                  data-testid="input-supabase-url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://xxxxxxxxxxxx.supabase.co"
                  disabled={!canWriteSettings}
                  required
                />
              </div>
              <div>
                <Label htmlFor="sync-supa-key">Publishable Key / Anon Key</Label>
                <Input
                  id="sync-supa-key"
                  data-testid="input-supabase-key"
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="sb_publishable_... atau eyJhbGci..."
                  disabled={!canWriteSettings}
                  required
                />
              </div>
              {canWriteSettings && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    variant="accent"
                    size="sm"
                    data-testid="btn-save-supabase"
                    disabled={busy}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {busy ? 'Menguji...' : 'Simpan & Uji Koneksi'}
                  </Button>
                  {config?.source === 'custom_settings' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        const next = await container.cloudSync.clearCustomConfig(ctx);
                        setConfig(next);
                        setUrlInput(next.supabaseUrl);
                        setKeyInput(next.supabaseKey);
                        await refreshCloudSyncStatus();
                        notify({ type: 'info', title: 'Konfigurasi kustom dibersihkan' });
                      }}
                    >
                      Reset ke Default Vercel
                    </Button>
                  )}
                </div>
              )}
            </form>
          </CardContent>
        </Card>

        {/* Card 2: Workspace Online Sync Status & Owner Control */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#20A88A]" /> Ruang Kerja Online &amp; Kendali Owner
            </CardTitle>
            <CardDescription>
              Owner memegang kendali penuh: seluruh hak akses role dan pencabutan perangkat ditegakkan langsung di database Supabase.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="rounded-xl bg-[#102D46] text-white p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">{activeBusiness?.name ?? 'Usaha Aktif'}</span>
                <Badge variant={binding && !binding.isRevoked ? 'teal' : 'amber'}>
                  {binding && !binding.isRevoked ? 'CLOUD SYNC AKTIF' : 'LOKAL (OFFLINE)'}
                </Badge>
              </div>
              <p className="text-[11px] text-[#DFF5EF]">
                Peran Anda: <strong>{session ? ROLE_LABELS[session.role] : '-'}</strong>
              </p>
              {binding && (
                <>
                  <p className="text-[11px] text-slate-300">
                    ID Perangkat: <span className="font-mono">{binding.deviceId}</span>
                  </p>
                  <p className="text-[11px] text-slate-300">
                    Terakhir Sinkron:{' '}
                    <strong>
                      {binding.lastSyncedAt ? formatDateTime(binding.lastSyncedAt, tz) : 'Belum pernah'}
                    </strong>
                  </p>
                </>
              )}
            </div>

            {!binding || binding.isRevoked ? (
              isOwner ? (
                <div className="space-y-2">
                  <p className="text-muted-foreground">
                    Klik tombol di bawah untuk mengaktifkan ruang kerja online usaha ini di Supabase, lalu undang perangkat staf dari menu <strong>Tim</strong>.
                  </p>
                  <Button
                    type="button"
                    variant="accent"
                    className="w-full"
                    data-testid="btn-enable-workspace-sync"
                    disabled={busy || !config?.supabaseUrl || !config?.supabaseKey}
                    onClick={() => void handleEnableWorkspace()}
                  >
                    <Cloud className="h-4 w-4" />
                    {busy ? 'Mengaktifkan & Mengunggah Data...' : 'Aktifkan Ruang Kerja Online Usaha Ini'}
                  </Button>
                </div>
              ) : (
                <p className="text-muted-foreground">
                  Hanya <strong>Owner</strong> yang dapat mengaktifkan ruang kerja online untuk usaha ini.
                </p>
              )
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    data-testid="btn-sync-now"
                    disabled={busy || cloudSyncStatus.syncing}
                    onClick={async () => {
                      await triggerCloudSync(false);
                      await loadState();
                    }}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${cloudSyncStatus.syncing ? 'animate-spin' : ''}`}
                    />
                    {cloudSyncStatus.syncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
                  </Button>
                  {canManageTeam && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => setRoute('team')}>
                      <Users className="h-3.5 w-3.5" /> Undang Anggota di Menu Tim
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      if (!container || !activeBusiness) return;
                      await container.cloudSync.disconnectWorkspace(activeBusiness.id);
                      setBinding(null);
                      setDevices([]);
                      setInvites([]);
                      await refreshCloudSyncStatus();
                      notify({
                        type: 'info',
                        title: 'Sinkronisasi lokal diputus',
                        description: 'Seluruh data usaha Anda tetap tersimpan aman secara lokal.',
                      });
                    }}
                  >
                    <CloudOff className="h-3.5 w-3.5" /> Putuskan Koneksi Lokal
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Card 3: Owner Connected Team Devices & Pending Invites Control */}
      {binding && !binding.isRevoked && canManageTeam && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#20A88A]" /> Perangkat Tim Terhubung ({devices.length})
              </CardTitle>
              <CardDescription>
                Pantau semua HP &amp; laptop yang terhubung ke usaha ini. Owner dapat mencabut akses perangkat kapan saja secara jarak jauh.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {devices.length === 0 ? (
                <p className="text-muted-foreground text-center py-4">Belum ada perangkat tim lain yang terhubung.</p>
              ) : (
                devices.map((d) => {
                  const isSelf = d.device_id === binding.deviceId;
                  return (
                    <div
                      key={d.device_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {d.platform === 'android' ? (
                          <Smartphone className="h-4 w-4 text-[#20A88A] shrink-0 mt-0.5" />
                        ) : (
                          <Laptop className="h-4 w-4 text-[#16324F] dark:text-[#20A88A] shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-foreground truncate">
                            {d.member_name}{' '}
                            {isSelf && <span className="text-[10px] text-[#20A88A]">(Perangkat Ini)</span>}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {ROLE_LABELS[d.role_code]} • {d.device_name} ({d.device_id})
                          </p>
                          {d.last_sync_at && (
                            <p className="text-[10px] text-muted-foreground">
                              Sinkron terakhir: {formatDateTime(d.last_sync_at, tz)}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={d.is_revoked ? 'destructive' : 'teal'}>
                          {d.is_revoked ? 'Dicabut' : 'Aktif'}
                        </Badge>
                        {isOwner && !isSelf && !d.is_revoked && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => void handleRevokeDevice(d.device_id, d.member_name)}
                          >
                            <ShieldAlert className="h-3.5 w-3.5" /> Cabut Akses
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Riwayat Kode Undangan Tim ({invites.length})</CardTitle>
              <CardDescription>
                Kode undangan berbatas waktu yang diterbitkan dari menu Tim.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {invites.length === 0 ? (
                <p className="text-muted-foreground text-center py-4">
                  Belum ada kode undangan. Buat dari menu <strong>Tim → Undang ke Perangkat Lain</strong>.
                </p>
              ) : (
                invites.slice(0, 10).map((inv) => {
                  const expired = new Date(inv.expires_at).getTime() < Date.now();
                  const exhausted = inv.used_count >= inv.max_uses;
                  const locked = Boolean(inv.locked_at);
                  const active = !inv.is_revoked && !expired && !exhausted && !locked;
                  const failedCount = inv.failed_attempts ?? 0;
                  const maxFailed = inv.max_failed_attempts ?? 5;
                  return (
                    <div
                      key={inv.invite_code}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5"
                    >
                      <div>
                        <p className="font-bold text-foreground">
                          {inv.target_name}{' '}
                          <span className="font-mono text-[11px] text-muted-foreground">
                            ({inv.invite_code})
                          </span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Peran: {ROLE_LABELS[inv.target_role]} • Dipakai: {inv.used_count}/{inv.max_uses} •
                          Exp: {formatDateTime(inv.expires_at, tz)}
                          {inv.requires_pin ? ' • PIN 6 Angka' : ''}
                          {failedCount > 0 ? ` • Salah PIN: ${failedCount}/${maxFailed}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={locked ? 'destructive' : active ? 'teal' : 'neutral'}>
                          {locked
                            ? 'Terkunci (Salah PIN)'
                            : inv.is_revoked
                              ? 'Dibatalkan'
                              : exhausted
                                ? 'Terpakai'
                                : expired
                                  ? 'Kedaluwarsa'
                                  : 'Aktif'}
                        </Badge>
                        {active && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleRevokeInvite(inv.invite_code)}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Batalkan
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};
