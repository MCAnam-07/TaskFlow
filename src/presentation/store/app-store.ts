import { create } from 'zustand';
import { getAppContainer, type AppContainer } from '@/app/container';
import type { ActiveSession } from '@/application/services/auth.service';
import type { Business, BusinessSettings } from '@/domain/entities/types';
import { AuthError } from '@/domain/errors/domain-errors';
import type { AuthContext, NavRouteKey } from '@/domain/permissions/rbac';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export interface CloudSyncUiState {
  configured: boolean;
  bound: boolean;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export type SettingsTabId = 'business' | 'sync' | 'notifications' | 'security' | 'backup' | 'license' | 'audit';

interface AppStoreState {
  container: AppContainer | null;
  initialized: boolean;
  initError: string | null;
  hasUsers: boolean;
  session: ActiveSession | null;
  activeBusiness: Business | null;
  userBusinesses: Business[];
  businessSettings: BusinessSettings | null;
  activeRoute: NavRouteKey;
  preferredSettingsTab: SettingsTabId | null;
  theme: 'light' | 'dark';
  isOnline: boolean;
  dataRevision: number;
  toasts: ToastMessage[];
  cloudSyncStatus: CloudSyncUiState;

  bootstrap: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  refreshCloudSyncStatus: () => Promise<void>;
  triggerCloudSync: (silent?: boolean) => Promise<void>;
  setRoute: (route: NavRouteKey) => void;
  openSettingsTab: (tab: SettingsTabId) => void;
  consumePreferredSettingsTab: () => void;
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setOnline: (online: boolean) => void;
  bumpRevision: () => void;
  notify: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  getAuthContext: () => AuthContext | null;
  switchBusiness: (businessId: string) => Promise<void>;
  lockSessionPin: () => Promise<void>;
  unlockSessionPin: (pin: string) => Promise<void>;
  logout: () => Promise<void>;
}

const DEFAULT_CLOUD_SYNC_STATE: CloudSyncUiState = {
  configured: false,
  bound: false,
  syncing: false,
  lastSyncedAt: null,
  lastError: null,
};

function applyThemeClass(theme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

async function readCloudSyncState(
  container: AppContainer,
  businessId: string | null,
): Promise<CloudSyncUiState> {
  try {
    const cfg = await container.cloudSync.getConfig();
    const binding = businessId ? await container.cloudSync.getWorkspaceBinding(businessId) : null;
    return {
      configured: Boolean(cfg.supabaseUrl && cfg.supabaseKey),
      bound: Boolean(binding && !binding.isRevoked),
      syncing: false,
      lastSyncedAt: binding?.lastSyncedAt ?? null,
      lastError: null,
    };
  } catch {
    return DEFAULT_CLOUD_SYNC_STATE;
  }
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  container: null,
  initialized: false,
  initError: null,
  hasUsers: false,
  session: null,
  activeBusiness: null,
  userBusinesses: [],
  businessSettings: null,
  activeRoute: 'dashboard',
  preferredSettingsTab: null,
  theme: 'light',
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  dataRevision: 0,
  toasts: [],
  cloudSyncStatus: DEFAULT_CLOUD_SYNC_STATE,

  bootstrap: async () => {
    try {
      const container = await getAppContainer();
      const [hasUsers, session, savedTheme] = await Promise.all([
        container.auth.hasAnyUsers(),
        container.auth.getCurrentSession(),
        container.platform.getPreference('taskflow_theme'),
      ]);

      const theme: 'light' | 'dark' = savedTheme === 'dark' ? 'dark' : 'light';
      applyThemeClass(theme);

      let activeBusiness: Business | null = null;
      let userBusinesses: Business[] = [];
      let businessSettings: BusinessSettings | null = null;

      if (session) {
        userBusinesses = await container.business.listUserBusinesses(session.userId);
        activeBusiness =
          userBusinesses.find((b) => b.id === session.businessId) ?? userBusinesses[0] ?? null;
        if (activeBusiness) {
          businessSettings = await container.auth.getBusinessSettings(activeBusiness.id);
        }
        // Trigger foreground local scheduler checks safely on open
        const ctx = container.auth.toAuthContext(session);
        void container.automation.runScheduledChecks(ctx).catch(() => {});
      }

      const cloudSyncStatus = await readCloudSyncState(container, activeBusiness?.id ?? null);

      set({
        container,
        initialized: true,
        initError: null,
        hasUsers,
        session,
        activeBusiness,
        userBusinesses,
        businessSettings,
        theme,
        cloudSyncStatus,
      });

      if (session && cloudSyncStatus.bound && get().isOnline) {
        void get().triggerCloudSync(true);
      }
    } catch (err) {
      set({
        initialized: true,
        initError: err instanceof Error ? err.message : 'Gagal menginisialisasi database lokal.',
      });
    }
  },

  refreshWorkspace: async () => {
    const { container } = get();
    if (!container) return;
    const [hasUsers, session] = await Promise.all([
      container.auth.hasAnyUsers(),
      container.auth.getCurrentSession(),
    ]);
    let activeBusiness: Business | null = null;
    let userBusinesses: Business[] = [];
    let businessSettings: BusinessSettings | null = null;

    if (session) {
      userBusinesses = await container.business.listUserBusinesses(session.userId);
      activeBusiness =
        userBusinesses.find((b) => b.id === session.businessId) ?? userBusinesses[0] ?? null;
      if (activeBusiness) {
        businessSettings = await container.auth.getBusinessSettings(activeBusiness.id);
      }
    }

    const cloudSyncStatus = await readCloudSyncState(container, activeBusiness?.id ?? null);

    set((s) => ({
      hasUsers,
      session,
      activeBusiness,
      userBusinesses,
      businessSettings,
      cloudSyncStatus,
      dataRevision: s.dataRevision + 1,
    }));
  },

  refreshCloudSyncStatus: async () => {
    const { container, activeBusiness } = get();
    if (!container) return;
    const cloudSyncStatus = await readCloudSyncState(container, activeBusiness?.id ?? null);
    set({ cloudSyncStatus });
  },

  triggerCloudSync: async (silent = false) => {
    const { container, session, activeBusiness, isOnline, cloudSyncStatus } = get();
    if (!container || !session || !activeBusiness) return;
    if (!isOnline) {
      if (!silent) {
        get().notify({
          type: 'info',
          title: 'Sedang Offline',
          description: 'Perubahan tersimpan lokal dan akan otomatis disinkronkan saat online.',
        });
      }
      return;
    }
    if (cloudSyncStatus.syncing) return;

    const binding = await container.cloudSync.getWorkspaceBinding(activeBusiness.id);
    if (!binding || binding.isRevoked) {
      if (!silent) {
        get().notify({
          type: 'info',
          title: 'Sinkronisasi Online belum aktif',
          description: 'Aktifkan di Pengaturan → Sinkronisasi Online (Supabase).',
        });
      }
      return;
    }

    set((s) => ({ cloudSyncStatus: { ...s.cloudSyncStatus, syncing: true, lastError: null } }));
    try {
      const ctx = container.auth.toAuthContext(session);
      const res = await container.cloudSync.syncNow(ctx);
      set((s) => ({
        cloudSyncStatus: {
          ...s.cloudSyncStatus,
          configured: true,
          bound: true,
          syncing: false,
          lastSyncedAt: res.syncedAt,
          lastError: null,
        },
      }));

      if (res.pulledCount > 0 || res.roleChanged) {
        await get().refreshWorkspace();
        if (res.pulledCount > 0) {
          void container.notifications.resyncAllUpcomingAlarms(ctx).catch(() => {});
        }
      }

      if (!silent) {
        get().notify({
          type: 'success',
          title: 'Sinkronisasi Supabase selesai',
          description: `Tarik ${res.pulledCount} data, kirim ${res.pushedCount} perubahan.`,
        });
      } else if (res.roleChanged) {
        get().notify({
          type: 'info',
          title: 'Hak akses diperbarui oleh Owner',
          description: `Peran Anda kini: ${res.serverRole.toUpperCase()}.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi dengan Supabase.';
      if (err instanceof AuthError) {
        set({
          session: null,
          activeBusiness: null,
          userBusinesses: [],
          businessSettings: null,
          cloudSyncStatus: DEFAULT_CLOUD_SYNC_STATE,
        });
        get().notify({
          type: 'error',
          title: 'Akses Perangkat Dicabut Owner',
          description: msg,
        });
        return;
      }
      set((s) => ({
        cloudSyncStatus: { ...s.cloudSyncStatus, syncing: false, lastError: msg },
      }));
      if (!silent) {
        get().notify({ type: 'error', title: 'Sinkronisasi Gagal', description: msg });
      }
    }
  },

  setRoute: (route) => set({ activeRoute: route }),
  openSettingsTab: (tab) => set({ activeRoute: 'settings', preferredSettingsTab: tab }),
  consumePreferredSettingsTab: () => set({ preferredSettingsTab: null }),

  setTheme: (theme) => {
    applyThemeClass(theme);
    const { container } = get();
    if (container) {
      void container.platform.setPreference('taskflow_theme', theme);
    }
    set({ theme });
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },

  setOnline: (online) => set({ isOnline: online }),

  bumpRevision: () => set((s) => ({ dataRevision: s.dataRevision + 1 })),

  notify: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  getAuthContext: () => {
    const { container, session } = get();
    if (!container || !session) return null;
    return container.auth.toAuthContext(session);
  },

  switchBusiness: async (businessId) => {
    const { container, session } = get();
    if (!container || !session) return;
    const nextSession = await container.business.switchBusiness(session.userId, businessId);
    const userBusinesses = await container.business.listUserBusinesses(session.userId);
    const activeBusiness = userBusinesses.find((b) => b.id === businessId) ?? null;
    const businessSettings = activeBusiness
      ? await container.auth.getBusinessSettings(activeBusiness.id)
      : null;
    const cloudSyncStatus = await readCloudSyncState(container, activeBusiness?.id ?? null);

    set((s) => ({
      session: nextSession,
      activeBusiness,
      userBusinesses,
      businessSettings,
      cloudSyncStatus,
      activeRoute: 'dashboard',
      dataRevision: s.dataRevision + 1,
    }));

    get().notify({
      type: 'success',
      title: 'Usaha aktif diganti',
      description: activeBusiness ? `Sekarang mengelola ${activeBusiness.name}` : undefined,
    });

    if (cloudSyncStatus.bound && get().isOnline) {
      void get().triggerCloudSync(true);
    }
  },

  lockSessionPin: async () => {
    const { container } = get();
    if (!container) return;
    const locked = await container.auth.lockWithPin();
    if (locked) {
      set({ session: locked });
    }
  },

  unlockSessionPin: async (pin) => {
    const { container } = get();
    if (!container) return;
    const unlocked = await container.auth.unlockWithPin(pin);
    set({ session: unlocked });
  },

  logout: async () => {
    const { container } = get();
    if (!container) return;
    await container.auth.logout();
    set({
      session: null,
      activeBusiness: null,
      userBusinesses: [],
      businessSettings: null,
      cloudSyncStatus: DEFAULT_CLOUD_SYNC_STATE,
      activeRoute: 'dashboard',
    });
  },
}));
