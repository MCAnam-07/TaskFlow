import { create } from 'zustand';
import { getAppContainer, type AppContainer } from '@/app/container';
import type { ActiveSession } from '@/application/services/auth.service';
import type { Business, BusinessSettings } from '@/domain/entities/types';
import type { AuthContext, NavRouteKey } from '@/domain/permissions/rbac';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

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
  theme: 'light' | 'dark';
  isOnline: boolean;
  dataRevision: number;
  toasts: ToastMessage[];

  bootstrap: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  setRoute: (route: NavRouteKey) => void;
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

function applyThemeClass(theme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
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
  theme: 'light',
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  dataRevision: 0,
  toasts: [],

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
      });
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

    set((s) => ({
      hasUsers,
      session,
      activeBusiness,
      userBusinesses,
      businessSettings,
      dataRevision: s.dataRevision + 1,
    }));
  },

  setRoute: (route) => set({ activeRoute: route }),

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

    set((s) => ({
      session: nextSession,
      activeBusiness,
      userBusinesses,
      businessSettings,
      activeRoute: 'dashboard',
      dataRevision: s.dataRevision + 1,
    }));

    get().notify({
      type: 'success',
      title: 'Usaha aktif diganti',
      description: activeBusiness ? `Sekarang mengelola ${activeBusiness.name}` : undefined,
    });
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
      activeRoute: 'dashboard',
    });
  },
}));
