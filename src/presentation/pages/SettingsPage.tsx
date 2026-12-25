import {
  Building2,
  Database,
  Download,
  KeyRound,
  Lock,
  Plus,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import * as React from 'react';
import {
  SELECTIVE_BACKUP_GROUPS,
  type BackupScopeGroup,
  type RestoreConflictStrategy,
  type RestorePreview,
} from '@/application/services/backup.service';
import type { LicenseStatusSummary } from '@/application/services/license.service';
import { BUSINESS_CATEGORIES, INDONESIA_TIMEZONES } from '@/domain/constants/templates';
import type {
  AuditLog,
  BackupHistory,
  BusinessCategory,
  ImportHistory,
} from '@/domain/entities/types';
import { hasPermission } from '@/domain/permissions/rbac';
import { ConfirmDialog, ErrorBanner, LoadingState, PageHeader } from '@/presentation/components/ui/feedback';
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
  Modal,
  Select,
  Switch,
} from '@/presentation/components/ui/primitives';
import { formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

type SettingsTab = 'business' | 'security' | 'backup' | 'license' | 'audit';

export const SettingsPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const userBusinesses = useAppStore((s) => s.userBusinesses);
  const businessSettings = useAppStore((s) => s.businessSettings);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const switchBusiness = useAppStore((s) => s.switchBusiness);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const notify = useAppStore((s) => s.notify);

  const [tab, setTab] = React.useState<SettingsTab>('business');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Business Profile state
  const [bizName, setBizName] = React.useState(activeBusiness?.name ?? '');
  const [bizCat, setBizCat] = React.useState<BusinessCategory>(activeBusiness?.category ?? 'kuliner');
  const [bizPhone, setBizPhone] = React.useState(activeBusiness?.phone ?? '');
  const [bizEmail, setBizEmail] = React.useState(activeBusiness?.email ?? '');
  const [bizAddr, setBizAddr] = React.useState(activeBusiness?.address ?? '');
  const [bizTz, setBizTz] = React.useState(activeBusiness?.timezone ?? 'Asia/Makassar');
  const [autoBackup, setAutoBackup] = React.useState(businessSettings?.auto_backup_enabled ?? false);

  // New Business Modal
  const [newBizModal, setNewBizModal] = React.useState(false);
  const [nbName, setNbName] = React.useState('');
  const [nbCat, setNbCat] = React.useState<BusinessCategory>('retail');
  const [nbTz, setNbTz] = React.useState('Asia/Makassar');

  // Security & PIN
  const [curPass, setCurPass] = React.useState('');
  const [newPass, setNewPass] = React.useState('');
  const [pinValue, setPinValue] = React.useState('');
  const [pinEnabled, setPinEnabled] = React.useState(false);

  // Backup & Restore
  const [backupType, setBackupType] = React.useState<'full' | 'selective'>('full');
  const [selectedGroups, setSelectedGroups] = React.useState<BackupScopeGroup[]>(['productivity']);
  const [encryptBackup, setEncryptBackup] = React.useState(true);
  const [backupPassphrase, setBackupPassphrase] = React.useState('');
  const [restoreJson, setRestoreJson] = React.useState('');
  const [restoreFileName, setRestoreFileName] = React.useState('');
  const [restorePassphrase, setRestorePassphrase] = React.useState('');
  const [restorePreview, setRestorePreview] = React.useState<RestorePreview | null>(null);
  const [restoreStrategy, setRestoreStrategy] = React.useState<RestoreConflictStrategy>('overwrite_newer');
  const [confirmRestoreOpen, setConfirmRestoreOpen] = React.useState(false);
  const [backupHistory, setBackupHistory] = React.useState<BackupHistory[]>([]);
  const [importHistory, setImportHistory] = React.useState<ImportHistory[]>([]);

  // License & Audit
  const [licenseStatus, setLicenseStatus] = React.useState<LicenseStatusSummary | null>(null);
  const [licenseJsonInput, setLicenseJsonInput] = React.useState('');
  const [auditLogs, setAuditLogs] = React.useState<AuditLog[]>([]);
  const [schemaVersion, setSchemaVersion] = React.useState(2);

  const canWriteSettings = session ? hasPermission(session.role, 'settings:write') : false;
  const canRestore = session ? hasPermission(session.role, 'backup:restore') : false;
  const canManageLicense = session ? hasPermission(session.role, 'license:manage') : false;
  const canReadAudit = session ? hasPermission(session.role, 'audit:read') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  React.useEffect(() => {
    if (activeBusiness) {
      setBizName(activeBusiness.name);
      setBizCat(activeBusiness.category);
      setBizPhone(activeBusiness.phone);
      setBizEmail(activeBusiness.email);
      setBizAddr(activeBusiness.address);
      setBizTz(activeBusiness.timezone);
    }
    if (businessSettings) {
      setAutoBackup(businessSettings.auto_backup_enabled);
    }
  }, [activeBusiness, businessSettings]);

  const loadAux = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [user, bakHist, impHist, lic, ver] = await Promise.all([
        container.auth.getUserById(ctx.userId),
        container.backup.listBackupHistory(),
        container.backup.listImportHistory(),
        container.license.getLicenseStatus(),
        container.storage.getCurrentSchemaVersion(),
      ]);
      setPinEnabled(Boolean(user?.pin_enabled));
      setBackupHistory(bakHist);
      setImportHistory(impHist);
      setLicenseStatus(lic);
      setSchemaVersion(ver);
      if (canReadAudit) {
        setAuditLogs(await container.audit.listRecent(ctx, 100));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat pengaturan sistem.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext, canReadAudit]);

  React.useEffect(() => {
    void loadAux();
  }, [loadAux]);

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.business.updateBusinessProfile(ctx, {
        name: bizName,
        category: bizCat,
        phone: bizPhone,
        email: bizEmail,
        address: bizAddr,
        timezone: bizTz,
      });
      await container.business.updateSettings(ctx, {
        timezone: bizTz,
        auto_backup_enabled: autoBackup,
      });
      await refreshWorkspace();
      notify({ type: 'success', title: 'Profil dan pengaturan usaha disimpan' });
    } catch (err) {
      notify({ type: 'error', title: 'Gagal menyimpan', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleCreateNewBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const created = await container.business.createBusiness(ctx, {
        name: nbName,
        category: nbCat,
        timezone: nbTz,
      });
      setNewBizModal(false);
      setNbName('');
      await switchBusiness(created.id);
    } catch (err) {
      notify({ type: 'error', title: 'Gagal menambah usaha', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleCreateBackup = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      const res = await container.backup.createBackup(ctx, {
        backupType,
        groups: backupType === 'selective' ? selectedGroups : undefined,
        encrypt: encryptBackup,
        passphrase: encryptBackup ? backupPassphrase : undefined,
        saveToDisk: true,
      });
      notify({
        type: 'success',
        title: encryptBackup ? 'Backup terenkripsi AES-256-GCM selesai' : 'Backup JSON selesai',
        description: `${res.fileName} (${res.history.record_count} data)`,
      });
      await loadAux();
    } catch (err) {
      notify({ type: 'error', title: 'Gagal membuat backup', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handlePreviewRestore = async () => {
    const ctx = getAuthContext();
    if (!container || !ctx || !restoreJson.trim()) return;
    try {
      const preview = await container.backup.previewRestore(
        ctx,
        restoreJson,
        restorePassphrase || undefined,
      );
      setRestorePreview(preview);
      notify({
        type: 'info',
        title: 'Validasi & Checksum SHA-256 Valid',
        description: `Pratinjau: +${preview.totalToAdd} baru, ~${preview.totalToUpdate} diperbarui, ${preview.totalConflicts} konflik.`,
      });
    } catch (err) {
      setRestorePreview(null);
      notify({ type: 'error', title: 'Validasi Backup Gagal', description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleImportLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !licenseJsonInput.trim()) return;
    try {
      const updated = await container.license.importAndActivateLicense(ctx, licenseJsonInput);
      setLicenseStatus(updated);
      setLicenseJsonInput('');
      notify({
        type: 'success',
        title: 'Lisensi Offline Terverifikasi & Aktif!',
        description: `Paket ${updated.policy.capabilities.label} berhasil diaktifkan di perangkat ini.`,
      });
    } catch (err) {
      notify({ type: 'error', title: 'Verifikasi Lisensi Gagal', description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pengaturan, Backup & Lisensi Offline"
        subtitle="Kelola profil multi-usaha, keamanan lokal, backup AES-256-GCM, lisensi tanda tangan digital, dan audit trail."
      />

      <div className="flex flex-wrap gap-1.5 bg-card border border-border rounded-xl p-1.5 w-fit">
        {(
          [
            { key: 'business', label: 'Profil & Multi-Usaha' },
            { key: 'security', label: 'Keamanan & PIN' },
            { key: 'backup', label: 'Backup & Restore' },
            { key: 'license', label: 'Lisensi Offline' },
            { key: 'audit', label: 'Sistem & Audit Trail' },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            data-testid={`settings-tab-${t.key}`}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              tab === t.key ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]' : 'text-muted-foreground hover:bg-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadAux()} />}

      {loading ? (
        <LoadingState message="Memuat pengaturan lokal..." />
      ) : tab === 'business' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Profil Usaha Aktif</CardTitle>
              <CardDescription>Mata uang: Rupiah (IDR) • Bahasa: Indonesia</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleSaveBusiness(e)} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="set-bname">Nama Usaha</Label>
                    <Input id="set-bname" value={bizName} onChange={(e) => setBizName(e.target.value)} disabled={!canWriteSettings} required />
                  </div>
                  <div>
                    <Label htmlFor="set-bcat">Jenis Usaha</Label>
                    <Select id="set-bcat" value={bizCat} onChange={(e) => setBizCat(e.target.value as BusinessCategory)} disabled={!canWriteSettings}>
                      {BUSINESS_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><Label>Telepon / WA</Label><Input value={bizPhone} onChange={(e) => setBizPhone(e.target.value)} disabled={!canWriteSettings} /></div>
                  <div><Label>Email Usaha</Label><Input type="email" value={bizEmail} onChange={(e) => setBizEmail(e.target.value)} disabled={!canWriteSettings} /></div>
                </div>
                <div><Label>Alamat Usaha</Label><Input value={bizAddr} onChange={(e) => setBizAddr(e.target.value)} disabled={!canWriteSettings} /></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Zona Waktu</Label>
                    <Select value={bizTz} onChange={(e) => setBizTz(e.target.value)} disabled={!canWriteSettings}>
                      {INDONESIA_TIMEZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
                    </Select>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 mt-5">
                    <span className="text-xs font-semibold">Mode Tampilan ({theme === 'dark' ? 'Gelap' : 'Terang'})</span>
                    <Switch checked={theme === 'dark'} onCheckedChange={toggleTheme} ariaLabel="Mode gelap" />
                  </div>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                  <div>
                    <p className="text-xs font-bold">Pengingat Backup Otomatis Lokal</p>
                    <p className="text-[11px] text-muted-foreground">Aktifkan jadwal pengingat backup lokal mingguan.</p>
                  </div>
                  <Switch checked={autoBackup} onCheckedChange={setAutoBackup} disabled={!canWriteSettings} ariaLabel="Backup otomatis" />
                </div>
                {canWriteSettings && (
                  <Button type="submit" variant="accent">Simpan Perubahan Usaha</Button>
                )}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Building2 className="h-4 w-4 text-[#20A88A]" /> Daftar Multi-Usaha ({userBusinesses.length})
              </CardTitle>
              <CardDescription>Setiap usaha memiliki isolasi data (business_id) terpisah.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {userBusinesses.map((b) => (
                <div
                  key={b.id}
                  className={`rounded-lg border p-3 text-xs flex items-center justify-between ${
                    b.id === activeBusiness?.id ? 'border-[#20A88A] bg-[#DFF5EF]/40 dark:bg-[#123d35]/40' : 'border-border'
                  }`}
                >
                  <div>
                    <p className="font-bold">{b.name}</p>
                    <p className="text-[11px] text-muted-foreground">{b.timezone}</p>
                  </div>
                  {b.id === activeBusiness?.id ? (
                    <Badge variant="teal">Aktif</Badge>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => void switchBusiness(b.id)}>
                      Pindah
                    </Button>
                  )}
                </div>
              ))}
              {canWriteSettings && (
                <Button variant="secondary" className="w-full" onClick={() => setNewBizModal(true)}>
                  <Plus className="h-4 w-4" /> Tambah Usaha Baru
                </Button>
              )}
            </CardContent>
          </Card>
        </div>
      ) : tab === 'security' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#20A88A]" /> Kunci PIN Lokal Opsional
              </CardTitle>
              <CardDescription>
                Lindungi perangkat usaha saat kasir atau staf meninggalkan layar. PIN di-hash dengan PBKDF2-SHA256.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Badge variant={pinEnabled ? 'teal' : 'neutral'}>
                Status PIN: {pinEnabled ? 'Aktif' : 'Belum Aktif'}
              </Badge>
              <div className="flex gap-2">
                <Input
                  type="password"
                  inputMode="numeric"
                  placeholder="Masukkan PIN baru (4–6 angka)"
                  value={pinValue}
                  onChange={(e) => setPinValue(e.target.value)}
                />
                <Button
                  variant="accent"
                  onClick={async () => {
                    if (!container || !session) return;
                    try {
                      await container.auth.setPin(session.userId, pinValue);
                      setPinValue('');
                      setPinEnabled(true);
                      notify({ type: 'success', title: 'PIN keamanan lokal diaktifkan' });
                    } catch (err) {
                      notify({ type: 'error', title: 'PIN tidak valid', description: err instanceof Error ? err.message : undefined });
                    }
                  }}
                >
                  Simpan PIN
                </Button>
              </div>
              {pinEnabled && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (!container || !session) return;
                    await container.auth.disablePin(session.userId);
                    setPinEnabled(false);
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
              <CardTitle className="text-sm">Ganti Password Lokal</CardTitle>
              <CardDescription>Password tidak pernah disimpan dalam bentuk teks polos.</CardDescription>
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
                onClick={async () => {
                  if (!container || !session) return;
                  try {
                    await container.auth.changePassword(session.userId, curPass, newPass);
                    setCurPass('');
                    setNewPass('');
                    notify({ type: 'success', title: 'Password berhasil diperbarui' });
                  } catch (err) {
                    notify({ type: 'error', title: 'Gagal mengubah password', description: err instanceof Error ? err.message : undefined });
                  }
                }}
              >
                Perbarui Password
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : tab === 'backup' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Export Backup */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Download className="h-4 w-4 text-[#20A88A]" /> Buat Backup Lokal
                </CardTitle>
                <CardDescription>
                  Mendukung Full / Selective JSON serta enkripsi AES-256-GCM dengan checksum SHA-256.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5 text-xs">
                <div>
                  <Label>Jenis Backup</Label>
                  <Select value={backupType} onChange={(e) => setBackupType(e.target.value as 'full' | 'selective')}>
                    <option value="full">Full Backup (Seluruh Database & Multi-Usaha)</option>
                    <option value="selective">Selective Backup (Pilih Modul Usaha Aktif)</option>
                  </Select>
                </div>

                {backupType === 'selective' && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3">
                    <p className="font-bold">Pilih Modul:</p>
                    {Object.entries(SELECTIVE_BACKUP_GROUPS).map(([k, grp]) => {
                      const key = k as BackupScopeGroup;
                      const checked = selectedGroups.includes(key);
                      return (
                        <label key={key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedGroups((prev) =>
                                checked ? prev.filter((x) => x !== key) : [...prev, key],
                              )
                            }
                          />
                          {grp.label}
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between rounded-lg border border-border p-3">
                  <div>
                    <p className="font-bold">Enkripsi AES-256-GCM (Direkomendasikan)</p>
                    <p className="text-[11px] text-muted-foreground">Kunci diturunkan dari kata sandi Anda (PBKDF2).</p>
                  </div>
                  <Switch checked={encryptBackup} onCheckedChange={setEncryptBackup} ariaLabel="Enkripsi AES-256-GCM" />
                </div>

                {encryptBackup && (
                  <div>
                    <Label htmlFor="bak-pass">Kata Sandi Enkripsi (min. 8 karakter) *</Label>
                    <Input
                      id="bak-pass"
                      type="password"
                      value={backupPassphrase}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                      placeholder="Simpan kata sandi ini baik-baik!"
                    />
                  </div>
                )}

                <Button variant="accent" className="w-full" onClick={() => void handleCreateBackup()}>
                  <Download className="h-4 w-4" /> Unduh File Backup Sekarang
                </Button>
              </CardContent>
            </Card>

            {/* Restore Backup */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Upload className="h-4 w-4 text-[#20A88A]" /> Validasi & Pulihkan Backup (Restore)
                </CardTitle>
                <CardDescription>
                  Pratinjau penambahan, pembaruan, dan deteksi konflik ditampilkan sebelum data dipulihkan.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div>
                  <Label>Pilih File Backup (.json / .tflowbak.enc.json)</Label>
                  <Input
                    type="file"
                    accept=".json"
                    disabled={!canRestore}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setRestoreFileName(f.name);
                      const reader = new FileReader();
                      reader.onload = () => setRestoreJson(String(reader.result ?? ''));
                      reader.readAsText(f);
                    }}
                  />
                </div>
                <div>
                  <Label>Kata Sandi Dekripsi (isi jika backup terenkripsi)</Label>
                  <Input
                    type="password"
                    value={restorePassphrase}
                    onChange={(e) => setRestorePassphrase(e.target.value)}
                    placeholder="Kosongkan jika backup JSON biasa"
                    disabled={!canRestore}
                  />
                </div>
                <Button
                  variant="secondary"
                  className="w-full"
                  disabled={!canRestore || !restoreJson}
                  onClick={() => void handlePreviewRestore()}
                >
                  Verifikasi Checksum & Tampilkan Pratinjau Restore
                </Button>

                {restorePreview && (
                  <div className="rounded-xl border border-[#20A88A] bg-[#DFF5EF]/40 dark:bg-[#123d35]/40 p-3 space-y-2.5">
                    <p className="font-bold text-foreground">Pratinjau Restore Valid (Skema v{restorePreview.metadata.schemaVersion})</p>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded bg-card p-2">
                        <p className="font-bold text-[#20A88A]">{restorePreview.totalToAdd}</p>
                        <p className="text-[10px]">Ditambah</p>
                      </div>
                      <div className="rounded bg-card p-2">
                        <p className="font-bold text-blue-600">{restorePreview.totalToUpdate}</p>
                        <p className="text-[10px]">Diperbarui</p>
                      </div>
                      <div className="rounded bg-card p-2">
                        <p className="font-bold text-amber-600">{restorePreview.totalConflicts}</p>
                        <p className="text-[10px]">Konflik</p>
                      </div>
                    </div>
                    <Select
                      value={restoreStrategy}
                      onChange={(e) => setRestoreStrategy(e.target.value as RestoreConflictStrategy)}
                    >
                      <option value="overwrite_newer">Timpa hanya jika backup lebih baru</option>
                      <option value="overwrite_all">Timpa seluruh data yang cocok</option>
                      <option value="skip_existing">Lewati data yang sudah ada</option>
                    </Select>
                    <Button variant="destructive" className="w-full" onClick={() => setConfirmRestoreOpen(true)}>
                      Jalankan Restore Data
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Backup & Import History */}
          <Card>
            <CardHeader><CardTitle className="text-sm">Riwayat Backup ({backupHistory.length}) & Restore ({importHistory.length})</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs">
              {backupHistory.slice(0, 6).map((bh) => (
                <div key={bh.id} className="flex flex-wrap items-center justify-between border-b border-border pb-2 last:border-0">
                  <div>
                    <span className="font-bold">{bh.file_name}</span>{' '}
                    <Badge variant={bh.is_encrypted ? 'teal' : 'neutral'}>
                      {bh.is_encrypted ? 'AES-256-GCM' : 'JSON'}
                    </Badge>
                    <p className="text-[11px] text-muted-foreground">
                      {bh.record_count} baris • Skema v{bh.schema_version} • SHA-256: {bh.checksum_sha256.slice(0, 14)}...
                    </p>
                  </div>
                  <span className="text-muted-foreground">{formatDateTime(bh.created_at, tz)}</span>
                </div>
              ))}
              {backupHistory.length === 0 && (
                <p className="text-muted-foreground text-center py-4">Belum ada riwayat backup lokal.</p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : tab === 'license' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#20A88A]" /> Status Lisensi Offline
              </CardTitle>
              <CardDescription>
                Verifikasi tanda tangan digital ECDSA P-256 100% lokal (hanya public key tertanam di aplikasi).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {licenseStatus && (
                <>
                  <div className="rounded-xl bg-[#102D46] text-white p-4 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-base font-bold">{licenseStatus.policy.capabilities.label}</span>
                      <Badge variant={licenseStatus.policy.status === 'active' ? 'teal' : 'amber'}>
                        {licenseStatus.policy.status.toUpperCase()}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-300">
                      ID Perangkat: <span className="font-mono">{licenseStatus.currentDeviceId}</span>
                    </p>
                    <p className="text-[11px] text-slate-300">
                      Batas: {licenseStatus.policy.capabilities.maxBusinesses} Usaha •{' '}
                      {licenseStatus.policy.capabilities.maxMembersPerBusiness} Anggota •{' '}
                      {licenseStatus.policy.capabilities.maxActiveAutomationRules} Aturan Otomasi
                    </p>
                  </div>

                  {licenseStatus.policy.warningMessage && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-amber-900 dark:text-amber-200">
                      {licenseStatus.policy.warningMessage}
                    </div>
                  )}

                  <p className="text-[11px] text-muted-foreground">
                    <strong>Kebijakan Non-Lockout:</strong> Meskipun lisensi bermasalah atau kedaluwarsa,
                    Anda selalu tetap dapat membaca, mengekspor, backup, dan memulihkan data usaha Anda.
                  </p>

                  {licenseStatus.activations.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-border">
                      <p className="font-bold">Aktivasi Perangkat ({licenseStatus.activations.length})</p>
                      {licenseStatus.activations.map((a) => (
                        <div key={a.id} className="flex items-center justify-between rounded-lg border border-border p-2">
                          <div>
                            <p className="font-semibold">{a.device_name} ({a.platform})</p>
                            <p className="text-[10px] font-mono text-muted-foreground">{a.device_id}</p>
                          </div>
                          {a.is_active && canManageLicense ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                const ctx = getAuthContext();
                                if (!container || !ctx) return;
                                setLicenseStatus(await container.license.deactivateDeviceForTransfer(ctx, a.id));
                                notify({ type: 'info', title: 'Perangkat dinonaktifkan untuk transfer lisensi' });
                              }}
                            >
                              Transfer
                            </Button>
                          ) : (
                            <Badge variant="neutral">Nonaktif</Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Impor File Lisensi Offline (.tflowlic.json)</CardTitle>
              <CardDescription>Tidak memerlukan koneksi internet atau server aktivasi.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <form onSubmit={(e) => void handleImportLicense(e)} className="space-y-3">
                <Input
                  type="file"
                  accept=".json"
                  disabled={!canManageLicense}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = () => setLicenseJsonInput(String(reader.result ?? ''));
                    reader.readAsText(f);
                  }}
                />
                <textarea
                  rows={5}
                  disabled={!canManageLicense}
                  className="w-full rounded-lg border border-input bg-card p-2.5 font-mono text-[11px]"
                  placeholder='Atau tempel isi file JSON lisensi bertanda tangan digital di sini...'
                  value={licenseJsonInput}
                  onChange={(e) => setLicenseJsonInput(e.target.value)}
                />
                <Button type="submit" variant="accent" className="w-full" disabled={!canManageLicense || !licenseJsonInput.trim()}>
                  <ShieldCheck className="h-4 w-4" /> Verifikasi & Aktifkan Lisensi
                </Button>
              </form>

              {licenseStatus && licenseStatus.auditLogs.length > 0 && (
                <div className="pt-3 border-t border-border space-y-1 max-h-40 overflow-y-auto">
                  <p className="font-bold">Log Audit Lisensi</p>
                  {licenseStatus.auditLogs.slice(0, 8).map((l) => (
                    <p key={l.id} className="text-[11px] text-muted-foreground">
                      • [{l.action}] {l.message} ({formatDateTime(l.created_at, tz)})
                    </p>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Database className="h-4 w-4 text-[#20A88A]" /> Informasi Mesin Penyimpanan Lokal
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-muted-foreground">Storage Engine</p>
                <p className="font-bold mt-0.5">{container?.storage.backend}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-muted-foreground">Versi Migrasi Skema</p>
                <p className="font-bold mt-0.5">v{schemaVersion} (51 Tabel)</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-muted-foreground">Platform Runtime</p>
                <p className="font-bold mt-0.5 uppercase">{container?.platform.platform} (Offline-First)</p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Audit Trail Operasional Usaha</CardTitle></CardHeader>
            <CardContent className="space-y-2 max-h-96 overflow-y-auto text-xs">
              {auditLogs.length === 0 ? (
                <p className="text-muted-foreground text-center py-4">Tidak ada log audit atau peran Anda tidak memiliki izin audit:read.</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="flex justify-between gap-2 border-b border-border pb-2 last:border-0">
                    <div>
                      <span className="font-bold">{log.actor_name}</span>{' '}
                      <Badge variant="neutral">{log.module}</Badge>{' '}
                      <span className="text-muted-foreground">{log.summary}</span>
                    </div>
                    <span className="text-[11px] text-muted-foreground shrink-0">{formatDateTime(log.created_at, tz)}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* New Business Modal */}
      <Modal open={newBizModal} onOpenChange={setNewBizModal} title="Tambah Usaha Baru (Multi-Business)">
        <form onSubmit={(e) => void handleCreateNewBusiness(e)} className="space-y-3">
          <div><Label>Nama Usaha Baru *</Label><Input value={nbName} onChange={(e) => setNbName(e.target.value)} required /></div>
          <div>
            <Label>Jenis Usaha</Label>
            <Select value={nbCat} onChange={(e) => setNbCat(e.target.value as BusinessCategory)}>
              {BUSINESS_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </div>
          <div>
            <Label>Zona Waktu</Label>
            <Select value={nbTz} onChange={(e) => setNbTz(e.target.value)}>
              {INDONESIA_TIMEZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNewBizModal(false)}>Batal</Button>
            <Button type="submit" variant="accent">Buat Usaha Terisolasi</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmRestoreOpen}
        onOpenChange={setConfirmRestoreOpen}
        title="Konfirmasi Pulihkan Backup?"
        description={`Akan menambahkan ${restorePreview?.totalToAdd ?? 0} data baru dan memperbarui hingga ${restorePreview?.totalToUpdate ?? 0} data dengan strategi "${restoreStrategy}".`}
        confirmLabel="Ya, Pulihkan Sekarang"
        onConfirm={async () => {
          const ctx = getAuthContext();
          if (!container || !ctx || !restorePreview) return;
          const hist = await container.backup.executeRestore(
            ctx,
            restorePreview,
            restoreFileName || 'backup.json',
            restoreStrategy,
          );
          setRestorePreview(null);
          setRestoreJson('');
          setRestorePassphrase('');
          await refreshWorkspace();
          await loadAux();
          notify({
            type: 'success',
            title: 'Restore selesai!',
            description: hist.notes,
          });
        }}
      />
    </div>
  );
};
