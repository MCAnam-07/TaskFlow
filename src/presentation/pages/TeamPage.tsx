import {
  Cloud,
  Copy,
  KeyRound,
  Link2,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Users,
} from 'lucide-react';
import * as React from 'react';
import type { CreatedTeamInvite } from '@/application/services/cloud-sync.service';
import type { MemberWorkloadSummary } from '@/application/services/team.service';
import type { AuditLog, BusinessMember, RoleCode } from '@/domain/entities/types';
import {
  hasPermission,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLE_PERMISSION_MATRIX,
} from '@/domain/permissions/rbac';
import { ErrorBanner, LoadingState, PageHeader } from '@/presentation/components/ui/feedback';
import {
  Badge,
  Button,
  Card,
  CardContent,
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

const ROLES: RoleCode[] = ['owner', 'administrator', 'supervisor', 'staff', 'viewer'];

function suggestMemberUsernameFromEmail(rawEmail: string): string {
  const local = rawEmail.trim().toLowerCase().split('@')[0] ?? '';
  return local
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 24);
}

export const TeamPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const cloudSyncStatus = useAppStore((s) => s.cloudSyncStatus);
  const openSettingsTab = useAppStore((s) => s.openSettingsTab);

  const [tab, setTab] = React.useState<'members' | 'roles' | 'activity'>('members');
  const [workloads, setWorkloads] = React.useState<MemberWorkloadSummary[]>([]);
  const [activities, setActivities] = React.useState<AuditLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [fullName, setFullName] = React.useState('');
  const [jobTitle, setJobTitle] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [emailNotifEnabled, setEmailNotifEnabled] = React.useState(true);
  const [roleCode, setRoleCode] = React.useState<RoleCode>('staff');
  const [username, setUsername] = React.useState('');
  const [usernameTouched, setUsernameTouched] = React.useState(false);
  const [password, setPassword] = React.useState('');

  // Quick edit email / contact modal for existing or legacy members
  const [editingMember, setEditingMember] = React.useState<BusinessMember | null>(null);
  const [editEmail, setEditEmail] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editEmailNotif, setEditEmailNotif] = React.useState(true);

  // Multi-device Online Invite Modal
  const [inviteLoadingId, setInviteLoadingId] = React.useState<string | null>(null);
  const [inviteExpiryHours, setInviteExpiryHours] = React.useState<number>(24);
  const [createdInvite, setCreatedInvite] = React.useState<CreatedTeamInvite | null>(null);

  const canManage = session ? hasPermission(session.role, 'team:manage') : false;
  const tz = activeBusiness?.timezone ?? 'Asia/Makassar';

  const loadData = React.useCallback(async () => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    setLoading(true);
    setError(null);
    try {
      const [wl, acts] = await Promise.all([
        container.team.getWorkloadSummaries(ctx),
        container.team.getActivityHistory(ctx, 60),
      ]);
      setWorkloads(wl);
      setActivities(acts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data tim.');
    } finally {
      setLoading(false);
    }
  }, [container, getAuthContext]);

  React.useEffect(() => {
    void loadData();
  }, [loadData, dataRevision]);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    try {
      await container.team.addMember(ctx, {
        full_name: fullName,
        job_title: jobTitle || 'Staf Operasional',
        phone,
        email,
        email_notifications_enabled: emailNotifEnabled,
        role_code: roleCode,
        username: username.trim() || undefined,
        password: password.trim() || undefined,
      });
      setModalOpen(false);
      setFullName('');
      setJobTitle('');
      setPhone('');
      setEmail('');
      setEmailNotifEnabled(true);
      setUsername('');
      setUsernameTouched(false);
      setPassword('');
      bumpRevision();
      notify({
        type: 'success',
        title: 'Anggota tim berhasil ditambahkan',
        description: cloudSyncStatus.bound
          ? 'Klik "Buat Kode Undangan Tim" pada kartu anggota agar mereka bisa gabung & memverifikasi emailnya.'
          : 'Email anggota tersimpan untuk login, verifikasi akun & notifikasi email gratis.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menambah anggota',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveMemberContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctx = getAuthContext();
    if (!container || !ctx || !editingMember) return;
    try {
      await container.team.updateMember(ctx, editingMember.id, {
        email: editEmail,
        phone: editPhone,
        email_notifications_enabled: editEmailNotif,
      });
      setEditingMember(null);
      bumpRevision();
      notify({
        type: 'success',
        title: 'Email & preferensi notifikasi anggota diperbarui',
        description: 'Jika alamat email diganti, anggota perlu melakukan verifikasi email ulang di menu Pengaturan.',
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal memperbarui email anggota',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreateDeviceInvite = async (memberId: string, customHours?: number) => {
    const ctx = getAuthContext();
    if (!container || !ctx) return;
    const hours = customHours ?? inviteExpiryHours;
    setInviteLoadingId(memberId);
    try {
      const inv = await container.cloudSync.createTeamInvite(ctx, memberId, { expiresHours: hours });
      setCreatedInvite(inv);
      notify({
        type: 'success',
        title: `Kode verifikasi untuk ${inv.memberName} dibuat`,
        description: `Kode: ${inv.inviteCode} • PIN 6 angka terpisah (berlaku ${hours} jam).`,
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal membuat undangan online',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setInviteLoadingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manajemen Tim & Hak Akses"
        subtitle="Kelola anggota, beban kerja tugas, peran RBAC, serta undangan perangkat tim online (Supabase) di bawah kendali Owner."
        actions={
          canManage ? (
            <Button variant="accent" size="sm" onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Tambah Anggota
            </Button>
          ) : undefined
        }
      />

      {canManage && !cloudSyncStatus.bound && (
        <div className="rounded-xl border border-[#20A88A]/40 bg-[#DFF5EF]/50 dark:bg-[#123d35]/40 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Cloud className="h-4 w-4 text-[#20A88A] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-foreground">
                Ingin anggota tim mengakses dari HP / Laptop masing-masing secara online?
              </p>
              <p className="text-muted-foreground">
                Aktifkan <strong>Sinkronisasi Online (Supabase)</strong> agar Owner bisa menerbitkan <strong>Kode Verifikasi + PIN 6 angka</strong> sesuai peran sambil tetap memegang kendali penuh data.
              </p>
            </div>
          </div>
          <Button size="sm" variant="accent" onClick={() => openSettingsTab('sync')}>
            <Cloud className="h-3.5 w-3.5" /> Atur di Pengaturan
          </Button>
        </div>
      )}

      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full bg-card border border-border rounded-xl p-1 w-fit shadow-[var(--shadow-card)]">
        {(
          [
            { key: 'members', label: 'Anggota & Beban Kerja' },
            { key: 'roles', label: 'Matriks Role & Izin' },
            { key: 'activity', label: 'Riwayat Aktivitas' },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === t.key
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading ? (
        <LoadingState message="Memuat anggota tim..." />
      ) : tab === 'members' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {workloads.map((w) => (
            <Card key={w.member.id}>
              <CardContent className="p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 rounded-lg bg-[#16324F] dark:bg-[#1F446B] text-white flex items-center justify-center font-bold text-sm shrink-0">
                      {w.member.full_name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-foreground truncate">{w.member.full_name}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {w.member.job_title || 'Anggota'} {w.member.phone ? `• ${w.member.phone}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground font-mono truncate max-w-[200px]">
                          <Mail className="h-3 w-3 text-[#137C66] dark:text-[#20A88A] shrink-0" />
                          {w.member.email || 'Belum ada email'}
                        </span>
                        {w.member.email ? (
                          <Badge
                            variant={w.emailVerifiedAt ? 'teal' : 'amber'}
                            className="text-[10px]"
                          >
                            {w.emailVerifiedAt ? 'Email Terverifikasi' : 'Belum Verifikasi'}
                          </Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]">
                            Wajib Isi Email
                          </Badge>
                        )}
                        {w.member.email && w.emailNotificationsEnabled && (
                          <Badge variant="neutral" className="text-[10px]">
                            Notif Email Aktif
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  <Badge variant={w.member.is_active ? 'teal' : 'neutral'} className="shrink-0">
                    {w.member.is_active ? 'Aktif' : 'Nonaktif'}
                  </Badge>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center bg-muted/50 rounded-lg p-2.5 text-xs tabular-nums">
                  <div>
                    <p className="font-bold text-foreground">{w.openTasks}</p>
                    <p className="text-[11px] text-muted-foreground">Berjalan</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#137C66] dark:text-[#20A88A]">{w.completedTasks}</p>
                    <p className="text-[11px] text-muted-foreground">Selesai</p>
                  </div>
                  <div>
                    <p className={`font-bold ${w.overdueTasks > 0 ? 'text-destructive' : 'text-foreground'}`}>
                      {w.overdueTasks}
                    </p>
                    <p className="text-[11px] text-muted-foreground">Terlambat</p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Tingkat Penyelesaian</span>
                    <span className="font-bold tabular-nums">{w.completionRate}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-[#137C66] dark:bg-[#20A88A] rounded-full transition-all duration-300"
                      style={{ width: `${w.completionRate}%` }}
                    />
                  </div>
                </div>

                {canManage && (
                  <div className="space-y-2 pt-2 border-t border-border">
                    <div className="flex items-center justify-between gap-3">
                      <Select
                        aria-label={`Role ${w.member.full_name}`}
                        value={w.member.role_code}
                        onChange={async (e) => {
                          const ctx = getAuthContext();
                          if (!container || !ctx) return;
                          const nextRole = e.target.value as RoleCode;
                          try {
                            await container.team.updateMember(ctx, w.member.id, {
                              role_code: nextRole,
                            });
                            void container.cloudSync
                              .syncMemberAccessChange(ctx, w.member.id, nextRole, w.member.is_active)
                              .catch(() => {});
                            bumpRevision();
                            notify({ type: 'success', title: 'Peran anggota diperbarui' });
                          } catch (err) {
                            notify({
                              type: 'error',
                              title: 'Tidak dapat mengubah peran',
                              description: err instanceof Error ? err.message : undefined,
                            });
                          }
                        }}
                        className="h-8 text-xs max-w-[180px]"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </Select>

                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Aktif</span>
                        <Switch
                          checked={w.member.is_active}
                          ariaLabel={`Aktifkan ${w.member.full_name}`}
                          onCheckedChange={async (checked) => {
                            const ctx = getAuthContext();
                            if (!container || !ctx) return;
                            try {
                              await container.team.updateMember(ctx, w.member.id, { is_active: checked });
                              void container.cloudSync
                                .syncMemberAccessChange(ctx, w.member.id, w.member.role_code, checked)
                                .catch(() => {});
                              bumpRevision();
                            } catch (err) {
                              notify({
                                type: 'error',
                                title: 'Gagal mengubah status',
                                description: err instanceof Error ? err.message : undefined,
                              });
                            }
                          }}
                        />
                      </div>
                    </div>

                    {w.member.is_active && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`btn-edit-member-email-${w.member.id}`}
                          onClick={() => {
                            setEditingMember(w.member);
                            setEditEmail(w.member.email || '');
                            setEditPhone(w.member.phone || '');
                            setEditEmailNotif(w.emailNotificationsEnabled);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit Email
                        </Button>
                        <Button
                          size="sm"
                          variant={cloudSyncStatus.bound ? 'secondary' : 'outline'}
                          data-testid={`btn-invite-member-${w.member.id}`}
                          disabled={inviteLoadingId === w.member.id}
                          onClick={() => {
                            if (!cloudSyncStatus.bound) {
                              openSettingsTab('sync');
                              notify({
                                type: 'info',
                                title: 'Aktifkan Sinkronisasi Online dulu',
                                description:
                                  'Aktifkan Ruang Kerja Online (Supabase) di halaman ini untuk membuat Kode Verifikasi Undangan Tim.',
                              });
                              return;
                            }
                            void handleCreateDeviceInvite(w.member.id);
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          {inviteLoadingId === w.member.id
                            ? 'Membuat Kode...'
                            : 'Buat Kode Undangan Tim'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : tab === 'roles' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {ROLES.map((r) => (
            <Card key={r}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Shield className="h-4 w-4 text-[#20A88A]" /> {ROLE_LABELS[r]}
                </CardTitle>
                <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</p>
              </CardHeader>
              <CardContent>
                <p className="text-xs font-bold mb-2">
                  Izin Domain ({ROLE_PERMISSION_MATRIX[r].length}):
                </p>
                <div className="flex flex-wrap gap-1 max-h-40 overflow-y-auto">
                  {ROLE_PERMISSION_MATRIX[r].map((perm) => (
                    <Badge key={perm} variant="neutral" className="text-[10px]">
                      {perm}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            {activities.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-6">Belum ada aktivitas tim.</p>
            ) : (
              activities.map((a) => (
                <div key={a.id} className="border-b border-border pb-2.5 last:border-0 text-xs flex justify-between gap-2">
                  <div>
                    <span className="font-bold text-foreground">{a.actor_name}</span>{' '}
                    <Badge variant="neutral" className="mx-1">{a.module}</Badge>
                    <p className="text-muted-foreground mt-0.5">{a.summary}</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0">
                    {formatDateTime(a.created_at, tz)}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Add Member Modal (Mandatory Email + Free Email Notifications + Verification Parity with Owner) */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="Tambah Anggota Tim"
        description="Email anggota wajib diisi agar anggota dapat memverifikasi akun seperti Owner, memulihkan password, dan menerima notifikasi tugas gratis via email."
      >
        <form onSubmit={(e) => void handleAddMember(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="mem-name">Nama Lengkap *</Label>
              <Input id="mem-name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Siti Rahma" required />
            </div>
            <div>
              <Label htmlFor="mem-email">Email Anggota *</Label>
              <Input
                id="mem-email"
                data-testid="input-member-email"
                type="email"
                value={email}
                onChange={(e) => {
                  const val = e.target.value;
                  setEmail(val);
                  if (!usernameTouched) {
                    const suggested = suggestMemberUsernameFromEmail(val);
                    if (suggested) setUsername(suggested);
                  }
                }}
                placeholder="staf@usahaanda.id"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="mem-job">Jabatan</Label>
              <Input id="mem-job" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="Kasir / Gudang / Admin" />
            </div>
            <div>
              <Label htmlFor="mem-role">Role Hak Akses</Label>
              <Select id="mem-role" value={roleCode} onChange={(e) => setRoleCode(e.target.value as RoleCode)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="mem-phone">Kontak / WA</Label>
            <Input id="mem-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0812xxxxxxxx" />
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-[#20A88A]/30 bg-[#DFF5EF]/40 dark:bg-[#123d35]/30 p-2.5 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              data-testid="checkbox-member-email-notif"
              checked={emailNotifEnabled}
              onChange={(e) => setEmailNotifEnabled(e.target.checked)}
              className="mt-0.5"
            />
            <span className="text-foreground leading-snug">
              <strong>Aktifkan notifikasi tugas &amp; pesan lewat email (Gratis Rp 0)</strong> — terkirim otomatis setelah anggota memverifikasi emailnya (seperti Owner).
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
            <div>
              <Label htmlFor="mem-user">Username Login (Opsional)</Label>
              <Input
                id="mem-user"
                value={username}
                onChange={(e) => {
                  setUsernameTouched(true);
                  setUsername(e.target.value);
                }}
                placeholder="otomatis dari email"
              />
            </div>
            <div>
              <Label htmlFor="mem-pass">Password Awal (Opsional)</Label>
              <Input id="mem-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="default: TaskFlow123!" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent" data-testid="btn-save-member">
              <Users className="h-4 w-4" /> Simpan Anggota
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Existing Member Email & Notification Preference Modal */}
      <Modal
        open={Boolean(editingMember)}
        onOpenChange={(open) => {
          if (!open) setEditingMember(null);
        }}
        title={editingMember ? `Edit Email — ${editingMember.full_name}` : 'Edit Email Anggota'}
        description="Perbarui email aktif anggota agar bisa memverifikasi akun (OTP/tautan gratis) & menerima notifikasi pesan via email."
      >
        {editingMember && (
          <form onSubmit={(e) => void handleSaveMemberContact(e)} className="space-y-3 text-xs">
            <div>
              <Label htmlFor="edit-mem-email">Email Anggota *</Label>
              <Input
                id="edit-mem-email"
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                placeholder="staf@usahaanda.id"
                required
              />
            </div>
            <div>
              <Label htmlFor="edit-mem-phone">Kontak / WA</Label>
              <Input
                id="edit-mem-phone"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="0812xxxxxxxx"
              />
            </div>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 cursor-pointer">
              <span className="font-semibold text-foreground">Notifikasi Pesan &amp; Tugas via Email (Gratis)</span>
              <Switch
                checked={editEmailNotif}
                ariaLabel="Aktifkan notifikasi email anggota"
                onCheckedChange={setEditEmailNotif}
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditingMember(null)}>
                Batal
              </Button>
              <Button type="submit" variant="accent">
                Simpan Perubahan
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Created Multi-Device Invite Modal (Kode Verifikasi + PIN 6 Angka) */}
      <Modal
        open={Boolean(createdInvite)}
        onOpenChange={(open) => {
          if (!open) setCreatedInvite(null);
        }}
        title={
          createdInvite
            ? `Kode Verifikasi Undangan — ${createdInvite.memberName}`
            : 'Kode Verifikasi Undangan'
        }
        description="Bagikan Kode Undangan + PIN Verifikasi 6 angka ke anggota. Untuk keamanan maksimal, kirim PIN lewat pesan terpisah atau sebutkan langsung."
      >
        {createdInvite && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg bg-[#DFF5EF]/60 dark:bg-[#123d35]/50 p-3">
              <div>
                <p className="font-bold text-foreground">{createdInvite.memberName}</p>
                {createdInvite.memberEmail && (
                  <p className="text-[11px] font-mono text-muted-foreground">
                    {createdInvite.memberEmail}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Berlaku {createdInvite.expiresHours} jam • Kedaluwarsa:{' '}
                  {formatDateTime(createdInvite.expiresAt, tz)}
                </p>
              </div>
              <Badge variant="teal">{ROLE_LABELS[createdInvite.role]}</Badge>
            </div>

            {/* Primary Verification Code + 6-Digit PIN Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-border bg-card p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    1. Kode Undangan
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdInvite.inviteCode);
                      notify({ type: 'success', title: 'Kode undangan disalin!' });
                    }}
                  >
                    <Copy className="h-3 w-3" /> Salin
                  </Button>
                </div>
                <p
                  data-testid="invite-short-code"
                  className="font-mono text-xl font-extrabold tracking-widest text-[#16324F] dark:text-[#DFF5EF] select-all"
                >
                  {createdInvite.inviteCode}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  8 karakter ringkas, sekali pakai
                </p>
              </div>

              <div className="rounded-xl border border-[#20A88A]/50 bg-[#DFF5EF]/40 dark:bg-[#123d35]/40 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#102D46] dark:text-[#DFF5EF]">
                    2. PIN Verifikasi 6 Angka
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdInvite.verificationPin);
                      notify({ type: 'success', title: 'PIN verifikasi disalin!' });
                    }}
                  >
                    <Copy className="h-3 w-3" /> Salin PIN
                  </Button>
                </div>
                <p
                  data-testid="invite-verification-pin"
                  className="font-mono text-xl font-extrabold tracking-[0.2em] text-[#20A88A] select-all"
                >
                  {createdInvite.verificationPinFormatted}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  Tidak ada di URL • Hanya ditampilkan sekali ini
                </p>
              </div>
            </div>

            {/* Defense-in-depth Security Explanation */}
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
              <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
              <p>
                <strong>Pertahanan Data:</strong> PIN 6 angka disimpan ter-hash (SHA-256) di server dan{' '}
                <strong>tidak pernah disisipkan ke tautan</strong>. Jika salah PIN 5 kali, kode langsung dikunci
                permanen di database Supabase.
              </p>
            </div>

            {/* Expiry selector + Regenerate button */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-2.5">
              <div className="flex items-center gap-2">
                <Label htmlFor="invite-expiry-select" className="mb-0 text-[11px] whitespace-nowrap">
                  Masa Berlaku:
                </Label>
                <Select
                  id="invite-expiry-select"
                  value={String(inviteExpiryHours)}
                  onChange={(e) => setInviteExpiryHours(Number(e.target.value))}
                  className="h-8 text-xs w-auto"
                >
                  <option value="1">1 Jam (Paling Ketat)</option>
                  <option value="24">24 Jam (Disarankan)</option>
                  <option value="72">72 Jam (3 Hari)</option>
                </Select>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={inviteLoadingId === createdInvite.memberId}
                onClick={() =>
                  void handleCreateDeviceInvite(createdInvite.memberId, inviteExpiryHours)
                }
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${inviteLoadingId === createdInvite.memberId ? 'animate-spin' : ''}`}
                />
                Buat Kode Baru
              </Button>
            </div>

            {createdInvite.joinUrl && (
              <div>
                <Label className="flex items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5 text-[#20A88A]" /> Tautan Gabung 1-Klik (Tanpa PIN)
                </Label>
                <div className="flex gap-2">
                  <Input readOnly value={createdInvite.joinUrl} className="font-mono text-[11px]" />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdInvite.joinUrl);
                      notify({ type: 'success', title: 'Tautan gabung disalin!' });
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin
                  </Button>
                </div>
              </div>
            )}

            {/* Share Buttons: Free Mailto (No PIN) + WhatsApp */}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              {createdInvite.mailtoUrl && (
                <a
                  href={createdInvite.mailtoUrl}
                  data-testid="link-invite-mailto"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted transition"
                >
                  <Mail className="h-3.5 w-3.5 text-[#20A88A]" /> Kirim Email (Gratis, Tanpa PIN)
                </a>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(createdInvite.whatsappMessageWithPin);
                  notify({
                    type: 'success',
                    title: 'Pesan WA (+ PIN) disalin!',
                    description: 'Pastikan hanya dikirim ke chat pribadi anggota yang bersangkutan.',
                  });
                }}
              >
                <Copy className="h-3.5 w-3.5" /> Salin WA (+ PIN)
              </Button>
              <Button
                type="button"
                variant="accent"
                onClick={async () => {
                  await navigator.clipboard.writeText(createdInvite.whatsappMessage);
                  notify({
                    type: 'success',
                    title: 'Pesan WA (Tanpa PIN) disalin!',
                    description: `Kirim PIN ${createdInvite.verificationPinFormatted} lewat pesan terpisah atau telepon.`,
                  });
                }}
              >
                <Copy className="h-3.5 w-3.5" /> Salin WA (Tanpa PIN — Paling Aman)
              </Button>
            </div>

            {/* Collapsible Legacy/BYO TFJOIN Token */}
            <details className="rounded-lg border border-border p-2.5 text-[11px]">
              <summary className="cursor-pointer font-semibold text-muted-foreground select-none">
                Opsi Lanjutan: Token Cadangan Lengkap (TFJOIN — Tanpa PIN)
              </summary>
              <div className="mt-2 space-y-2">
                <p className="text-[11px] text-muted-foreground">
                  Berguna bila perangkat staf memakai server Supabase kustom (BYO) tanpa env Vercel. Anggota tetap wajib memasukkan PIN 6 angka di atas.
                </p>
                <textarea
                  readOnly
                  rows={2}
                  value={createdInvite.inviteToken}
                  className="w-full rounded-lg border border-input bg-muted/40 p-2 font-mono text-[10px]"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard.writeText(createdInvite.inviteToken);
                      notify({ type: 'success', title: 'Token cadangan TFJOIN disalin!' });
                    }}
                  >
                    <Copy className="h-3 w-3" /> Salin Token TFJOIN
                  </Button>
                </div>
              </div>
            </details>
          </div>
        )}
      </Modal>
    </div>
  );
};
