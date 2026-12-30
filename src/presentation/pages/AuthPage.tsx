import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Users,
  WifiOff,
} from 'lucide-react';
import * as React from 'react';
import type { AccountRecoveryLookup } from '@/application/services/auth.service';
import {
  decodeTeamInviteToken,
  normalizeInviteCodeInput,
  type TeamInvitePreview,
} from '@/application/services/cloud-sync.service';
import { BUSINESS_CATEGORIES, INDONESIA_TIMEZONES } from '@/domain/constants/templates';
import type { BusinessCategory } from '@/domain/entities/types';
import { DomainError } from '@/domain/errors/domain-errors';
import { ROLE_LABELS } from '@/domain/permissions/rbac';
import { Badge, Button, Card, CardContent, Input, Label, Select } from '@/presentation/components/ui/primitives';
import { useAppStore } from '@/presentation/store/app-store';

type AuthMode = 'login' | 'register' | 'join' | 'recover';

export const AuthPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const hasUsers = useAppStore((s) => s.hasUsers);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const openSettingsTab = useAppStore((s) => s.openSettingsTab);
  const notify = useAppStore((s) => s.notify);

  const [mode, setMode] = React.useState<AuthMode>(hasUsers ? 'login' : 'register');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [infoMsg, setInfoMsg] = React.useState<string | null>(null);

  // Login fields (supports Email OR Username + optional 2FA step)
  const [loginUsername, setLoginUsername] = React.useState('');
  const [loginPassword, setLoginPassword] = React.useState('');
  const [loginRequires2fa, setLoginRequires2fa] = React.useState(false);
  const [login2faProvider, setLogin2faProvider] = React.useState('2FAS Auth / Authenticator');
  const [loginTotpCode, setLoginTotpCode] = React.useState('');
  const [loginUseRecoveryCode, setLoginUseRecoveryCode] = React.useState(false);

  // Register fields (Email is MANDATORY for Owner)
  const [fullName, setFullName] = React.useState('');
  const [username, setUsername] = React.useState('');
  const [usernameTouched, setUsernameTouched] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [businessName, setBusinessName] = React.useState('');
  const [businessCategory, setBusinessCategory] = React.useState<BusinessCategory>('kuliner');
  const [timezone, setTimezone] = React.useState('Asia/Makassar');
  const [setup2faAfterRegister, setSetup2faAfterRegister] = React.useState(false);

  // Online Join Team fields (Verification Code + 6-digit PIN)
  const [joinCode, setJoinCode] = React.useState('');
  const [joinPin, setJoinPin] = React.useState('');
  const [joinServerPreview, setJoinServerPreview] = React.useState<TeamInvitePreview | null>(null);
  const [joinCheckingCode, setJoinCheckingCode] = React.useState(false);
  const [joinFullName, setJoinFullName] = React.useState('');
  const [joinEmail, setJoinEmail] = React.useState('');
  const [joinUsername, setJoinUsername] = React.useState('');
  const [joinPassword, setJoinPassword] = React.useState('');
  const [setupSecurityAfterJoin, setSetupSecurityAfterJoin] = React.useState(true);
  const [joinSupaUrl, setJoinSupaUrl] = React.useState('');
  const [joinSupaKey, setJoinSupaKey] = React.useState('');

  // Account Recovery fields (2FAS Auth / Email OTP / Magic Link / Legacy PIN)
  const [recIdentifier, setRecIdentifier] = React.useState('');
  const [recLookup, setRecLookup] = React.useState<AccountRecoveryLookup | null>(null);
  const [recTotpCode, setRecTotpCode] = React.useState('');
  const [recNewPassTotp, setRecNewPassTotp] = React.useState('');
  const [recOtpSent, setRecOtpSent] = React.useState(false);
  const [recEmailOtp, setRecEmailOtp] = React.useState('');
  const [recNewPassEmail, setRecNewPassEmail] = React.useState('');
  const [recSupaUrl, setRecSupaUrl] = React.useState('');
  const [recSupaKey, setRecSupaKey] = React.useState('');
  const [recMagicAccessToken, setRecMagicAccessToken] = React.useState<string | null>(null);
  const [recMagicVerifiedEmail, setRecMagicVerifiedEmail] = React.useState<string | null>(null);
  const [recLegacyPin, setRecLegacyPin] = React.useState('');
  const [recLegacyEmail, setRecLegacyEmail] = React.useState('');
  const [recNewPassPin, setRecNewPassPin] = React.useState('');

  // Detect ?join=K7M4-9P2X or ?join=TFJOIN:... link OR Supabase Magic Link #access_token=... on load
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      const decoded = decodeTeamInviteToken(joinParam);
      setJoinCode(decoded ? joinParam : normalizeInviteCodeInput(joinParam));
      if (decoded) {
        if (decoded.member_name) setJoinFullName(decoded.member_name);
        if (decoded.username) setJoinUsername(decoded.username);
      }
      setMode('join');
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('join');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {
        // Ignore history restrictions
      }
      // Best-effort silent server preview when Supabase is configured
      if (container) {
        void container.cloudSync
          .previewTeamInvite(joinParam)
          .then((prev) => {
            setJoinServerPreview(prev);
            if (prev.memberName) setJoinFullName((curr) => curr || prev.memberName);
            if (prev.username) setJoinUsername((curr) => curr || prev.username);
          })
          .catch(() => {
            // Offline or manual BYO Supabase needed — offline preview/manual form still works
          });
      }
      return;
    }

    const hash = window.location.hash;
    if (hash && hash.includes('access_token=') && container) {
      const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
      const token = hashParams.get('access_token');
      if (token) {
        setRecMagicAccessToken(token);
        setMode('recover');
        try {
          window.history.replaceState({}, '', window.location.pathname + window.location.search);
        } catch {
          // Ignore
        }
        void (async () => {
          try {
            const res = await container.cloudSync.verifyEmailMagicLinkToken({ accessToken: token });
            setRecMagicVerifiedEmail(res.verifiedEmail);
            setRecIdentifier(res.verifiedEmail);
            setInfoMsg(
              `Email ${res.verifiedEmail} berhasil dikonfirmasi lewat tautan Supabase! Silakan buat password baru di bawah.`,
            );
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : 'Tautan verifikasi email sudah kedaluwarsa. Silakan kirim ulang kode OTP.',
            );
          }
        })();
        return;
      }
    }

    setMode((prev) => (prev === 'recover' || prev === 'join' ? prev : hasUsers ? 'login' : 'register'));
  }, [hasUsers, container]);

  const joinDecodedToken = React.useMemo(
    () => (joinCode.trim() ? decodeTeamInviteToken(joinCode) : null),
    [joinCode],
  );

  const suggestUsernameFromEmail = (rawEmail: string): string => {
    const prefix = rawEmail.split('@')[0]?.toLowerCase().replace(/[^a-z0-9._-]/g, '') ?? '';
    return prefix.length >= 3 ? prefix.slice(0, 32) : '';
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await container.auth.login({
        username: loginUsername,
        password: loginPassword,
        totpCode: loginRequires2fa && !loginUseRecoveryCode ? loginTotpCode : undefined,
        recoveryCode: loginRequires2fa && loginUseRecoveryCode ? loginTotpCode : undefined,
      });
      await refreshWorkspace();
      notify({ type: 'success', title: 'Berhasil masuk', description: 'Selamat bekerja di TaskFlow UMKM.' });
    } catch (err) {
      if (err instanceof DomainError && err.details?.requires2fa) {
        setLoginRequires2fa(true);
        if (typeof err.details.providerLabel === 'string') {
          setLogin2faProvider(err.details.providerLabel);
        }
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Gagal masuk.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await container.auth.registerOwnerAndBusiness({
        fullName,
        username,
        email,
        phone,
        password,
        businessName,
        businessCategory,
        timezone,
      });
      await refreshWorkspace();
      if (setup2faAfterRegister) {
        openSettingsTab('security');
        notify({
          type: 'success',
          title: 'Usaha berhasil dibuat — Lanjutkan Pasang 2FAS Auth',
          description: 'Pindai QR Code di bawah menggunakan aplikasi 2FAS Auth / Authenticator Anda.',
        });
      } else {
        notify({
          type: 'success',
          title: 'Usaha berhasil disiapkan!',
          description: 'Email pemilik tersimpan. 7 template SOP & 7 otomatisasi siap digunakan offline.',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun usaha.');
    } finally {
      setLoading(false);
    }
  };

  const handlePreviewInvite = async () => {
    if (!container || !joinCode.trim()) return;
    setError(null);
    setInfoMsg(null);
    setJoinCheckingCode(true);
    try {
      const prev = await container.cloudSync.previewTeamInvite(joinCode, {
        overrideSupabaseUrl: joinSupaUrl.trim() || undefined,
        overrideSupabaseKey: joinSupaKey.trim() || undefined,
      });
      setJoinServerPreview(prev);
      if (prev.memberName && !joinFullName) setJoinFullName(prev.memberName);
      if (prev.username && !joinUsername) setJoinUsername(prev.username);
      setInfoMsg(
        `Kode valid untuk usaha "${prev.businessName}" (${ROLE_LABELS[prev.role]}). ${
          prev.requiresPin
            ? 'Masukkan PIN Verifikasi 6 angka dari Owner lalu buat password lokal Anda.'
            : 'Lengkapi username & password lokal lalu klik Gabung.'
        }`,
      );
    } catch (err) {
      setJoinServerPreview(null);
      setError(err instanceof Error ? err.message : 'Kode undangan tidak dapat diverifikasi.');
    } finally {
      setJoinCheckingCode(false);
    }
  };

  const handleJoinTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await container.cloudSync.joinTeamWithInvite({
        inviteInput: joinCode,
        verificationPin: joinPin,
        username: joinUsername,
        password: joinPassword,
        email: joinEmail.trim() || undefined,
        fullName: joinFullName || undefined,
        overrideSupabaseUrl: joinSupaUrl.trim() || undefined,
        overrideSupabaseKey: joinSupaKey.trim() || undefined,
      });
      await refreshWorkspace();
      if (setupSecurityAfterJoin) {
        openSettingsTab('security');
        notify({
          type: 'success',
          title: `Bergabung ke ${res.businessName} — Verifikasi Email & 2FA`,
          description: `Peran: ${ROLE_LABELS[res.role]} • Lanjutkan verifikasi email (${res.email || 'lengkapi email'}) dan pasang 2FAS Auth seperti Owner.`,
        });
      } else {
        notify({
          type: 'success',
          title: `Bergabung ke ${res.businessName}!`,
          description: `Peran: ${ROLE_LABELS[res.role]} • ${res.pulledCount} data usaha disinkronkan ke perangkat ini.`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal bergabung ke ruang kerja tim.');
    } finally {
      setLoading(false);
    }
  };

  const handleLookupRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await container.auth.lookupAccountForRecovery(recIdentifier);
      setRecLookup(res);
      setRecOtpSent(false);
      if (!res.found) {
        setError(
          'Akun dengan email atau username tersebut tidak ditemukan di perangkat ini. Pastikan Anda mengetik email/username yang tepat.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memeriksa akun.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverWithTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setLoading(true);
    try {
      const res = await container.auth.resetPasswordWithTotp({
        identifier: recIdentifier,
        codeOrRecovery: recTotpCode,
        newPassword: recNewPassTotp,
      });
      setLoginUsername(res.email || res.username);
      setLoginPassword('');
      setLoginRequires2fa(false);
      setLoginTotpCode('');
      setRecTotpCode('');
      setRecNewPassTotp('');
      setMode('login');
      setInfoMsg(
        `Password berhasil diatur ulang menggunakan ${res.method === 'totp' ? '2FAS Auth / Authenticator' : 'kode pemulihan darurat'}. Silakan masuk dengan password baru Anda.`,
      );
      notify({ type: 'success', title: 'Password berhasil dipulihkan!' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulihkan password dengan 2FA.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverSendEmailOtp = async () => {
    if (!container || !recLookup?.emailForOtp) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await container.cloudSync.sendEmailVerificationOtp(recLookup.emailForOtp, {
        overrideSupabaseUrl: recSupaUrl.trim() || undefined,
        overrideSupabaseKey: recSupaKey.trim() || undefined,
      });
      setRecOtpSent(true);
      setInfoMsg(
        `Email verifikasi telah dikirim ke ${recLookup.maskedEmail}. Masukkan kode OTP dari inbox (atau klik tautan di email).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim email verifikasi.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverWithEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !recLookup?.emailForOtp) return;
    setError(null);
    setLoading(true);
    try {
      const res = await container.cloudSync.recoverPasswordViaSupabaseEmailOtp({
        identifier: recIdentifier,
        email: recLookup.emailForOtp,
        otpCode: recEmailOtp,
        newPassword: recNewPassEmail,
        overrideSupabaseUrl: recSupaUrl.trim() || undefined,
        overrideSupabaseKey: recSupaKey.trim() || undefined,
      });
      setLoginUsername(res.email || res.username);
      setLoginPassword('');
      setLoginRequires2fa(false);
      setRecEmailOtp('');
      setRecNewPassEmail('');
      setMode('login');
      setInfoMsg('Email terverifikasi & password berhasil diperbarui! Silakan masuk dengan password baru.');
      notify({ type: 'success', title: 'Password dipulihkan lewat Email!' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verifikasi email gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverWithMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container || !recMagicAccessToken || !recMagicVerifiedEmail) return;
    setError(null);
    setLoading(true);
    try {
      const res = await container.cloudSync.recoverPasswordViaSupabaseMagicLink({
        identifier: recMagicVerifiedEmail,
        accessToken: recMagicAccessToken,
        newPassword: recNewPassEmail,
        overrideSupabaseUrl: recSupaUrl.trim() || undefined,
        overrideSupabaseKey: recSupaKey.trim() || undefined,
      });
      setLoginUsername(res.email || res.username);
      setLoginPassword('');
      setRecMagicAccessToken(null);
      setRecMagicVerifiedEmail(null);
      setRecNewPassEmail('');
      setMode('login');
      setInfoMsg('Password berhasil diatur ulang melalui tautan verifikasi email! Silakan masuk.');
      notify({ type: 'success', title: 'Password berhasil diperbarui!' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengatur ulang password.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverLegacyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setLoading(true);
    try {
      const res = await container.auth.resetPasswordLegacyWithPin({
        identifier: recIdentifier,
        pin: recLegacyPin,
        email: recLookup?.emailForOtp || recLegacyEmail,
        newPassword: recNewPassPin,
      });
      setLoginUsername(res.email || res.username);
      setLoginPassword('');
      setRecLegacyPin('');
      setRecLegacyEmail('');
      setRecNewPassPin('');
      setMode('login');
      setInfoMsg(
        `Akun lama berhasil dipulihkan & dikaitkan ke email ${res.email}! Disarankan segera memasang 2FAS Auth di Pengaturan → Keamanan.`,
      );
      notify({ type: 'success', title: 'Akun lama berhasil dipulihkan!' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pemulihan lewat PIN gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col lg:flex-row">
      {/* Left Brand Panel (compact header on mobile so auth form appears above the fold) */}
      <div
        className="relative overflow-hidden lg:w-[44%] bg-[#102D46] text-white px-5 py-5 sm:px-8 sm:py-6 lg:p-12 flex flex-col justify-between"
        style={{
          backgroundImage:
            'radial-gradient(circle at 86% 14%, rgba(32, 168, 138, 0.16), transparent 52%), radial-gradient(circle at 12% 88%, rgba(244, 185, 66, 0.08), transparent 45%)',
        }}
      >
        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-3 lg:mb-10">
            <div className="h-9 w-9 lg:h-11 lg:w-11 rounded-xl bg-[#20A88A] text-[#081822] flex items-center justify-center font-extrabold text-sm lg:text-lg tracking-tight shrink-0 shadow-xs">
              TF
            </div>
            <div className="min-w-0">
              <h1 className="text-base lg:text-xl font-bold tracking-[-0.02em] leading-tight">
                TaskFlow UMKM
              </h1>
              <p className="text-[11px] lg:text-xs text-[#DFF5EF]/80 truncate">
                Integrated Business Productivity &amp; Automation
              </p>
            </div>
          </div>

          <h2 className="text-lg sm:text-2xl lg:text-4xl font-bold leading-snug lg:leading-[1.15] tracking-[-0.025em] lg:mb-4">
            Atur Pekerjaan. Otomatiskan Proses. Kembangkan Usaha.
          </h2>
          <p className="hidden lg:block text-sm text-slate-300 leading-relaxed max-w-md mb-8">
            Kelola tugas harian, proyek tim, jadwal, SOP, otomatisasi lokal, penjualan, stok,
            pembelian, dan ringkasan kas — berjalan <strong className="text-white">offline-first</strong>{' '}
            sekaligus mendukung <strong className="text-white">sinkronisasi tim online (Supabase)</strong>,{' '}
            <strong className="text-white">verifikasi email</strong>, dan{' '}
            <strong className="text-white">2FAS Auth / Authenticator TOTP</strong>.
          </p>

          <div className="hidden lg:block space-y-4 text-sm">
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <WifiOff className="h-4 w-4 text-[#20A88A]" />
              </div>
              <div>
                <p className="font-semibold text-white leading-snug">Offline-First &amp; Hybrid Cloud Sync</p>
                <p className="text-xs text-slate-300/90 mt-0.5 leading-relaxed">
                  Tetap jalan saat sinyal putus di IndexedDB/SQLite dan otomatis tersinkronisasi saat online.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <Smartphone className="h-4 w-4 text-[#20A88A]" />
              </div>
              <div>
                <p className="font-semibold text-white leading-snug">
                  Keamanan Email &amp; 2FAS Auth (Standar Terbuka)
                </p>
                <p className="text-xs text-slate-300/90 mt-0.5 leading-relaxed">
                  Dukung 2FAS Auth (bebas ekosistem Google), Aegis, Ente Auth, hingga Google Authenticator serta pemulihan verifikasi email.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <div className="h-9 w-9 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <CheckCircle2 className="h-4 w-4 text-[#F4B942]" />
              </div>
              <div>
                <p className="font-semibold text-white leading-snug">Multi-Perangkat RBAC &amp; Kendali Owner</p>
                <p className="text-xs text-slate-300/90 mt-0.5 leading-relaxed">
                  Undang tim sesuai peran, ubah hak akses kapan saja, dan backup terenkripsi AES-256-GCM.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="hidden lg:block relative z-10 text-xs text-slate-400/90 mt-8 pt-4 border-t border-white/10 leading-relaxed">
          Seluruh password &amp; kode pemulihan di-hash secara lokal (PBKDF2-SHA256). Verifikasi 2FAS Auth bekerja 100% offline.
        </p>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-12">
        <Card className="w-full max-w-lg shadow-[var(--shadow-elevated)]">
          <CardContent className="p-5 sm:p-7">
            {mode !== 'recover' ? (
              <div className="grid grid-cols-3 rounded-lg bg-muted p-1 mb-5 gap-1">
                <button
                  type="button"
                  data-testid="auth-tab-login"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'login'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Masuk Lokal
                </button>
                <button
                  type="button"
                  data-testid="auth-tab-register"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'register'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Buat Usaha Baru
                </button>
                <button
                  type="button"
                  data-testid="auth-tab-join"
                  onClick={() => {
                    setMode('join');
                    setError(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'join'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Gabung Tim
                </button>
              </div>
            ) : (
              <div className="mb-5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfoMsg(null);
                  }}
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali ke Halaman Masuk
                </Button>
              </div>
            )}

            {infoMsg && (
              <div
                role="status"
                data-testid="auth-info-banner"
                className="mb-4 rounded-lg border border-[#20A88A]/40 bg-[#DFF5EF]/60 dark:bg-[#123d35]/40 p-3 text-xs text-foreground"
              >
                {infoMsg}
              </div>
            )}

            {error && (
              <div
                role="alert"
                data-testid="auth-error-banner"
                className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Masuk ke Workspace Usaha</h3>
                  <p className="text-xs text-muted-foreground">
                    Masuk menggunakan <strong>Email</strong> atau <strong>Username</strong> lokal Anda.
                  </p>
                </div>

                <div>
                  <Label htmlFor="login-username">Email atau Username *</Label>
                  <Input
                    id="login-username"
                    data-testid="input-login-identifier"
                    value={loginUsername}
                    onChange={(e) => {
                      setLoginUsername(e.target.value);
                      setLoginRequires2fa(false);
                    }}
                    placeholder="contoh: owner@usaha.id atau budi.owner"
                    autoComplete="username"
                    required
                  />
                </div>

                <div>
                  <Label htmlFor="login-password">Password *</Label>
                  <Input
                    id="login-password"
                    data-testid="input-login-password"
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Masukkan password Anda"
                    autoComplete="current-password"
                    required
                  />
                </div>

                {loginRequires2fa && (
                  <div
                    data-testid="login-2fa-panel"
                    className="rounded-xl border border-[#20A88A]/50 bg-[#DFF5EF]/40 dark:bg-[#123d35]/40 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-[#20A88A]" />
                        Verifikasi 2FA ({login2faProvider})
                      </p>
                      <button
                        type="button"
                        data-testid="toggle-login-recovery"
                        onClick={() => {
                          setLoginUseRecoveryCode((v) => !v);
                          setLoginTotpCode('');
                        }}
                        className="text-[11px] font-semibold text-[#16324F] dark:text-[#20A88A] underline cursor-pointer"
                      >
                        {loginUseRecoveryCode ? 'Pakai kode 6 digit' : 'Pakai kode pemulihan'}
                      </button>
                    </div>
                    <Input
                      id="login-totp"
                      data-testid="input-login-totp"
                      inputMode={loginUseRecoveryCode ? 'text' : 'numeric'}
                      value={loginTotpCode}
                      onChange={(e) => setLoginTotpCode(e.target.value)}
                      placeholder={
                        loginUseRecoveryCode
                          ? 'Kode pemulihan (contoh: K7M4-P9QX)'
                          : 'Masukkan 6 angka dari 2FAS Auth / Authenticator'
                      }
                      className="font-mono tracking-wider"
                      required
                    />
                  </div>
                )}

                <Button type="submit" variant="primary" className="w-full" size="lg" disabled={loading}>
                  <Lock className="h-4 w-4" />
                  {loading
                    ? 'Memverifikasi...'
                    : loginRequires2fa
                      ? 'Verifikasi 2FA & Masuk'
                      : 'Masuk ke TaskFlow UMKM'}
                </Button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    type="button"
                    data-testid="btn-open-recovery"
                    onClick={() => {
                      setRecIdentifier(loginUsername);
                      setRecLookup(null);
                      setError(null);
                      setInfoMsg(null);
                      setMode('recover');
                    }}
                    className="font-semibold text-[#16324F] dark:text-[#20A88A] hover:underline cursor-pointer"
                  >
                    Lupa Password / Kendala Masuk?
                  </button>
                  <span className="text-[11px] text-muted-foreground">
                    Bisa pulih lewat 2FAS Auth / Email
                  </span>
                </div>
              </form>
            ) : mode === 'recover' ? (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <KeyRound className="h-5 w-5 text-[#20A88A]" /> Pemulihan Akun &amp; Reset Password
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Pulihkan akses menggunakan <strong>2FAS Auth / Authenticator (offline &amp; online)</strong>,{' '}
                    <strong>Verifikasi Email (Supabase)</strong>, atau <strong>PIN Lokal</strong> (khusus akun lama).
                  </p>
                </div>

                {/* Magic link verified flow */}
                {recMagicVerifiedEmail && recMagicAccessToken ? (
                  <form onSubmit={(e) => void handleRecoverWithMagicLink(e)} className="space-y-3 rounded-xl border border-[#20A88A]/40 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-4">
                    <p className="text-xs font-bold text-foreground">
                      Email Terverifikasi: <span className="font-mono">{recMagicVerifiedEmail}</span>
                    </p>
                    <div>
                      <Label htmlFor="rec-magic-newpass">Password Baru (min. 6 karakter) *</Label>
                      <Input
                        id="rec-magic-newpass"
                        type="password"
                        minLength={6}
                        value={recNewPassEmail}
                        onChange={(e) => setRecNewPassEmail(e.target.value)}
                        placeholder="Buat password baru Anda"
                        required
                      />
                    </div>
                    <Button type="submit" variant="accent" className="w-full" disabled={loading}>
                      Simpan Password Baru
                    </Button>
                  </form>
                ) : (
                  <>
                    <form onSubmit={(e) => void handleLookupRecovery(e)} className="space-y-2.5">
                      <Label htmlFor="rec-identifier">Email atau Username Akun Anda *</Label>
                      <div className="flex gap-2">
                        <Input
                          id="rec-identifier"
                          data-testid="input-recover-identifier"
                          value={recIdentifier}
                          onChange={(e) => {
                            setRecIdentifier(e.target.value);
                            setRecLookup(null);
                          }}
                          placeholder="owner@usaha.id atau username"
                          required
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          data-testid="btn-lookup-recovery"
                          disabled={loading}
                        >
                          Periksa
                        </Button>
                      </div>
                    </form>

                    {recLookup?.found && (
                      <div className="space-y-3 pt-1">
                        {/* Method 1: 2FAS Auth / TOTP (Offline & Online) */}
                        {recLookup.totpEnabled && (
                          <form
                            onSubmit={(e) => void handleRecoverWithTotp(e)}
                            data-testid="recover-totp-card"
                            className="rounded-xl border border-[#20A88A]/40 bg-[#DFF5EF]/30 dark:bg-[#123d35]/30 p-3.5 space-y-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-bold text-foreground flex items-center gap-1.5">
                                <Smartphone className="h-4 w-4 text-[#20A88A]" />
                                Opsi 1: {recLookup.totpProviderLabel || '2FAS Auth / Authenticator'}
                              </p>
                              <Badge variant="teal">Offline &amp; Online</Badge>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              Masukkan kode 6 digit dari <strong>{recLookup.totpProviderLabel || '2FAS Auth'}</strong> (atau salah satu dari {recLookup.remainingRecoveryCodes} kode pemulihan 1x pakai).
                            </p>
                            <Input
                              data-testid="input-recover-totp"
                              value={recTotpCode}
                              onChange={(e) => setRecTotpCode(e.target.value)}
                              placeholder="Kode 6 digit 2FA atau Kode Pemulihan (XXXX-XXXX)"
                              className="font-mono"
                              required
                            />
                            <Input
                              data-testid="input-recover-newpass-totp"
                              type="password"
                              minLength={6}
                              value={recNewPassTotp}
                              onChange={(e) => setRecNewPassTotp(e.target.value)}
                              placeholder="Password baru (min. 6 karakter)"
                              required
                            />
                            <Button
                              type="submit"
                              variant="accent"
                              className="w-full"
                              data-testid="btn-recover-totp"
                              disabled={loading}
                            >
                              <ShieldCheck className="h-4 w-4" /> Reset Password dengan 2FA
                            </Button>
                          </form>
                        )}

                        {/* Method 2: Supabase Email Verification OTP / Magic Link */}
                        {recLookup.hasEmail && (
                          <div
                            data-testid="recover-email-card"
                            className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-bold text-foreground flex items-center gap-1.5">
                                <Mail className="h-4 w-4 text-[#20A88A]" />
                                {recLookup.totpEnabled ? 'Opsi 2' : 'Opsi 1'}: Verifikasi Email ({recLookup.maskedEmail})
                              </p>
                              <Badge variant="blue">Online (Supabase)</Badge>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              Kirim kode OTP / tautan verifikasi ke email terdaftar Anda melalui Supabase Auth.
                            </p>

                            <details className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px]">
                              <summary className="cursor-pointer font-semibold text-muted-foreground">
                                Koneksi Supabase Manual (opsional jika belum tertanam di Vercel)
                              </summary>
                              <div className="mt-2 space-y-2">
                                <Input
                                  placeholder="https://xxxx.supabase.co"
                                  value={recSupaUrl}
                                  onChange={(e) => setRecSupaUrl(e.target.value)}
                                />
                                <Input
                                  placeholder="sb_publishable_... atau Anon Key"
                                  value={recSupaKey}
                                  onChange={(e) => setRecSupaKey(e.target.value)}
                                />
                              </div>
                            </details>

                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="w-full"
                              data-testid="btn-recover-send-otp"
                              disabled={loading}
                              onClick={() => void handleRecoverSendEmailOtp()}
                            >
                              <Mail className="h-3.5 w-3.5" />
                              {recOtpSent ? 'Kirim Ulang Kode Verifikasi Email' : 'Kirim Kode Verifikasi ke Email'}
                            </Button>

                            {recOtpSent && (
                              <form onSubmit={(e) => void handleRecoverWithEmailOtp(e)} className="space-y-2 pt-1">
                                <Input
                                  data-testid="input-recover-email-otp"
                                  value={recEmailOtp}
                                  onChange={(e) => setRecEmailOtp(e.target.value)}
                                  placeholder="Kode OTP dari inbox email"
                                  className="font-mono"
                                  required
                                />
                                <Input
                                  data-testid="input-recover-newpass-email"
                                  type="password"
                                  minLength={6}
                                  value={recNewPassEmail}
                                  onChange={(e) => setRecNewPassEmail(e.target.value)}
                                  placeholder="Password baru (min. 6 karakter)"
                                  required
                                />
                                <Button
                                  type="submit"
                                  variant="accent"
                                  className="w-full"
                                  data-testid="btn-recover-email"
                                  disabled={loading}
                                >
                                  Verifikasi Email &amp; Reset Password
                                </Button>
                              </form>
                            )}
                          </div>
                        )}

                        {/* Method 3: Legacy pre-update account recovery via Local PIN + bind mandatory Email */}
                        {!recLookup.totpEnabled && recLookup.pinEnabled && (
                          <form
                            onSubmit={(e) => void handleRecoverLegacyPin(e)}
                            data-testid="recover-legacy-pin-card"
                            className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-2.5 text-xs"
                          >
                            <p className="font-bold text-foreground">
                              Pemulihan Akun Lama via PIN Lokal + Lengkapi Email
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Karena akun lama ini belum memakai 2FAS Auth, Anda dapat memulihkan password memakai PIN Lokal sekaligus mengaitkan email pemilik.
                            </p>
                            <Input
                              type="password"
                              inputMode="numeric"
                              maxLength={6}
                              value={recLegacyPin}
                              onChange={(e) => setRecLegacyPin(e.target.value)}
                              placeholder="PIN Lokal Anda (4–6 angka)"
                              required
                            />
                            {!recLookup.hasEmail && (
                              <Input
                                type="email"
                                value={recLegacyEmail}
                                onChange={(e) => setRecLegacyEmail(e.target.value)}
                                placeholder="Tambahkan email pemilik (wajib)"
                                required
                              />
                            )}
                            <Input
                              type="password"
                              minLength={6}
                              value={recNewPassPin}
                              onChange={(e) => setRecNewPassPin(e.target.value)}
                              placeholder="Password baru (min. 6 karakter)"
                              required
                            />
                            <Button type="submit" variant="primary" className="w-full" disabled={loading}>
                              Pulihkan Akun dengan PIN Lokal
                            </Button>
                          </form>
                        )}

                        {!recLookup.totpEnabled && !recLookup.hasEmail && !recLookup.pinEnabled && (
                          <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs space-y-1">
                            <p className="font-bold text-amber-900 dark:text-amber-200">
                              Akun Lama Belum Memiliki Email, 2FAS Auth, maupun PIN
                            </p>
                            <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                              Demi keamanan data usaha, password lokal tidak dapat di-reset tanpa bukti kepemilikan. Jika Anda Staf, minta Owner membuat undangan tim baru; jika Anda Owner, masuklah dari perangkat lain yang masih aktif atau pulihkan dari file Backup AES-256-GCM Anda, lalu segera lengkapi Email &amp; 2FAS Auth di menu Pengaturan.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : mode === 'join' ? (
              <form onSubmit={(e) => void handleJoinTeam(e)} className="space-y-3.5">
                <div>
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <Users className="h-5 w-5 text-[#20A88A]" /> Gabung Tim Usaha (Kode Verifikasi)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Masukkan <strong>Kode Undangan (<code>XXXX-XXXX</code>)</strong> dan{' '}
                    <strong>PIN Verifikasi 6 angka</strong> dari Owner untuk menyambungkan perangkat ini sesuai peran Anda.
                  </p>
                </div>

                <div>
                  <Label htmlFor="join-code">Kode Undangan Tim *</Label>
                  <div className="flex gap-2">
                    <Input
                      id="join-code"
                      data-testid="join-invite-input"
                      value={joinCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setJoinCode(val);
                        setJoinServerPreview(null);
                        const dec = decodeTeamInviteToken(val);
                        if (dec) {
                          if (dec.member_name && !joinFullName) setJoinFullName(dec.member_name);
                          if (dec.username && !joinUsername) setJoinUsername(dec.username);
                        }
                      }}
                      placeholder="Contoh: K7M4-9P2X (atau tempel kode TFJOIN)"
                      className="font-mono text-sm tracking-wider"
                      required
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      data-testid="btn-preview-invite"
                      disabled={joinCheckingCode || !joinCode.trim()}
                      onClick={() => void handlePreviewInvite()}
                    >
                      {joinCheckingCode ? 'Mengecek...' : 'Cek Kode'}
                    </Button>
                  </div>
                </div>

                {(joinServerPreview || joinDecodedToken) && (
                  <div
                    data-testid="join-invite-preview"
                    className="rounded-lg border border-[#20A88A]/40 bg-[#DFF5EF]/50 dark:bg-[#123d35]/40 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-foreground">
                        {joinServerPreview?.businessName ?? joinDecodedToken?.business_name}
                      </span>
                      <Badge variant="teal">
                        {ROLE_LABELS[joinServerPreview?.role ?? joinDecodedToken?.role ?? 'staff']}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Anggota:{' '}
                      <strong>{joinServerPreview?.memberName ?? joinDecodedToken?.member_name}</strong> • Kode:{' '}
                      <span className="font-mono font-semibold">
                        {joinServerPreview?.inviteCode ?? joinDecodedToken?.code}
                      </span>
                    </p>
                    {joinServerPreview && (
                      <>
                        <p className="text-[11px] text-muted-foreground">
                          Email Terdaftar:{' '}
                          <strong>
                            {joinServerPreview.hasEmail
                              ? joinServerPreview.maskedEmail
                              : 'Belum diisi Owner (isi di bawah)'}
                          </strong>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Status Keamanan:{' '}
                          <strong>
                            {joinServerPreview.requiresPin
                              ? `Wajib PIN Verifikasi 6 angka (sisa ${joinServerPreview.remainingAttempts}x percobaan)`
                              : 'Undangan standar'}
                          </strong>
                        </p>
                      </>
                    )}
                  </div>
                )}

                <div>
                  <Label htmlFor="join-pin" className="flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#20A88A]" /> PIN Verifikasi 6 Angka dari Owner *
                  </Label>
                  <Input
                    id="join-pin"
                    data-testid="join-pin-input"
                    inputMode="numeric"
                    maxLength={7}
                    value={joinPin}
                    onChange={(e) => setJoinPin(e.target.value)}
                    placeholder="Contoh: 482916"
                    className="font-mono text-base tracking-[0.25em]"
                    required={joinServerPreview ? joinServerPreview.requiresPin : true}
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">
                    PIN tidak pernah disertakan pada tautan. Salah 5x otomatis mengunci kode undangan demi keamanan data usaha.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="join-fullname">Nama Tampilan</Label>
                    <Input
                      id="join-fullname"
                      value={joinFullName}
                      onChange={(e) => setJoinFullName(e.target.value)}
                      placeholder="Siti Kasir"
                    />
                  </div>
                  <div>
                    <Label htmlFor="join-username">Username Perangkat *</Label>
                    <Input
                      id="join-username"
                      data-testid="join-username-input"
                      value={joinUsername}
                      onChange={(e) => setJoinUsername(e.target.value)}
                      placeholder="siti.kasir"
                      required
                    />
                  </div>
                </div>

                {(!joinServerPreview || !joinServerPreview.hasEmail) && (
                  <div>
                    <Label htmlFor="join-email">
                      Email Anggota {joinServerPreview && !joinServerPreview.hasEmail ? '*' : '(opsional jika sudah diisi Owner)'}
                    </Label>
                    <Input
                      id="join-email"
                      data-testid="join-email-input"
                      type="email"
                      value={joinEmail}
                      onChange={(e) => setJoinEmail(e.target.value)}
                      placeholder="staf@usahaanda.id"
                      required={Boolean(joinServerPreview && !joinServerPreview.hasEmail)}
                    />
                    <p className="text-[11px] text-muted-foreground mt-1">
                      Digunakan untuk verifikasi email seperti Owner, pemulihan akun, dan notifikasi tugas gratis via email.
                    </p>
                  </div>
                )}

                <div>
                  <Label htmlFor="join-password">Buat Password Lokal Perangkat Ini (min. 6 karakter) *</Label>
                  <Input
                    id="join-password"
                    data-testid="join-password-input"
                    type="password"
                    value={joinPassword}
                    onChange={(e) => setJoinPassword(e.target.value)}
                    placeholder="Password untuk masuk di HP/laptop ini"
                    minLength={6}
                    required
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-lg border border-[#20A88A]/30 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-2.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="join-setup-security-checkbox"
                    checked={setupSecurityAfterJoin}
                    onChange={(e) => setSetupSecurityAfterJoin(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-foreground leading-snug">
                    <strong>Langsung verifikasi Email &amp; pasang 2FAS Auth</strong> setelah bergabung{' '}
                    <span className="text-muted-foreground">(seperti Owner — membuka notifikasi email gratis &amp; pemulihan akun)</span>.
                  </span>
                </label>

                <details className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-[11px]">
                  <summary className="cursor-pointer font-semibold text-muted-foreground">
                    Koneksi Supabase Manual (opsional — tidak perlu diisi jika sudah tertanam di kode/Vercel)
                  </summary>
                  <div className="mt-2 space-y-2">
                    <Input
                      placeholder="https://xxxx.supabase.co"
                      value={joinSupaUrl}
                      onChange={(e) => setJoinSupaUrl(e.target.value)}
                    />
                    <Input
                      placeholder="sb_publishable_... atau Anon Key"
                      value={joinSupaKey}
                      onChange={(e) => setJoinSupaKey(e.target.value)}
                    />
                  </div>
                </details>

                <Button
                  type="submit"
                  variant="accent"
                  className="w-full"
                  size="lg"
                  data-testid="btn-join-team"
                  disabled={loading}
                >
                  <Cloud className="h-4 w-4" />
                  {loading ? 'Menghubungkan & Menarik Data Usaha...' : 'Gabung & Sinkronkan Data Usaha'}
                </Button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleRegister(e)} className="space-y-3.5">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Mulai Workspace UMKM Anda</h3>
                  <p className="text-xs text-muted-foreground">
                    Buat akun Pemilik (Owner) dengan <strong>Email aktif</strong> agar mudah dikelola &amp; dipulihkan sewaktu-waktu.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="reg-fullname">Nama Pemilik *</Label>
                    <Input
                      id="reg-fullname"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Budi Santoso"
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="reg-email">Email Pemilik *</Label>
                    <Input
                      id="reg-email"
                      data-testid="input-reg-email"
                      type="email"
                      value={email}
                      onChange={(e) => {
                        const nextEmail = e.target.value;
                        setEmail(nextEmail);
                        if (!usernameTouched) {
                          const suggested = suggestUsernameFromEmail(nextEmail);
                          if (suggested) setUsername(suggested);
                        }
                      }}
                      placeholder="owner@usahaanda.id"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="reg-username">Username *</Label>
                    <Input
                      id="reg-username"
                      value={username}
                      onChange={(e) => {
                        setUsernameTouched(true);
                        setUsername(e.target.value);
                      }}
                      placeholder="budi.owner"
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="reg-phone">No. HP / WhatsApp</Label>
                    <Input
                      id="reg-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0812xxxxxxxx"
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="reg-password">Password Lokal (min. 6 karakter) *</Label>
                  <Input
                    id="reg-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    required
                    minLength={6}
                  />
                </div>

                <div className="border-t border-border pt-3 mt-1 space-y-3">
                  <div>
                    <Label htmlFor="reg-biz-name">Nama Usaha *</Label>
                    <Input
                      id="reg-biz-name"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="contoh: Kopi Nusantara Makassar"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="reg-biz-cat">Jenis Usaha</Label>
                      <Select
                        id="reg-biz-cat"
                        value={businessCategory}
                        onChange={(e) => setBusinessCategory(e.target.value as BusinessCategory)}
                      >
                        {BUSINESS_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="reg-timezone">Zona Waktu</Label>
                      <Select
                        id="reg-timezone"
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                      >
                        {INDONESIA_TIMEZONES.map((tz) => (
                          <option key={tz.value} value={tz.value}>
                            {tz.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-lg border border-[#20A88A]/30 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-2.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={setup2faAfterRegister}
                    onChange={(e) => setSetup2faAfterRegister(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-foreground leading-snug">
                    <strong>Langsung pasang 2FAS Auth / Authenticator</strong> setelah usaha dibuat{' '}
                    <span className="text-muted-foreground">(direkomendasikan — bebas ekosistem Google &amp; aktif offline)</span>.
                  </span>
                </label>

                <Button type="submit" variant="accent" className="w-full" size="lg" disabled={loading}>
                  {loading ? 'Menyiapkan Database Lokal...' : 'Buat Akun & Mulai Gunakan Offline'}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
        <p className="lg:hidden text-[11px] text-muted-foreground text-center mt-4 max-w-md px-2 leading-relaxed">
          Seluruh password &amp; kode pemulihan di-hash secara lokal (PBKDF2-SHA256). Verifikasi 2FAS Auth bekerja 100% offline.
        </p>
      </div>
    </div>
  );
};
