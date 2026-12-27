import { DomainEventBus } from '@/application/events/domain-event-bus';
import { AnalyticsService } from '@/application/services/analytics.service';
import { AuditService } from '@/application/services/audit.service';
import { AuthService } from '@/application/services/auth.service';
import { AutomationService } from '@/application/services/automation.service';
import { BackupService } from '@/application/services/backup.service';
import { BusinessService } from '@/application/services/business.service';
import { CalendarService } from '@/application/services/calendar.service';
import { CloudSyncService } from '@/application/services/cloud-sync.service';
import { CustomerService } from '@/application/services/customer.service';
import { DocumentService } from '@/application/services/document.service';
import { ExportService } from '@/application/services/export.service';
import { FinanceService } from '@/application/services/finance.service';
import { InventoryService } from '@/application/services/inventory.service';
import { LicenseService } from '@/application/services/license.service';
import { NotificationService } from '@/application/services/notification.service';
import { ProcurementService } from '@/application/services/procurement.service';
import { ProjectService } from '@/application/services/project.service';
import { SalesService } from '@/application/services/sales.service';
import { SeedService } from '@/application/services/seed.service';
import { TaskService } from '@/application/services/task.service';
import { TeamService } from '@/application/services/team.service';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { DefaultPlatformAdapter } from '@/infrastructure/platform/platform.adapter';
import { createStorageAdapter } from '@/infrastructure/storage/storage-factory';
import type { CloudSyncTransport } from '@/infrastructure/sync/supabase-sync.client';

export interface AppContainer {
  storage: StorageAdapter;
  platform: PlatformAdapter;
  eventBus: DomainEventBus;
  seed: SeedService;
  audit: AuditService;
  auth: AuthService;
  business: BusinessService;
  team: TeamService;
  projects: ProjectService;
  tasks: TaskService;
  calendar: CalendarService;
  documents: DocumentService;
  automation: AutomationService;
  customers: CustomerService;
  inventory: InventoryService;
  finance: FinanceService;
  sales: SalesService;
  procurement: ProcurementService;
  analytics: AnalyticsService;
  exporter: ExportService;
  backup: BackupService;
  license: LicenseService;
  cloudSync: CloudSyncService;
  notifications: NotificationService;
}

let singletonPromise: Promise<AppContainer> | null = null;

export async function createAppContainer(options?: {
  storage?: StorageAdapter;
  platform?: PlatformAdapter;
  licensePublicKeyJwk?: JsonWebKey;
  strictIssuerOnly?: boolean;
  syncTransport?: CloudSyncTransport;
}): Promise<AppContainer> {
  const storage = options?.storage ?? createStorageAdapter();
  await storage.init();
  const platform = options?.platform ?? new DefaultPlatformAdapter();
  const eventBus = new DomainEventBus();

  const seed = new SeedService(storage);
  await seed.ensureSystemMetadata();

  const audit = new AuditService(storage);
  const auth = new AuthService(storage, seed, audit);
  const business = new BusinessService(storage, seed, audit, auth);
  const team = new TeamService(storage, audit);
  const projects = new ProjectService(storage, audit, eventBus);
  const tasks = new TaskService(storage, projects, audit, eventBus);
  const calendar = new CalendarService(storage, audit, platform);
  const documents = new DocumentService(storage, audit, tasks);
  const automation = new AutomationService(storage, tasks, calendar, audit, platform, eventBus);
  const customers = new CustomerService(storage, tasks, audit);
  const inventory = new InventoryService(storage, audit, eventBus);
  const finance = new FinanceService(storage, audit, eventBus);
  const sales = new SalesService(storage, inventory, finance, tasks, audit, eventBus);
  const procurement = new ProcurementService(storage, inventory, tasks, audit, eventBus);
  const analytics = new AnalyticsService(storage, calendar);
  const exporter = new ExportService(platform);
  const backup = new BackupService(storage, platform);
  const license = new LicenseService(
    storage,
    platform,
    options?.licensePublicKeyJwk,
    options?.strictIssuerOnly,
  );
  const cloudSync = new CloudSyncService(
    storage,
    auth,
    license,
    seed,
    options?.syncTransport,
  );
  const notifications = new NotificationService(storage, platform, cloudSync);
  calendar.setNotificationService(notifications);
  tasks.setNotificationService(notifications);

  return {
    storage,
    platform,
    eventBus,
    seed,
    audit,
    auth,
    business,
    team,
    projects,
    tasks,
    calendar,
    documents,
    automation,
    customers,
    inventory,
    finance,
    sales,
    procurement,
    analytics,
    exporter,
    backup,
    license,
    cloudSync,
    notifications,
  };
}

export function getAppContainer(): Promise<AppContainer> {
  if (!singletonPromise) {
    singletonPromise = createAppContainer();
  }
  return singletonPromise;
}
