import * as React from 'react';
import { AppShell } from '@/presentation/components/layout/AppShell';
import { ErrorBanner, LoadingState, ToastViewport } from '@/presentation/components/ui/feedback';
import { AuthPage } from '@/presentation/pages/AuthPage';
import { AutomationPage } from '@/presentation/pages/AutomationPage';
import { CalendarPage } from '@/presentation/pages/CalendarPage';
import { CustomersPage } from '@/presentation/pages/CustomersPage';
import { DashboardPage } from '@/presentation/pages/DashboardPage';
import { FinancePage } from '@/presentation/pages/FinancePage';
import { InventoryPage } from '@/presentation/pages/InventoryPage';
import { ProcurementPage } from '@/presentation/pages/ProcurementPage';
import { ProductivityPage } from '@/presentation/pages/ProductivityPage';
import { ProjectsPage } from '@/presentation/pages/ProjectsPage';
import { ReportsPage } from '@/presentation/pages/ReportsPage';
import { SalesPage } from '@/presentation/pages/SalesPage';
import { SettingsPage } from '@/presentation/pages/SettingsPage';
import { SopNotesPage } from '@/presentation/pages/SopNotesPage';
import { TeamPage } from '@/presentation/pages/TeamPage';
import { useAppStore } from '@/presentation/store/app-store';

export function App(): React.ReactElement {
  const initialized = useAppStore((s) => s.initialized);
  const initError = useAppStore((s) => s.initError);
  const session = useAppStore((s) => s.session);
  const activeRoute = useAppStore((s) => s.activeRoute);
  const container = useAppStore((s) => s.container);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const setOnline = useAppStore((s) => s.setOnline);
  const getAuthContext = useAppStore((s) => s.getAuthContext);
  const isOnline = useAppStore((s) => s.isOnline);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const cloudSyncBound = useAppStore((s) => s.cloudSyncStatus.bound);
  const triggerCloudSync = useAppStore((s) => s.triggerCloudSync);

  React.useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Monitor offline/online status
  React.useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void triggerCloudSync(true);
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setOnline, triggerCloudSync]);

  // Run local foreground scheduler + cloud sync on app resume (Android & Web)
  React.useEffect(() => {
    if (!container || !session) return;
    const unsub = container.platform.onAppResume(() => {
      const ctx = getAuthContext();
      if (ctx) {
        void container.automation.runScheduledChecks(ctx).catch(() => {});
        void triggerCloudSync(true);
      }
    });
    return unsub;
  }, [container, session, getAuthContext, triggerCloudSync]);

  // Debounced auto-sync after local changes when bound to Supabase
  React.useEffect(() => {
    if (!session || !isOnline || !cloudSyncBound || dataRevision === 0) return;
    const timer = window.setTimeout(() => {
      void triggerCloudSync(true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [session, isOnline, cloudSyncBound, dataRevision, triggerCloudSync]);

  // Periodic background pull/push every 25s while active & online so team devices stay in sync
  React.useEffect(() => {
    if (!session || !isOnline || !cloudSyncBound) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void triggerCloudSync(true);
      }
    }, 25000);
    return () => window.clearInterval(interval);
  }, [session, isOnline, cloudSyncBound, triggerCloudSync]);

  if (!initialized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingState message="Menyiapkan TaskFlow UMKM (Offline-First Database)..." />
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-background">
        <div className="max-w-md w-full">
          <ErrorBanner message={initError} onRetry={() => void bootstrap()} />
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <AuthPage />
        <ToastViewport />
      </>
    );
  }

  const renderPage = () => {
    switch (activeRoute) {
      case 'dashboard':
        return <DashboardPage />;
      case 'productivity':
        return <ProductivityPage />;
      case 'projects':
        return <ProjectsPage />;
      case 'calendar':
        return <CalendarPage />;
      case 'team':
        return <TeamPage />;
      case 'automation':
        return <AutomationPage />;
      case 'documents':
        return <SopNotesPage />;
      case 'customers':
        return <CustomersPage />;
      case 'sales':
        return <SalesPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'procurement':
        return <ProcurementPage />;
      case 'finance':
        return <FinancePage />;
      case 'reports':
        return <ReportsPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <>
      <AppShell>{renderPage()}</AppShell>
      <ToastViewport />
    </>
  );
}

export default App;
