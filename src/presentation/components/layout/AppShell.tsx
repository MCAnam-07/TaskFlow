import {
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckSquare,
  Cloud,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Package,
  RefreshCw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sun,
  Users,
  UserSquare2,
  Wallet,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import * as React from 'react';
import { getAccessibleNavItems, ROLE_LABELS, type NavRouteKey } from '@/domain/permissions/rbac';
import { cn } from '@/presentation/lib/utils';
import { useAppStore } from '@/presentation/store/app-store';
import { Badge, Button, Input, Modal } from '../ui/primitives';

const NAV_ICONS: Record<NavRouteKey, React.FC<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  productivity: CheckSquare,
  projects: FolderKanban,
  calendar: Calendar,
  team: Users,
  automation: Zap,
  documents: BookOpen,
  customers: UserSquare2,
  sales: ShoppingBag,
  inventory: Package,
  procurement: ShoppingCart,
  finance: Wallet,
  reports: BarChart3,
  settings: Settings,
};

const GROUP_LABELS: Record<string, string> = {
  utama: 'Utama',
  produktivitas: 'Produktivitas & Otomatisasi',
  operasional: 'Operasional Usaha',
  sistem: 'Laporan & Sistem',
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const session = useAppStore((s) => s.session);
  const activeBusiness = useAppStore((s) => s.activeBusiness);
  const userBusinesses = useAppStore((s) => s.userBusinesses);
  const activeRoute = useAppStore((s) => s.activeRoute);
  const theme = useAppStore((s) => s.theme);
  const isOnline = useAppStore((s) => s.isOnline);
  const cloudSyncStatus = useAppStore((s) => s.cloudSyncStatus);
  const triggerCloudSync = useAppStore((s) => s.triggerCloudSync);
  const setRoute = useAppStore((s) => s.setRoute);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const switchBusiness = useAppStore((s) => s.switchBusiness);
  const lockSessionPin = useAppStore((s) => s.lockSessionPin);
  const unlockSessionPin = useAppStore((s) => s.unlockSessionPin);
  const logout = useAppStore((s) => s.logout);
  const notify = useAppStore((s) => s.notify);

  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [pinInput, setPinInput] = React.useState('');
  const [pinError, setPinError] = React.useState('');

  if (!session) return null;

  const navItems = getAccessibleNavItems(session.role);
  const groups = ['utama', 'produktivitas', 'operasional', 'sistem'] as const;

  const mobileBottomKeys: NavRouteKey[] = ['dashboard', 'productivity', 'projects', 'sales'];
  const mobileBottomItems = mobileBottomKeys
    .map((k) => navItems.find((i) => i.key === k))
    .filter((i): i is NonNullable<typeof i> => Boolean(i));

  const handleSelectNav = (key: NavRouteKey) => {
    setRoute(key);
    setMobileMenuOpen(false);
  };

  const handleLockPin = async () => {
    try {
      await lockSessionPin();
    } catch (err) {
      notify({
        type: 'info',
        title: 'PIN belum aktif',
        description: err instanceof Error ? err.message : 'Aktifkan PIN di menu Pengaturan.',
      });
    }
  };

  const handleUnlockPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    try {
      await unlockSessionPin(pinInput);
      setPinInput('');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'PIN salah');
    }
  };

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#102D46] text-slate-100 border-r border-white/10 sticky top-0 h-screen"
      >
        <div className="px-4 py-4 border-b border-white/10 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-[#20A88A] flex items-center justify-center text-[#081822] font-extrabold text-sm tracking-tight shrink-0 shadow-xs">
            TF
          </div>
          <div className="min-w-0">
            <p className="font-bold text-sm tracking-[-0.015em] text-white truncate">TaskFlow UMKM</p>
            <p className="text-[11px] text-[#DFF5EF]/75 truncate">Offline-First Workspace</p>
          </div>
        </div>

        {/* Multi-Business Switcher */}
        <div className="px-3.5 py-3 border-b border-white/10">
          <label className="text-[10px] uppercase tracking-wider font-semibold text-slate-300/75 flex items-center gap-1.5 mb-1.5">
            <Building2 className="h-3 w-3 text-[#20A88A]" /> Usaha Aktif
          </label>
          <select
            aria-label="Pilih usaha aktif"
            value={activeBusiness?.id ?? ''}
            onChange={(e) => void switchBusiness(e.target.value)}
            className="w-full rounded-lg bg-[#16324F] border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:border-white/30 focus:outline-none focus:ring-2 focus:ring-[#20A88A]"
          >
            {userBusinesses.map((b) => (
              <option key={b.id} value={b.id} className="bg-[#102D46] text-white">
                {b.name}
              </option>
            ))}
          </select>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {groups.map((grp) => {
            const items = navItems.filter((i) => i.group === grp);
            if (items.length === 0) return null;
            return (
              <div key={grp}>
                <p className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400/90">
                  {GROUP_LABELS[grp]}
                </p>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = NAV_ICONS[item.key];
                    const active = activeRoute === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-testid={`nav-${item.key}`}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => handleSelectNav(item.key)}
                        className={cn(
                          'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-left',
                          active
                            ? 'bg-[#20A88A] text-[#081822] shadow-xs'
                            : 'text-slate-200/90 hover:bg-white/[0.08] hover:text-white',
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User footer */}
        <div className="p-3.5 border-t border-white/10 bg-[#0B2236]">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="h-8 w-8 rounded-lg bg-[#16324F] border border-white/15 text-[#DFF5EF] flex items-center justify-center text-xs font-bold shrink-0">
                {session.actorName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">{session.actorName}</p>
                <p className="text-[11px] text-[#DFF5EF]/75 truncate">{ROLE_LABELS[session.role]}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              title="Keluar"
              aria-label="Keluar dari akun"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-card/95 backdrop-blur-md border-b border-border px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden h-9 w-9 -ml-1.5 inline-flex items-center justify-center rounded-lg text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="font-bold text-sm tracking-[-0.01em] text-foreground truncate">
                  {activeBusiness?.name ?? 'TaskFlow UMKM'}
                </span>
                <Badge variant={isOnline ? 'teal' : 'amber'} className="hidden sm:inline-flex">
                  {isOnline ? (
                    cloudSyncStatus.bound ? (
                      <>
                        <Cloud className="h-3 w-3" /> Cloud Sync Aktif
                      </>
                    ) : (
                      <>
                        <Wifi className="h-3 w-3" /> Lokal Siap
                      </>
                    )
                  ) : (
                    <>
                      <WifiOff className="h-3 w-3" /> Mode Offline
                    </>
                  )}
                </Badge>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5">
            {!isOnline && (
              <Badge variant="amber" className="sm:hidden">
                <WifiOff className="h-3 w-3" /> Offline
              </Badge>
            )}
            {cloudSyncStatus.bound && (
              <Button
                size="icon"
                variant="ghost"
                data-testid="btn-header-sync"
                aria-label="Sinkronkan data dengan Supabase"
                title={cloudSyncStatus.syncing ? 'Menyinkronkan...' : 'Sinkronkan sekarang (Supabase)'}
                disabled={cloudSyncStatus.syncing || !isOnline}
                onClick={() => void triggerCloudSync(false)}
              >
                <RefreshCw className={cn('h-4 w-4 text-[#137C66] dark:text-[#20A88A]', cloudSyncStatus.syncing && 'animate-spin')} />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label="Kunci layar dengan PIN"
              title="Kunci dengan PIN"
              onClick={() => void handleLockPin()}
            >
              <Lock className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Ganti tema terang/gelap"
              title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-[#F4B942]" /> : <Moon className="h-4 w-4" />}
            </Button>
            <span className="hidden sm:block h-4 w-px bg-border mx-1" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setRoute('settings')}
              className="hidden sm:flex items-center gap-2 rounded-lg border border-border/80 bg-muted/50 px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              <span className="h-5 w-5 rounded-md bg-[#16324F] dark:bg-[#20A88A] text-white dark:text-[#081822] flex items-center justify-center text-[10px] font-bold shrink-0">
                {session.actorName.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[128px] truncate">{session.actorName}</span>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 p-4 lg:p-6 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>

        {/* Android / Mobile Bottom Navigation */}
        <nav
          aria-label="Navigasi bawah mobile"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-card/95 backdrop-blur-md border-t border-border grid grid-cols-5 px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
        >
          {mobileBottomItems.map((item) => {
            const Icon = NAV_ICONS[item.key];
            const active = activeRoute === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectNav(item.key)}
                className={cn(
                  'min-h-[46px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors cursor-pointer',
                  active ? 'text-[#137C66] dark:text-[#20A88A]' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex items-center justify-center rounded-full px-3 py-0.5 transition-colors',
                    active && 'bg-[#DFF5EF] dark:bg-[#123D35]',
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span className="truncate max-w-[68px] leading-tight">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="min-h-[46px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <span className="flex items-center justify-center rounded-full px-3 py-0.5">
              <Menu className="h-[18px] w-[18px]" />
            </span>
            <span className="leading-tight">Lainnya</span>
          </button>
        </nav>
      </div>

      {/* Mobile Full Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="tf-animate-fade fixed inset-0 bg-[#0B1D2E]/60 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="tf-animate-drawer relative z-10 w-72 max-w-[85vw] bg-[#102D46] text-white h-full flex flex-col shadow-2xl">
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-lg bg-[#20A88A] text-[#081822] flex items-center justify-center font-extrabold text-sm">
                  TF
                </div>
                <div>
                  <p className="text-sm font-bold tracking-tight">TaskFlow UMKM</p>
                  <p className="text-[11px] text-[#DFF5EF]/80">{ROLE_LABELS[session.role]}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup menu"
                onClick={() => setMobileMenuOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-3 border-b border-white/10">
              <select
                aria-label="Ganti usaha aktif"
                value={activeBusiness?.id ?? ''}
                onChange={(e) => {
                  void switchBusiness(e.target.value);
                  setMobileMenuOpen(false);
                }}
                className="w-full rounded-lg bg-[#16324F] border border-white/15 px-2.5 py-2 text-xs font-semibold text-white"
              >
                {userBusinesses.map((b) => (
                  <option key={b.id} value={b.id} className="bg-[#102D46] text-white">
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {groups.map((grp) => {
                const items = navItems.filter((i) => i.group === grp);
                if (items.length === 0) return null;
                return (
                  <div key={grp}>
                    <p className="px-3 mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {GROUP_LABELS[grp]}
                    </p>
                    <div className="space-y-0.5">
                      {items.map((item) => {
                        const Icon = NAV_ICONS[item.key];
                        const active = activeRoute === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => handleSelectNav(item.key)}
                            className={cn(
                              'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors cursor-pointer text-left',
                              active ? 'bg-[#20A88A] text-[#081822]' : 'text-slate-100 hover:bg-white/10',
                            )}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/10">
              <Button
                variant="outline"
                className="w-full bg-white/10 border-white/15 text-white hover:bg-white/20"
                onClick={() => void logout()}
              >
                <LogOut className="h-4 w-4" /> Keluar Akun
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* PIN Lock Screen Overlay */}
      <Modal
        open={session.pinLocked}
        onOpenChange={() => {}}
        title="TaskFlow UMKM Terkunci"
        description={`Masukkan PIN untuk membuka sesi ${session.actorName}`}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={(e) => void handleUnlockPin(e)} className="space-y-4">
          <Input
            type="password"
            inputMode="numeric"
            placeholder="Masukkan 4–6 digit PIN"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            autoFocus
          />
          {pinError && <p className="text-xs text-red-600 font-medium">{pinError}</p>}
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              Buka Kunci
            </Button>
            <Button type="button" variant="outline" onClick={() => void logout()}>
              Keluar
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
