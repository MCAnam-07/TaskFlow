import { CheckCircle2, Cloud, Lock, ShieldCheck, Users, WifiOff } from 'lucide-react';
import * as React from 'react';
import { decodeTeamInviteToken } from '@/application/services/cloud-sync.service';
import { BUSINESS_CATEGORIES, INDONESIA_TIMEZONES } from '@/domain/constants/templates';
import type { BusinessCategory } from '@/domain/entities/types';
import { ROLE_LABELS } from '@/domain/permissions/rbac';
import { Badge, Button, Card, CardContent, Input, Label, Select } from '@/presentation/components/ui/primitives';
import { useAppStore } from '@/presentation/store/app-store';

export const AuthPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const hasUsers = useAppStore((s) => s.hasUsers);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const notify = useAppStore((s) => s.notify);

  const [mode, setMode] = React.useState<'login' | 'register' | 'join'>(hasUsers ? 'login' : 'register');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Login fields
  const [loginUsername, setLoginUsername] = React.useState('');
  const [loginPassword, setLoginPassword] = React.useState('');

  // Register fields
  const [fullName, setFullName] = React.useState('');
  const [username, setUsername] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [businessName, setBusinessName] = React.useState('');
  const [businessCategory, setBusinessCategory] = React.useState<BusinessCategory>('kuliner');
  const [timezone, setTimezone] = React.useState('Asia/Makassar');

  // Online Join Team fields (Supabase multi-device)
  const [joinCode, setJoinCode] = React.useState('');
  const [joinFullName, setJoinFullName] = React.useState('');
  const [joinUsername, setJoinUsername] = React.useState('');
  const [joinPassword, setJoinPassword] = React.useState('');
  const [joinSupaUrl, setJoinSupaUrl] = React.useState('');
  const [joinSupaKey, setJoinSupaKey] = React.useState('');

  // Detect ?join=TFJOIN:... link automatically on open
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      setJoinCode(joinParam);
      const decoded = decodeTeamInviteToken(joinParam);
      if (decoded) {
        if (decoded.member_name) setJoinFullName(decoded.member_name);
        if (decoded.username) setJoinUsername(decoded.username);
      }
      setMode('join');
      // Clean sensitive invite param from URL bar
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('join');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {
        // Ignore history restrictions
      }
    } else {
      setMode(hasUsers ? 'login' : 'register');
    }
  }, [hasUsers]);

  const joinPreview = React.useMemo(
    () => (joinCode.trim() ? decodeTeamInviteToken(joinCode) : null),
    [joinCode],
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setLoading(true);
    try {
      await container.auth.login({ username: loginUsername, password: loginPassword });
      await refreshWorkspace();
      notify({ type: 'success', title: 'Berhasil masuk', description: 'Selamat bekerja di TaskFlow UMKM.' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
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
      notify({
        type: 'success',
        title: 'Usaha berhasil disiapkan!',
        description: '7 template SOP & 7 template otomatisasi siap digunakan secara offline.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun usaha.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!container) return;
    setError(null);
    setLoading(true);
    try {
      const res = await container.cloudSync.joinTeamWithInvite({
        inviteInput: joinCode,
        username: joinUsername,
        password: joinPassword,
        fullName: joinFullName || undefined,
        overrideSupabaseUrl: joinSupaUrl.trim() || undefined,
        overrideSupabaseKey: joinSupaKey.trim() || undefined,
      });
      await refreshWorkspace();
      notify({
        type: 'success',
        title: `Bergabung ke ${res.businessName}!`,
        description: `Peran: ${ROLE_LABELS[res.role]} • ${res.pulledCount} data usaha disinkronkan ke perangkat ini.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal bergabung ke ruang kerja tim.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F8] dark:bg-[#0B1927] flex flex-col lg:flex-row">
      {/* Left Brand Panel */}
      <div className="lg:w-[44%] bg-[#102D46] text-white p-8 lg:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3 mb-8">
            <div className="h-11 w-11 rounded-2xl bg-[#20A88A] text-[#081822] flex items-center justify-center font-extrabold text-lg">
              TF
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">TaskFlow UMKM</h1>
              <p className="text-xs text-[#DFF5EF]/80">Integrated Business Productivity & Automation</p>
            </div>
          </div>

          <h2 className="text-3xl lg:text-4xl font-bold leading-tight tracking-tight mb-4">
            Atur Pekerjaan. Otomatiskan Proses. Kembangkan Usaha.
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed max-w-md mb-8">
            Kelola tugas harian, proyek tim, jadwal, SOP, otomatisasi lokal, penjualan, stok,
            pembelian, dan ringkasan kas — berjalan <strong>offline-first</strong> sekaligus mendukung <strong>sinkronisasi tim online multi-perangkat (Supabase)</strong> di bawah kendali penuh Owner.
          </p>

          <div className="space-y-3.5 text-sm">
            <div className="flex items-start gap-3">
              <WifiOff className="h-5 w-5 text-[#20A88A] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Offline-First &amp; Hybrid Cloud Sync</p>
                <p className="text-xs text-slate-300">Tetap jalan saat sinyal putus di IndexedDB/SQLite dan otomatis tersinkronisasi saat online.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-[#20A88A] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Multi-Perangkat RBAC &amp; Kendali Owner</p>
                <p className="text-xs text-slate-300">Undang staf lewat kode tim sesuai peran (Admin, Supervisor, Staff, Viewer) dengan kendali cabut akses di tangan Owner.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-[#F4B942] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Siap Pakai untuk UMKM Indonesia</p>
                <p className="text-xs text-slate-300">Mata uang Rupiah, 7 template SOP, 7 template otomatisasi, dan backup terenkripsi AES-256-GCM.</p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400 mt-8">
          Seluruh password di-hash secara lokal (PBKDF2-SHA256). Sinkronisasi online bersifat opsional dan berada di proyek Supabase milik Owner.
        </p>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <Card className="w-full max-w-lg shadow-lg">
          <CardContent className="p-6 sm:p-8">
            <div className="flex rounded-xl bg-muted p-1 mb-6 gap-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  mode === 'login'
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Masuk Lokal
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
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
                }}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition cursor-pointer ${
                  mode === 'join'
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Gabung Tim
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/50 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300 font-medium"
              >
                {error}
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-foreground">Selamat Datang Kembali</h3>
                  <p className="text-xs text-muted-foreground">
                    Masuk dengan akun lokal perangkat Anda untuk melanjutkan pekerjaan.
                  </p>
                </div>

                <div>
                  <Label htmlFor="login-username">Username</Label>
                  <Input
                    id="login-username"
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="contoh: budi.owner"
                    required
                    autoFocus
                  />
                </div>
                <div>
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Masukkan password lokal"
                    required
                  />
                </div>

                <Button type="submit" className="w-full" size="lg" disabled={loading}>
                  <Lock className="h-4 w-4" />
                  {loading ? 'Memverifikasi...' : 'Masuk ke TaskFlow UMKM'}
                </Button>
              </form>
            ) : mode === 'join' ? (
              <form onSubmit={(e) => void handleJoinTeam(e)} className="space-y-3.5">
                <div>
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <Users className="h-5 w-5 text-[#20A88A]" /> Gabung Tim Usaha (Online)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Tempel <strong>Kode Undangan (<code>TFJOIN:...</code>)</strong> yang dikirim oleh Owner usaha untuk menyambungkan perangkat ini sesuai peran Anda.
                  </p>
                </div>

                <div>
                  <Label htmlFor="join-code">Kode Undangan Tim (TFJOIN:...) *</Label>
                  <textarea
                    id="join-code"
                    data-testid="join-invite-input"
                    rows={3}
                    value={joinCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setJoinCode(val);
                      const dec = decodeTeamInviteToken(val);
                      if (dec) {
                        if (dec.member_name && !joinFullName) setJoinFullName(dec.member_name);
                        if (dec.username && !joinUsername) setJoinUsername(dec.username);
                      }
                    }}
                    placeholder="Tempel kode TFJOIN:... atau pesan WhatsApp undangan dari Owner"
                    className="w-full rounded-lg border border-input bg-card p-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    required
                  />
                </div>

                {joinPreview && (
                  <div className="rounded-lg border border-[#20A88A]/40 bg-[#DFF5EF]/50 dark:bg-[#123d35]/40 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-foreground">{joinPreview.business_name}</span>
                      <Badge variant="teal">{ROLE_LABELS[joinPreview.role]}</Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Anggota: <strong>{joinPreview.member_name}</strong> • Kode:{' '}
                      <span className="font-mono">{joinPreview.code}</span>
                    </p>
                  </div>
                )}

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
                    Buat akun Pemilik (Owner) dan profil usaha pertama langsung di perangkat ini.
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
                    <Label htmlFor="reg-username">Username *</Label>
                    <Input
                      id="reg-username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="budi.owner"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="reg-email">Email (Opsional)</Label>
                    <Input
                      id="reg-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@usaha.id"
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

                <Button type="submit" variant="accent" className="w-full" size="lg" disabled={loading}>
                  {loading ? 'Menyiapkan Database Lokal...' : 'Buat Akun & Mulai Gunakan Offline'}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
