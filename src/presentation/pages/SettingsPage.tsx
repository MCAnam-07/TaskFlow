import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  FileUp,
  Fingerprint,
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
import {
  parseLicenseFileDraft,
  type LicenseStatusSummary,
} from '@/application/services/license.service';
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
import { CloudSyncSettingsTab } from '@/presentation/components/settings/CloudSyncSettingsTab';
import { formatDate, formatDateTime } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';

type SettingsTab = 'business' | 'sync' | 'security' | 'backup' | 'license' | 'audit';

export const SettingsPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const userBusinesses = useAppStore((s) => s.userBusinesses);
  const businessSettings = useAppStore((s) => s.businessSettings);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const refreshWorkspace = useAppStore((s) => s.refreshWorkspace);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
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
  const [licenseFileName, setLicenseFileName] = React.useState<string | null>(null);
  const [manualPubKeyJson, setManualPubKeyJson] = React.useState('');
  const [manualPubKeyName, setManualPubKeyName] = React.useState<string | null>(null);
  const [licenseSubmitting, setLicenseSubmitting] = React.useState(false);
  const [licenseFeedback, setLicenseFeedback] = React.useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [licenseDragging, setLicenseDragging] = React.useState(false);
  const licenseFileInputRef = React.useRef<HTMLInputElement | null>(null);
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

  const readLicenseFileObject = async (file: File) => {
    setLicenseFeedback(null);
    try {
      let text = '';
      if (typeof file.text === 'function') {
        text = await file.text();
      } else {
        text = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('Gagal membaca isi file dari perangkat.'));
          reader.readAsText(file, 'utf-8');
        });
      }
      if (!text.trim()) {
        setLicenseFeedback({
          type: 'error',
          message: `File "${file.name}" kosong. Pastikan Anda memilih file .tflowlic.json yang benar.`,
        });
        return;
      }
      setLicenseJsonInput(text);
      setLicenseFileName(file.name);
      notify({
        type: 'info',
        title: 'File lisensi berhasil dimuat',
        description: `${file.name} siap diverifikasi. Klik "Verifikasi & Aktifkan Lisensi".`,
      });
    } catch (err) {
      setLicenseFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal membaca file lisensi.',
      });
    }
  };

  const handlePasteLicenseClipboard = async () => {
    setLicenseFeedback(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setLicenseFeedback({ type: 'error', message: 'Clipboard kosong. Salin kode JSON lisensi terlebih dahulu.' });
        return;
      }
      setLicenseJsonInput(text);
      setLicenseFileName(null);
      notify({ type: 'info', title: 'JSON ditempel dari clipboard' });
    } catch {
      setLicenseFeedback({
        type: 'error',
        message: 'Browser memblokir akses clipboard otomatis. Tempel manual (Ctrl+V / tekan lama) pada kotak JSON di bawah.',
      });
    }
  };

  const handleImportLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) {
      setLicenseFeedback({
        type: 'error',
        message: 'Sesi lokal tidak aktif. Muat ulang halaman lalu masuk kembali sebagai Owner.',
      });
      return;
    }
    if (!licenseJsonInput.trim()) {
      setLicenseFeedback({
        type: 'error',
        message: 'Pilih file .tflowlic.json atau tempel kode JSON lisensi terlebih dahulu.',
      });
      return;
    }

    setLicenseSubmitting(true);
    setLicenseFeedback(null);
    try {
      const updated = await container.license.importAndActivateLicense(
        ctx,
        licenseJsonInput,
        manualPubKeyJson || undefined,
      );
      setLicenseStatus(updated);
      setLicenseJsonInput('');
      setLicenseFileName(null);
      setManualPubKeyJson('');
      setManualPubKeyName(null);
      bumpRevision();
      const msg =
        updated.policy.status === 'expired'
          ? `Lisensi ${updated.record?.license_id ?? ''} terverifikasi namun telah kedaluwarsa. Data tetap dapat diakses & diekspor.`
          : `Paket ${updated.policy.capabilities.label} (${updated.record?.license_id ?? ''}) berhasil diaktifkan secara offline di perangkat ini.`;
      setLicenseFeedback({ type: 'success', message: msg });
      notify({
        type: 'success',
        title: 'Lisensi Offline Terverifikasi & Aktif!',
        description: msg,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memverifikasi file lisensi.';
      setLicenseFeedback({ type: 'error', message: msg });
      notify({ type: 'error', title: 'Verifikasi Lisensi Gagal', description: msg });
      // Refresh licenseStatus so the newly logged failure in license_audit_logs appears immediately
      try {
        setLicenseStatus(await container.license.getLicenseStatus());
      } catch {
        // Ignore refresh error
      }
    } finally {
      setLicenseSubmitting(false);
    }
  };

  const licenseDraftPreview = React.useMemo(
    () => (licenseJsonInput.trim() ? parseLicenseFileDraft(licenseJsonInput) : null),
    [licenseJsonInput],
  );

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
            { key: 'sync', label: 'Sinkronisasi Online (Supabase)' },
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
          <div className="space-y-4">
            {/* Unique Per-Device Identity Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Fingerprint className="h-4 w-4 text-[#20A88A]" /> Identitas Unik Perangkat Ini
                </CardTitle>
                <CardDescription>
                  Dibuat unik untuk setiap perangkat. Kirimkan kode ini ke penjual/admin untuk menerbitkan lisensi khusus perangkat Anda di <strong>License Generator Admin</strong>.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {licenseStatus && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-lg border border-border bg-muted/40 p-3">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            ID Perangkat (Unik)
                          </span>
                          <button
                            type="button"
                            className="text-[#20A88A] hover:underline inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                            onClick={async () => {
                              await navigator.clipboard.writeText(licenseStatus.currentDeviceId);
                              notify({ type: 'success', title: 'ID Perangkat disalin' });
                            }}
                          >
                            <Copy className="h-3 w-3" /> Salin
                          </button>
                        </div>
                        <p
                          className="font-mono font-bold text-sm text-foreground mt-1 break-all"
                          data-testid="device-unique-id"
                        >
                          {licenseStatus.currentDeviceId}
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-muted/40 p-3">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Device Key (Unik)
                          </span>
                          <button
                            type="button"
                            className="text-[#20A88A] hover:underline inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                            onClick={async () => {
                              await navigator.clipboard.writeText(licenseStatus.currentDeviceKey);
                              notify({ type: 'success', title: 'Device Key disalin' });
                            }}
                          >
                            <Copy className="h-3 w-3" /> Salin
                          </button>
                        </div>
                        <p
                          className="font-mono font-bold text-sm text-[#20A88A] mt-1 break-all"
                          data-testid="device-unique-key"
                        >
                          {licenseStatus.currentDeviceKey}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="accent"
                        data-testid="btn-copy-device-request"
                        onClick={async () => {
                          if (!container) return;
                          const req = await container.license.buildDeviceRequestCode(
                            activeBusiness?.name ?? 'UMKM',
                          );
                          await navigator.clipboard.writeText(req.requestCode);
                          notify({
                            type: 'success',
                            title: 'Kode Permintaan Lisensi disalin',
                            description: 'Tempel kode TFREQ ini di License Generator Admin untuk mengikat lisensi ke perangkat ini.',
                          });
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" /> Salin Kode Permintaan (TFREQ)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          if (!container) return;
                          const req = await container.license.buildDeviceRequestCode(
                            activeBusiness?.name ?? 'UMKM',
                          );
                          await navigator.clipboard.writeText(req.whatsappMessage);
                          notify({
                            type: 'success',
                            title: 'Pesan permintaan WhatsApp disalin',
                            description: 'Kirim ke penjual untuk mendapatkan file .tflowlic.json.',
                          });
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" /> Salin Pesan WA ke Penjual
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            {/* Active License Status Card */}
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#20A88A]" /> Status Lisensi Offline
                </CardTitle>
                <CardDescription>
                  Verifikasi tanda tangan digital ECDSA P-256 100% lokal tanpa server aktivasi.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {licenseStatus && (
                  <>
                    <div className="rounded-xl bg-[#102D46] text-white p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-bold">{licenseStatus.policy.capabilities.label}</span>
                        <Badge variant={licenseStatus.policy.status === 'active' ? 'teal' : 'amber'}>
                          {licenseStatus.policy.status.toUpperCase()}
                        </Badge>
                      </div>
                      {licenseStatus.record && (
                        <p className="text-[11px] text-[#DFF5EF]">
                          Pemegang: <strong>{licenseStatus.record.licensee_name}</strong> • ID:{' '}
                          <span className="font-mono">{licenseStatus.record.license_id}</span> • Berlaku:{' '}
                          {licenseStatus.record.expires_at
                            ? formatDate(licenseStatus.record.expires_at, tz)
                            : 'Selamanya (Lifetime)'}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-300">
                        Mode Penguncian:{' '}
                        <strong>
                          {licenseStatus.boundDeviceIds.length > 0
                            ? `Terkunci ke ${licenseStatus.boundDeviceIds.length} perangkat terdaftar`
                            : 'Multi-perangkat (tidak dikunci ke Device ID tertentu)'}
                        </strong>
                      </p>
                      <p className="text-[11px] text-slate-300">
                        Batas: {licenseStatus.policy.capabilities.maxBusinesses} Usaha •{' '}
                        {licenseStatus.policy.capabilities.maxMembersPerBusiness} Anggota •{' '}
                        {licenseStatus.policy.capabilities.maxActiveAutomationRules} Aturan Otomasi •{' '}
                        {licenseStatus.policy.capabilities.maxDevices} Perangkat
                      </p>
                      <div
                        className="pt-1.5 mt-1.5 border-t border-white/15 text-[10px] text-slate-300/90"
                        data-testid="license-verification-mode"
                      >
                        {licenseStatus.strictIssuerOnly ? (
                          <>
                            Mode Kunci Penerbit Ketat:{' '}
                            <span className="font-mono font-semibold text-[#DFF5EF]">
                              {licenseStatus.publicKeyFingerprint}
                            </span>
                          </>
                        ) : (
                          <>
                            Verifikasi Offline:{' '}
                            <span className="font-semibold text-[#DFF5EF]">
                              ECDSA P-256 + Integritas SHA-256 (Kompatibel Langsung dengan License Generator Admin)
                            </span>
                            {licenseStatus.activeIssuerFingerprint && (
                              <>
                                {' '}• ID Penerbit Aktif:{' '}
                                <span className="font-mono font-semibold text-[#DFF5EF]">
                                  {licenseStatus.activeIssuerFingerprint}
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>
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
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Impor &amp; Aktifkan Lisensi Offline (.tflowlic.json)</CardTitle>
              <CardDescription>
                Lampirkan file <code>.tflowlic.json</code> / <code>.json</code> atau tempel kode JSON lisensi Anda — 100% offline.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {!canManageLicense && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 flex items-start gap-2 text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Hanya akun dengan peran <strong>Owner</strong> yang dapat mengaktifkan atau mengganti lisensi offline.
                  </span>
                </div>
              )}

              {licenseFeedback && (
                <div
                  role={licenseFeedback.type === 'error' ? 'alert' : 'status'}
                  data-testid="license-feedback-banner"
                  className={`rounded-lg border p-3 flex items-start gap-2 ${
                    licenseFeedback.type === 'success'
                      ? 'border-[#20A88A] bg-[#DFF5EF]/70 dark:bg-[#123d35]/60 text-[#0f5c4b] dark:text-[#6ee7cb]'
                      : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200'
                  }`}
                >
                  {licenseFeedback.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  )}
                  <span className="break-words">{licenseFeedback.message}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleImportLicense(e)} className="space-y-3">
                {/* Drag-and-drop & File Picker Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (canManageLicense) setLicenseDragging(true);
                  }}
                  onDragLeave={() => setLicenseDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setLicenseDragging(false);
                    if (!canManageLicense) return;
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) void readLicenseFileObject(dropped);
                  }}
                  className={`rounded-xl border-2 border-dashed p-4 text-center transition ${
                    licenseDragging
                      ? 'border-[#20A88A] bg-[#DFF5EF]/50 dark:bg-[#123d35]/40'
                      : 'border-border bg-muted/30'
                  }`}
                >
                  <input
                    ref={licenseFileInputRef}
                    type="file"
                    accept=".json,.tflowlic,.txt,application/json,text/plain"
                    disabled={!canManageLicense}
                    data-testid="license-file-input"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void readLicenseFileObject(f);
                    }}
                  />
                  <FileUp className="h-6 w-6 mx-auto text-[#20A88A] mb-1.5" />
                  <p className="font-semibold text-foreground">
                    {licenseFileName
                      ? `File siap diverifikasi: ${licenseFileName}`
                      : 'Tarik file .tflowlic.json ke sini atau pilih dari perangkat'}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5 mb-2.5">
                    Mendukung file .tflowlic.json, .json, maupun .txt
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!canManageLicense}
                      onClick={() => licenseFileInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" /> Pilih File Lisensi
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canManageLicense}
                      onClick={() => void handlePasteLicenseClipboard()}
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" /> Tempel Clipboard
                    </Button>
                  </div>
                </div>

                {/* Direct JSON Paste Area */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <Label htmlFor="license-json-textarea" className="mb-0">
                      Atau Tempel Kode JSON Lisensi
                    </Label>
                    {licenseJsonInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setLicenseJsonInput('');
                          setLicenseFileName(null);
                          setLicenseFeedback(null);
                        }}
                        className="text-[11px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        Bersihkan
                      </button>
                    )}
                  </div>
                  <textarea
                    id="license-json-textarea"
                    data-testid="license-json-textarea"
                    rows={6}
                    disabled={!canManageLicense}
                    className="w-full rounded-lg border border-input bg-card p-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder='{"formatVersion": 1, "algorithm": "ECDSA-P256-SHA256", "payload": { ... }, "signatureBase64": "..."}'
                    value={licenseJsonInput}
                    onChange={(e) => {
                      setLicenseJsonInput(e.target.value);
                      setLicenseFeedback(null);
                    }}
                  />
                </div>

                {/* Instant JSON Structure & Device Binding Preview */}
                {licenseJsonInput.trim() && (
                  licenseDraftPreview ? (
                    <div className="rounded-lg border border-[#20A88A]/40 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-2.5 text-[11px] space-y-1">
                      <p className="font-bold text-foreground">
                        Pratinjau JSON Terbaca — {licenseDraftPreview.payload.license_id}
                      </p>
                      <p className="text-muted-foreground">
                        Pemegang: <strong>{licenseDraftPreview.payload.licensee_name}</strong> • Paket:{' '}
                        <strong className="uppercase">{licenseDraftPreview.payload.tier}</strong> • Berlaku:{' '}
                        {licenseDraftPreview.payload.expires_at
                          ? formatDate(licenseDraftPreview.payload.expires_at, tz)
                          : 'Selamanya'}
                      </p>
                      <p className="text-[#0f5c4b] dark:text-[#6ee7cb] font-medium">
                        {licenseDraftPreview.issuerPublicKey
                          ? '✓ Sertifikat Kunci Penerbit terlampir otomatis (siap verifikasi langsung tanpa Vendor Seal)'
                          : 'Format klasik (diverifikasi dengan kunci bawaan atau Public Key opsional)'}
                      </p>
                      {Array.isArray(licenseDraftPreview.payload.allowed_device_ids) &&
                        licenseDraftPreview.payload.allowed_device_ids.length > 0 && (
                          <p
                            className={
                              licenseStatus &&
                              licenseDraftPreview.payload.allowed_device_ids
                                .map((s) => s.toUpperCase())
                                .includes(licenseStatus.currentDeviceId.toUpperCase())
                                ? 'text-[#0f5c4b] dark:text-[#6ee7cb] font-semibold'
                                : 'text-red-600 dark:text-red-300 font-semibold'
                            }
                          >
                            {licenseStatus &&
                            licenseDraftPreview.payload.allowed_device_ids
                              .map((s) => s.toUpperCase())
                              .includes(licenseStatus.currentDeviceId.toUpperCase())
                              ? `✓ Cocok dengan ID Perangkat ini (${licenseStatus.currentDeviceId})`
                              : `✗ Terkunci untuk perangkat: ${licenseDraftPreview.payload.allowed_device_ids.join(', ')} (tidak cocok dengan perangkat ini)`}
                          </p>
                        )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                      Teks JSON belum terbaca lengkap. Pastikan seluruh blok JSON dari tanda &quot;&#123;&quot; hingga &quot;&#125;&quot; sudah tersalin.
                    </p>
                  )
                )}

                {!licenseStatus?.strictIssuerOnly && (
                  <details className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-[11px]">
                    <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">
                      Opsi Tambahan: Lampirkan Public Key Penerbit (khusus file lisensi format lama)
                    </summary>
                    <div className="mt-2 space-y-2">
                      <p className="text-muted-foreground">
                        Tidak perlu diisi untuk file baru dari <strong>License Generator Admin</strong>. Gunakan hanya jika Anda mengimpor file <code>.tflowlic.json</code> lama yang belum memiliki <code>issuerPublicKey</code>.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          type="file"
                          accept=".json,.jwk"
                          disabled={!canManageLicense}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              setManualPubKeyJson(String(reader.result ?? ''));
                              setManualPubKeyName(f.name);
                            };
                            reader.readAsText(f);
                          }}
                        />
                        {manualPubKeyName && (
                          <div className="flex items-center gap-2 text-[#0f5c4b] dark:text-[#6ee7cb]">
                            <span>Terlampir: <strong>{manualPubKeyName}</strong></span>
                            <button
                              type="button"
                              className="underline text-muted-foreground cursor-pointer"
                              onClick={() => {
                                setManualPubKeyJson('');
                                setManualPubKeyName(null);
                              }}
                            >
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </details>
                )}

                <Button
                  type="submit"
                  variant="accent"
                  className="w-full"
                  data-testid="btn-activate-license"
                  disabled={!canManageLicense || !licenseJsonInput.trim() || licenseSubmitting}
                >
                  <ShieldCheck className="h-4 w-4" />
                  {licenseSubmitting ? 'Memverifikasi & Mengaktifkan...' : 'Verifikasi & Aktifkan Lisensi'}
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
      ) : tab === 'sync' ? (
        <CloudSyncSettingsTab />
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
