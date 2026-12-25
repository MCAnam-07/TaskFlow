import { Plus, Shield, Users } from 'lucide-react';
import * as React from 'react';
import type { MemberWorkloadSummary } from '@/application/services/team.service';
import type { AuditLog, RoleCode } from '@/domain/entities/types';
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

export const TeamPage: React.FC = () => {
  const container = useAppStore((s) => s.container);
  const session = useAppStore((s) => s.session);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const bumpRevision = useAppStore((s) => s.bumpRevision);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const notify = useAppStore((s) => s.notify);
  const activeBusiness = useAppStore((s) => s.activeBusiness);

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
  const [roleCode, setRoleCode] = React.useState<RoleCode>('staff');
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');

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
        role_code: roleCode,
        username: username.trim() || undefined,
        password: password.trim() || undefined,
      });
      setModalOpen(false);
      setFullName('');
      setJobTitle('');
      setPhone('');
      setEmail('');
      setUsername('');
      setPassword('');
      bumpRevision();
      notify({ type: 'success', title: 'Anggota tim berhasil ditambahkan' });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Gagal menambah anggota',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manajemen Tim & Hak Akses"
        subtitle="Kelola anggota, beban kerja tugas, peran RBAC (diterapkan di domain layer), dan riwayat aktivitas."
        actions={
          canManage ? (
            <Button variant="accent" size="sm" onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Tambah Anggota
            </Button>
          ) : undefined
        }
      />

      <div className="flex gap-1.5 bg-card border border-border rounded-xl p-1.5 w-fit">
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
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              tab === t.key
                ? 'bg-[#16324F] text-white dark:bg-[#20A88A] dark:text-[#081822]'
                : 'text-muted-foreground hover:bg-muted'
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
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-[#16324F] text-white flex items-center justify-center font-bold text-sm">
                      {w.member.full_name.slice(0, 1).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-bold text-sm text-foreground">{w.member.full_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {w.member.job_title || 'Anggota'} • {w.member.phone || w.member.email || '-'}
                      </p>
                    </div>
                  </div>
                  <Badge variant={w.member.is_active ? 'teal' : 'neutral'}>
                    {w.member.is_active ? 'Aktif' : 'Nonaktif'}
                  </Badge>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center bg-muted/50 rounded-lg p-2.5 text-xs">
                  <div>
                    <p className="font-bold text-foreground">{w.openTasks}</p>
                    <p className="text-[11px] text-muted-foreground">Berjalan</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#20A88A]">{w.completedTasks}</p>
                    <p className="text-[11px] text-muted-foreground">Selesai</p>
                  </div>
                  <div>
                    <p className={`font-bold ${w.overdueTasks > 0 ? 'text-red-600' : 'text-foreground'}`}>
                      {w.overdueTasks}
                    </p>
                    <p className="text-[11px] text-muted-foreground">Terlambat</p>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Tingkat Penyelesaian</span>
                    <span className="font-bold">{w.completionRate}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-[#20A88A] rounded-full"
                      style={{ width: `${w.completionRate}%` }}
                    />
                  </div>
                </div>

                {canManage && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-border">
                    <Select
                      aria-label={`Role ${w.member.full_name}`}
                      value={w.member.role_code}
                      onChange={async (e) => {
                        const ctx = getAuthContext();
                        if (!container || !ctx) return;
                        try {
                          await container.team.updateMember(ctx, w.member.id, {
                            role_code: e.target.value as RoleCode,
                          });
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

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="Tambah Anggota Tim"
        description="Membuat profil anggota beserta akun login lokal pada perangkat ini."
      >
        <form onSubmit={(e) => void handleAddMember(e)} className="space-y-3">
          <div>
            <Label htmlFor="mem-name">Nama Lengkap *</Label>
            <Input id="mem-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="mem-phone">Kontak / WA</Label>
              <Input id="mem-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="mem-email">Email</Label>
              <Input id="mem-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
            <div>
              <Label htmlFor="mem-user">Username Login (Opsional)</Label>
              <Input id="mem-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="otomatis jika kosong" />
            </div>
            <div>
              <Label htmlFor="mem-pass">Password Awal (Opsional)</Label>
              <Input id="mem-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="default: TaskFlow123!" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>Batal</Button>
            <Button type="submit" variant="accent">
              <Users className="h-4 w-4" /> Simpan Anggota
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
