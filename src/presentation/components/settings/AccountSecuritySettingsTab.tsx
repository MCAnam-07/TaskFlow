import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import * as React from 'react';
import type {
  AccountSecurityStatus,
  TotpEnrollmentDraft,
} from '@/application/services/auth.service';
import { RECOMMENDED_AUTHENTICATOR_PROVIDERS } from '@/infrastructure/crypto/totp.service';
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
import { formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

interface AccountSecuritySettingsTabProps {
  onOpenSyncTab: () => void;
}

export const AccountSecuritySettingsTab: React.FC<AccountSecuritySettingsTabProps> = ({
  onOpenSyncTab,
}) => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const cloudSyncStatus = useAppStore((s) => s.cloudSyncStatus);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const notify = useAppStore((s) => s.notify);

  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const [status, setStatus] = React.useState<AccountSecurityStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  // Email management & verification
  const [emailInput, setEmailInput] = React.useState('');
  const [emailConfirmPassword, setEmailConfirmPassword] = React.useState('');
  const [otpSent, setOtpSent] = React.useState(false);
  const [otpInput, setOtpInput] = React.useState('');
  const [emailFeedback, setEmailFeedback] = React.useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // 2FA TOTP Enrollment (2FAS Auth / Aegis / Google Authenticator)
  const [selectedProvider, setSelectedProvider] = React.useState<string>('2FAS Auth');
  const [totpDraft, setTotpDraft] = React.useState<TotpEnrollmentDraft | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = React.useState('');
  const [freshRecoveryCodes, setFreshRecoveryCodes] = React.useState<string[] | null>(null);

  // 2FA Manage (Regenerate recovery codes / Disable)
  const [managePassword, setManagePassword] = React.useState('');
  const [manageTotpCode, setManageTotpCode] = React.useState('');
  const [showDisablePanel, setShowDisablePanel] = React.useState(false);
  const [showRotatePanel, setShowRotatePanel] = React.useState(false);

  // Local PIN & Change Password
  const [pinValue, setPinValue] = React.useState('');
  const [curPass, setCurPass] = React.useState('');
  const [newPass, setNewPass] = React.useState('');

  const loadSecurityStatus = React.useCallback(async () => {
    if (!container || !session) return;
    setLoading(true);
    try {
      const s = await container.auth.getAccountSecurityStatus(session.userId, session.businessId);
      setStatus(s);
      setEmailInput((prev) => (prev ? prev : s.email));
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal memuat status keamanan',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [container, session, notify]);

  React.useEffect(() => {
    void loadSecurityStatus();
  }, [loadSecurityStatus]);

  // Auto-detect Supabase Magic Link verification callback (#access_token=...) when logged in
  React.useEffect(() => {
    if (!container || !session || typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (!hash || !hash.includes('access_token=')) return;
    const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
    const accessToken = hashParams.get('access_token');
    if (!accessToken) return;

    // Clean hash immediately so token is not left in address bar
    try {
      window.history.replaceState({}, '', window.location.pathname + window.location.search);
    } catch {
      // Ignore history restrictions
    }

    void (async () => {
      try {
        const res = await container.cloudSync.verifyEmailMagicLinkToken({
          accessToken,
          userId: session.userId,
          ctx: getAuthContext() ?? undefined,
        });
        await loadSecurityStatus();
        notify({
          type: 'success',
          title: 'Email berhasil diverifikasi!',
          description: `${res.verifiedEmail} telah dikonfirmasi melalui tautan verifikasi Supabase.`,
        });
      } catch (err) {
        notify({
          type: 'warning',
          title: 'Verifikasi tautan email tidak selesai',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    })();
  }, [container, session, getAuthContext, loadSecurityStatus, notify]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify({ type: 'success', title: `${label} disalin` });
    } catch {
      notify({ type: 'info', title: `Salin ${label} secara manual dari kotak teks.` });
    }
  };

  const downloadRecoveryCodesFile = (codes: readonly string[]) => {
    const content = [
      'TASKFLOW UMKM — KODE PEMULIHAN DARURAT 2FA (SIMPAN DI TEMPAT AMAN)',
      `Akun: ${status?.email || status?.username || '-'}`,
      `Dibuat: ${new Date().toISOString()}`,
      '',
      'Setiap kode hanya dapat digunakan SATU KALI untuk masuk atau reset password jika HP hilang:',
      ...codes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
      'JANGAN bagikan kode ini kepada siapa pun.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskflow-recovery-codes-${status?.username || 'akun'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUpdateEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !session) return;
    setBusy(true);
    setEmailFeedback(null);
    try {
      const updated = await container.auth.updateAccountEmail(
        session.userId,
        emailInput,
        emailConfirmPassword,
      );
      setStatus(updated);
      setEmailConfirmPassword('');
      setOtpSent(false);
      const ctx = getAuthContext();
      if (ctx) {
        await container.cloudSync
          .syncMyEmailPreferences(ctx, {
            email: updated.email,
            emailVerifiedAt: updated.emailVerifiedAt,
            emailNotificationsEnabled: updated.emailNotificationsEnabled,
          })
          .catch(() => {});
      }
      await refreshWorkspace();
      setEmailFeedback({
        type: 'success',
        message: `Email akun disimpan: ${updated.email}. Anda kini dapat masuk memakai email ini, verifikasi OTP gratis ($0), dan menerima notifikasi tugas lewat email.`,
      });
      notify({ type: 'success', title: 'Email akun berhasil disimpan' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui email.';
      setEmailFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Gagal memperbarui email', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmailNotif = async (enabled: boolean) => {
    const ctx = getAuthContext();
    if (!container || !session || !ctx) return;
    setBusy(true);
    try {
      const updated = await container.auth.setEmailNotificationsEnabled(
        session.userId,
        session.businessId,
        enabled,
      );
      setStatus(updated);
      await container.cloudSync
        .syncMyEmailPreferences(ctx, {
          email: updated.email || undefined,
          emailVerifiedAt: updated.emailVerifiedAt,
          emailNotificationsEnabled: enabled,
        })
        .catch(() => {});
      notify({
        type: 'success',
        title: enabled ? 'Notifikasi email diaktifkan' : 'Notifikasi email dimatikan',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyimpan preferensi email',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendEmailOtp = async () => {
    if (!container || !status?.email) return;
    setBusy(true);
    setEmailFeedback(null);
    try {
      await container.cloudSync.sendEmailVerificationOtp(status.email);
      setOtpSent(true);
      setEmailFeedback({
        type: 'info',
        message: `Email verifikasi telah dikirim ke ${status.email}. Cek kotak masuk/spam lalu masukkan kode OTP di bawah (atau klik tautan di email).`,
      });
      notify({ type: 'success', title: 'Email verifikasi dikirim', description: status.email });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim email verifikasi.';
      setEmailFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Pengiriman OTP gagal', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !session || !status?.email) return;
    setBusy(true);
    setEmailFeedback(null);
    try {
      const res = await container.cloudSync.verifyEmailVerificationOtp({
        email: status.email,
        otpCode: otpInput,
        userId: session.userId,
        ctx: getAuthContext() ?? undefined,
      });
      setOtpInput('');
      setOtpSent(false);
      await loadSecurityStatus();
      setEmailFeedback({
        type: 'success',
        message: `Email ${res.verifiedEmail} berhasil terverifikasi! Notifikasi email gratis & pemulihan akun kini siap digunakan.`,
      });
      notify({ type: 'success', title: 'Email terverifikasi!' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verifikasi OTP gagal.';
      setEmailFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Kode OTP ditolak', description: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleBeginTotp = async () => {
    if (!container || !session) return;
    setBusy(true);
    try {
      const draft = await container.auth.beginTotpEnrollment(session.userId, selectedProvider);
      setTotpDraft(draft);
      setTotpVerifyCode('');
      setFreshRecoveryCodes(null);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menyiapkan 2FA',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !session || !totpDraft) return;
    setBusy(true);
    try {
      const updated = await container.auth.confirmTotpEnrollment(session.userId, {
        secretBase32: totpDraft.secretBase32,
        verificationCode: totpVerifyCode,
        recoveryCodes: totpDraft.recoveryCodes,
        providerLabel: selectedProvider,
      });
      setStatus(updated);
      setFreshRecoveryCodes(totpDraft.recoveryCodes);
      setTotpDraft(null);
      setTotpVerifyCode('');
      const ctx = getAuthContext();
      if (ctx) {
        await container.cloudSync.syncMyEmailPreferences(ctx, { totpEnabled: true }).catch(() => {});
      }
      notify({
        type: 'success',
        title: `2FA (${selectedProvider}) Aktif!`,
        description: 'Simpan 8 kode pemulihan darurat Anda di tempat yang aman.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Kode 6 digit tidak cocok',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateRecoveryCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !session) return;
    setBusy(true);
    try {
      const codes = await container.auth.regenerateRecoveryCodes(
        session.userId,
        managePassword,
        manageTotpCode,
      );
      setFreshRecoveryCodes(codes);
      setManagePassword('');
      setManageTotpCode('');
      setShowRotatePanel(false);
      await loadSecurityStatus();
      notify({
        type: 'success',
        title: '8 Kode pemulihan baru diterbitkan',
        description: 'Kode pemulihan lama otomatis hangus. Unduh dan simpan kode baru ini.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal membuat ulang kode',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !session) return;
    setBusy(true);
    try {
      const updated = await container.auth.disableTotp(
        session.userId,
        managePassword,
        manageTotpCode,
      );
      setStatus(updated);
      setManagePassword('');
      setManageTotpCode('');
      setShowDisablePanel(false);
      setFreshRecoveryCodes(null);
      notify({ type: 'info', title: '2FA (Authenticator) dinonaktifkan' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menonaktifkan 2FA',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  if (loading || !status) {
    return (
      <Card>
        <CardContent className="p-6 text-xs text-muted-foreground">
          Memuat pengaturan keamanan akun...
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Status Banner for Legacy/Incomplete Accounts */}
      {status.needsSecurityAttention && (
        <div
          data-testid="security-attention-banner"
          className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs"
        >
          <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Tingkatkan Keamanan &amp; Siapkan Pemulihan Akun Anda
            </p>
            <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
              {!status.email
                ? 'Akun usaha Anda sebelumnya belum memiliki email terdaftar. Tambahkan email di bawah dan pasang 2FAS Auth (Authenticator) agar akun dapat dipulihkan sewaktu-waktu jika lupa password.'
                : 'Aktifkan 2FAS Auth (rekomendasi open-source bebas ekosistem Google) atau aplikasi TOTP lainnya agar login lebih aman dan pemulihan password dapat berjalan 100% offline maupun online.'}
            </p>
          </div>
        </div>
      )}

      {/* 1. Email Akun & Verifikasi Email */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Mail className="h-4 w-4 text-[#20A88A]" /> Email Akun &amp; Verifikasi Email
              </CardTitle>
              <CardDescription>
                Berlaku untuk Owner maupun seluruh anggota tim: digunakan untuk login, notifikasi pesan/tugas gratis ($0) lewat email, serta pemulihan jika lupa password (verifikasi via Supabase Auth).
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              {!status.email ? (
                <Badge variant="destructive">Belum Diatur</Badge>
              ) : status.emailVerifiedAt ? (
                <Badge variant="teal" data-testid="badge-email-verified">
                  Email Terverifikasi
                </Badge>
              ) : (
                <Badge variant="amber">Belum Diverifikasi</Badge>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {emailFeedback && (
            <div
              role="status"
              data-testid="email-security-feedback"
              className={`rounded-lg border p-3 ${
                emailFeedback.type === 'success'
                  ? 'border-[#20A88A]/40 bg-[#DFF5EF]/60 dark:bg-[#123d35]/40 text-foreground'
                  : emailFeedback.type === 'error'
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : 'border-border bg-muted/40 text-foreground'
              }`}
            >
              {emailFeedback.message}
            </div>
          )}

          <form onSubmit={(e) => void handleUpdateEmail(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <Label htmlFor="sec-account-email">Alamat Email Akun Anda *</Label>
              <Input
                id="sec-account-email"
                data-testid="input-account-email"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="nama@usahaanda.id"
                required
              />
            </div>
            <div>
              <Label htmlFor="sec-email-pass">Konfirmasi Password Saat Ini *</Label>
              <Input
                id="sec-email-pass"
                data-testid="input-email-confirm-password"
                type="password"
                value={emailConfirmPassword}
                onChange={(e) => setEmailConfirmPassword(e.target.value)}
                placeholder="Masukkan password akun"
                required
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              data-testid="btn-save-account-email"
              disabled={busy}
            >
              {status.email ? 'Perbarui Email Akun' : 'Tambahkan Email Akun'}
            </Button>
          </form>

          {status.email && (
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-foreground">
                    Verifikasi Kepemilikan Email ({status.email})
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {status.emailVerifiedAt
                      ? `Terverifikasi pada ${formatDateTime(status.emailVerifiedAt, tz)}. Siap untuk pemulihan akun & notifikasi email gratis.`
                      : 'Kirim kode OTP / tautan verifikasi nyata ke inbox Anda menggunakan Supabase Auth gratis ($0) — sama untuk Owner & seluruh anggota tim.'}
                  </p>
                </div>
                {cloudSyncStatus.configured ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={status.emailVerifiedAt ? 'outline' : 'accent'}
                    data-testid="btn-send-email-otp"
                    disabled={busy}
                    onClick={() => void handleSendEmailOtp()}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {otpSent ? 'Kirim Ulang Kode Email' : 'Kirim Kode Verifikasi Email'}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onOpenSyncTab}
                  >
                    Hubungkan Supabase untuk Verifikasi Email Online
                  </Button>
                )}
              </div>

              {otpSent && (
                <form onSubmit={(e) => void handleVerifyEmailOtp(e)} className="flex flex-wrap gap-2 items-center pt-1">
                  <Input
                    data-testid="input-email-otp-code"
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="Masukkan kode OTP 6/8 digit dari inbox email"
                    className="max-w-xs font-mono"
                    required
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="accent"
                    data-testid="btn-verify-email-otp"
                    disabled={busy}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Konfirmasi Kode OTP
                  </Button>
                </form>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                <div>
                  <p className="font-semibold text-foreground">
                    Notifikasi Pesan &amp; Pengingat Tugas Lewat Email (Gratis Rp 0)
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Kirim pemberitahuan tugas baru, komentar, dan tenggat ke {status.email} saat email sudah terverifikasi.
                  </p>
                </div>
                <Switch
                  checked={status.emailNotificationsEnabled}
                  ariaLabel="Terima notifikasi lewat email"
                  onCheckedChange={(checked) => void handleToggleEmailNotif(checked)}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. 2FA Authenticator (2FAS Auth Recommended — Open Standard RFC 6238) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#20A88A]" /> Autentikasi 2 Faktor (2FAS Auth / Authenticator TOTP)
              </CardTitle>
              <CardDescription>
                Standar terbuka RFC 6238 — bekerja <strong>100% offline &amp; online</strong> untuk melindungi login dan memulihkan password tanpa tergantung ekosistem Google.
              </CardDescription>
            </div>
            <Badge
              variant={status.totpEnabled ? 'teal' : 'neutral'}
              data-testid="badge-totp-status"
            >
              {status.totpEnabled
                ? `Aktif • ${status.totpProviderLabel || '2FAS Auth'}`
                : 'Belum Aktif'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {/* Show freshly generated recovery codes right after activation or rotation */}
          {freshRecoveryCodes && (
            <div
              data-testid="recovery-codes-box"
              className="rounded-xl border-2 border-amber-400 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4" /> Simpan 8 Kode Pemulihan Darurat Ini Sekarang!
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                    Kode hanya ditampilkan <strong>satu kali</strong> dan disimpan sebagai hash PBKDF2. Gunakan jika HP atau aplikasi 2FAS Auth Anda hilang.
                  </p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(freshRecoveryCodes.join('\n'), '8 Kode Pemulihan')}
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="accent"
                    onClick={() => downloadRecoveryCodesFile(freshRecoveryCodes)}
                  >
                    <Download className="h-3.5 w-3.5" /> Unduh .txt
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {freshRecoveryCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 px-2.5 py-1.5 text-center font-mono font-bold text-foreground select-all"
                  >
                    {code}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!status.totpEnabled ? (
            !totpDraft ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#20A88A]/30 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-3.5 space-y-1.5">
                  <p className="font-bold text-foreground">
                    Rekomendasi: Gunakan <strong>2FAS Auth</strong> (Gratis, Open-Source, Bebas Ekosistem Google)
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    TaskFlow memakai standar terbuka <code>TOTP (RFC 6238)</code>. Anda dapat memindai QR Code dari <strong>2FAS Auth</strong>, <strong>Aegis Authenticator</strong>, <strong>Ente Auth</strong>, <strong>Bitwarden</strong>, maupun <strong>Google Authenticator</strong>. Kode verifikasi dihitung secara lokal di perangkat Anda sehingga tetap bekerja walau tanpa internet.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                  <div>
                    <Label htmlFor="totp-provider-select">Aplikasi Authenticator Pilihan Anda</Label>
                    <Select
                      id="totp-provider-select"
                      data-testid="select-totp-provider"
                      value={selectedProvider}
                      onChange={(e) => setSelectedProvider(e.target.value)}
                    >
                      {RECOMMENDED_AUTHENTICATOR_PROVIDERS.map((p) => (
                        <option key={p.id} value={p.shortLabel}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button
                    type="button"
                    variant="accent"
                    data-testid="btn-begin-totp"
                    disabled={busy}
                    onClick={() => void handleBeginTotp()}
                  >
                    <ShieldCheck className="h-4 w-4" /> Siapkan 2FAS Auth / Authenticator
                  </Button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-sm text-foreground">
                    Langkah Pemasangan {selectedProvider}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setTotpDraft(null)}
                  >
                    Batalkan
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4 items-start">
                  {/* 100% Offline Generated QR Code */}
                  <div className="rounded-xl border border-border bg-white p-3 flex flex-col items-center gap-2">
                    <img
                      src={totpDraft.qrSvgDataUrl}
                      alt="QR Code TOTP untuk 2FAS Auth / Authenticator"
                      data-testid="totp-qr-image"
                      className="w-48 h-48"
                    />
                    <span className="text-[10px] text-slate-600 text-center">
                      QR dibuat 100% offline di perangkat ini
                    </span>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <p className="font-bold text-foreground mb-1">
                        1. Pindai QR Code di aplikasi {selectedProvider}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Buka <strong>{selectedProvider}</strong> di HP Anda → tekan tombol <strong>+</strong> → pilih <strong>Scan QR Code</strong>. Jika memakai HP yang sama, salin kunci manual di bawah atau klik tombol Buka di Aplikasi.
                      </p>
                    </div>

                    <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        Kunci Manual (Setup Key Base32) — Akun: <span className="text-foreground">{totpDraft.accountLabel}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          data-testid="totp-manual-secret"
                          className="text-xs font-mono font-bold tracking-wider bg-muted px-2.5 py-1.5 rounded select-all"
                        >
                          {totpDraft.secretFormatted}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void copyText(totpDraft.secretBase32, 'Kunci Setup 2FA')}
                        >
                          <Copy className="h-3.5 w-3.5" /> Salin Kunci
                        </Button>
                        <a
                          href={totpDraft.otpAuthUri}
                          className="inline-flex items-center gap-1 rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted transition"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Buka di Aplikasi
                        </a>
                      </div>
                    </div>

                    <form onSubmit={(e) => void handleConfirmTotp(e)} className="space-y-2 pt-1">
                      <Label htmlFor="totp-verify-input">
                        2. Masukkan Kode 6 Digit yang Muncul di {selectedProvider} *
                      </Label>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          id="totp-verify-input"
                          data-testid="input-totp-verify"
                          inputMode="numeric"
                          maxLength={8}
                          value={totpVerifyCode}
                          onChange={(e) => setTotpVerifyCode(e.target.value)}
                          placeholder="Contoh: 123456"
                          className="max-w-[200px] font-mono text-base tracking-widest"
                          required
                        />
                        <Button
                          type="submit"
                          variant="accent"
                          data-testid="btn-confirm-totp"
                          disabled={busy}
                        >
                          <CheckCircle2 className="h-4 w-4" /> Verifikasi &amp; Aktifkan 2FA
                        </Button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            )
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-[#20A88A]/40 bg-[#DFF5EF]/50 dark:bg-[#123d35]/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-bold text-foreground flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-[#20A88A]" />
                    2FA Aktif menggunakan {status.totpProviderLabel || '2FAS Auth'}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Diaktifkan: {status.totpEnrolledAt ? formatDateTime(status.totpEnrolledAt, tz) : '-'} •
                    Sisa Kode Pemulihan Darurat: <strong>{status.remainingRecoveryCodes}</strong> kode
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setShowRotatePanel((v) => !v);
                      setShowDisablePanel(false);
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Buat Ulang Kode Pemulihan
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    data-testid="btn-toggle-disable-totp"
                    onClick={() => {
                      setShowDisablePanel((v) => !v);
                      setShowRotatePanel(false);
                    }}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Nonaktifkan 2FA
                  </Button>
                </div>
              </div>

              {showRotatePanel && (
                <form
                  onSubmit={(e) => void handleRotateRecoveryCodes(e)}
                  className="rounded-xl border border-border p-3.5 space-y-3 bg-muted/20"
                >
                  <p className="font-bold">Konfirmasi Pembuatan Ulang 8 Kode Pemulihan</p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <Input
                      type="password"
                      placeholder="Password saat ini"
                      value={managePassword}
                      onChange={(e) => setManagePassword(e.target.value)}
                      required
                    />
                    <Input
                      inputMode="numeric"
                      placeholder="Kode 6 digit Authenticator"
                      value={manageTotpCode}
                      onChange={(e) => setManageTotpCode(e.target.value)}
                      required
                    />
                    <Button type="submit" variant="primary" disabled={busy}>
                      Terbitkan 8 Kode Baru
                    </Button>
                  </div>
                </form>
              )}

              {showDisablePanel && (
                <form
                  onSubmit={(e) => void handleDisableTotp(e)}
                  className="rounded-xl border border-destructive/40 p-3.5 space-y-3 bg-destructive/5"
                >
                  <p className="font-bold text-destructive">
                    Konfirmasi Nonaktifkan 2FA (Memerlukan Password + Kode 2FA / Kode Pemulihan)
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <Input
                      type="password"
                      placeholder="Password saat ini"
                      value={managePassword}
                      onChange={(e) => setManagePassword(e.target.value)}
                      required
                    />
                    <Input
                      placeholder="Kode 6 digit 2FA atau Kode Pemulihan"
                      value={manageTotpCode}
                      onChange={(e) => setManageTotpCode(e.target.value)}
                      required
                    />
                    <Button type="submit" variant="destructive" disabled={busy}>
                      Konfirmasi Nonaktifkan 2FA
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. PIN Kunci Cepat & Ganti Password Lokal */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#20A88A]" /> Kunci PIN Lokal Opsional
            </CardTitle>
            <CardDescription>
              Gunakan PIN 4–6 angka untuk mengunci layar cepat di kasir/perangkat usaha (di-hash PBKDF2-SHA256).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span>Status PIN Lokal:</span>
              <Badge variant={status.pinEnabled ? 'teal' : 'neutral'}>
                {status.pinEnabled ? 'Aktif' : 'Belum Aktif'}
              </Badge>
            </div>
            <div className="flex gap-2">
              <Input
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="Masukkan PIN baru (4–6 angka)"
                value={pinValue}
                onChange={(e) => setPinValue(e.target.value)}
              />
              <Button
                variant="accent"
                disabled={busy}
                onClick={async () => {
                  if (!container || !session) return;
                  try {
                    await container.auth.setPin(session.userId, pinValue);
                    setPinValue('');
                    await loadSecurityStatus();
                    notify({ type: 'success', title: 'PIN Lokal diaktifkan' });
                  } catch (err) {
                    notify({
                      type: 'error',
                      title: 'PIN tidak valid',
                      description: err instanceof Error ? err.message : undefined,
                    });
                  }
                }}
              >
                Simpan PIN
              </Button>
            </div>
            {status.pinEnabled && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (!container || !session) return;
                  await container.auth.disablePin(session.userId);
                  await loadSecurityStatus();
                  notify({ type: 'info', title: 'PIN dinonaktifkan' });
                }}
              >
                Nonaktifkan PIN
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#20A88A]" /> Ganti Password Lokal
            </CardTitle>
            <CardDescription>
              Password tidak pernah disimpan dalam bentuk teks polos (PBKDF2-SHA256 100.000 iterasi).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              type="password"
              placeholder="Password saat ini"
              value={curPass}
              onChange={(e) => setCurPass(e.target.value)}
            />
            <Input
              type="password"
              placeholder="Password baru (min. 6 karakter)"
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
            />
            <Button
              variant="primary"
              disabled={busy}
              onClick={async () => {
                if (!container || !session) return;
                try {
                  await container.auth.changePassword(session.userId, curPass, newPass);
                  setCurPass('');
                  setNewPass('');
                  notify({ type: 'success', title: 'Password berhasil diperbarui' });
                } catch (err) {
                  notify({
                    type: 'error',
                    title: 'Gagal mengubah password',
                    description: err instanceof Error ? err.message : undefined,
                  });
                }
              }}
            >
              Perbarui Password
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
