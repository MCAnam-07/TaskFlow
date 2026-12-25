import type { RoleCode } from '../entities/types';
import { PermissionDeniedError, TenantIsolationError } from '../errors/domain-errors';

export type PermissionCode =
  | 'dashboard:read'
  | 'task:read'
  | 'task:create'
  | 'task:update'
  | 'task:delete'
  | 'task:assign'
  | 'project:read'
  | 'project:create'
  | 'project:update'
  | 'project:delete'
  | 'calendar:read'
  | 'calendar:write'
  | 'team:read'
  | 'team:manage'
  | 'document:read'
  | 'document:write'
  | 'document:archive'
  | 'automation:read'
  | 'automation:manage'
  | 'automation:execute'
  | 'customer:read'
  | 'customer:write'
  | 'sales:read'
  | 'sales:write'
  | 'inventory:read'
  | 'inventory:write'
  | 'inventory:opname'
  | 'procurement:read'
  | 'procurement:write'
  | 'procurement:receive'
  | 'finance:read'
  | 'finance:write'
  | 'report:read'
  | 'report:export'
  | 'settings:read'
  | 'settings:write'
  | 'backup:export'
  | 'backup:restore'
  | 'license:read'
  | 'license:manage'
  | 'audit:read';

export const ALL_PERMISSIONS: readonly PermissionCode[] = [
  'dashboard:read',
  'task:read',
  'task:create',
  'task:update',
  'task:delete',
  'task:assign',
  'project:read',
  'project:create',
  'project:update',
  'project:delete',
  'calendar:read',
  'calendar:write',
  'team:read',
  'team:manage',
  'document:read',
  'document:write',
  'document:archive',
  'automation:read',
  'automation:manage',
  'automation:execute',
  'customer:read',
  'customer:write',
  'sales:read',
  'sales:write',
  'inventory:read',
  'inventory:write',
  'inventory:opname',
  'procurement:read',
  'procurement:write',
  'procurement:receive',
  'finance:read',
  'finance:write',
  'report:read',
  'report:export',
  'settings:read',
  'settings:write',
  'backup:export',
  'backup:restore',
  'license:read',
  'license:manage',
  'audit:read',
] as const;

export const ROLE_LABELS: Record<RoleCode, string> = {
  owner: 'Owner (Pemilik)',
  administrator: 'Administrator',
  supervisor: 'Supervisor',
  staff: 'Staff Operasional',
  viewer: 'Viewer (Baca Saja)',
};

export const ROLE_DESCRIPTIONS: Record<RoleCode, string> = {
  owner: 'Akses penuh ke seluruh modul, pengaturan usaha, lisensi, tim, dan backup/restore.',
  administrator: 'Mengelola operasional harian, tim, otomatisasi, pengaturan usaha, dan backup.',
  supervisor: 'Mengelola tugas, proyek, jadwal, SOP, penjualan, stok, pembelian, dan laporan.',
  staff: 'Menjalankan tugas, checklist, catatan, pesanan, pelanggan, dan penerimaan barang.',
  viewer: 'Hanya melihat dashboard, tugas, proyek, laporan, dan ekspor data tanpa mengubah data.',
};

export const ROLE_PERMISSION_MATRIX: Record<RoleCode, readonly PermissionCode[]> = {
  owner: [...ALL_PERMISSIONS],
  administrator: ALL_PERMISSIONS.filter((p) => p !== 'license:manage'),
  supervisor: [
    'dashboard:read',
    'task:read',
    'task:create',
    'task:update',
    'task:delete',
    'task:assign',
    'project:read',
    'project:create',
    'project:update',
    'calendar:read',
    'calendar:write',
    'team:read',
    'document:read',
    'document:write',
    'document:archive',
    'automation:read',
    'automation:manage',
    'automation:execute',
    'customer:read',
    'customer:write',
    'sales:read',
    'sales:write',
    'inventory:read',
    'inventory:write',
    'inventory:opname',
    'procurement:read',
    'procurement:write',
    'procurement:receive',
    'finance:read',
    'finance:write',
    'report:read',
    'report:export',
    'settings:read',
    'backup:export',
    'license:read',
    'audit:read',
  ],
  staff: [
    'dashboard:read',
    'task:read',
    'task:create',
    'task:update',
    'project:read',
    'calendar:read',
    'calendar:write',
    'team:read',
    'document:read',
    'document:write',
    'automation:read',
    'customer:read',
    'customer:write',
    'sales:read',
    'sales:write',
    'inventory:read',
    'inventory:write',
    'procurement:read',
    'procurement:receive',
    'report:read',
    'settings:read',
    'backup:export',
    'license:read',
  ],
  viewer: [
    'dashboard:read',
    'task:read',
    'project:read',
    'calendar:read',
    'team:read',
    'document:read',
    'automation:read',
    'customer:read',
    'sales:read',
    'inventory:read',
    'procurement:read',
    'finance:read',
    'report:read',
    'report:export',
    'settings:read',
    'backup:export',
    'license:read',
  ],
};

export interface AuthContext {
  userId: string;
  memberId: string;
  actorName: string;
  businessId: string;
  role: RoleCode;
}

export function hasPermission(role: RoleCode, permission: PermissionCode): boolean {
  const perms = ROLE_PERMISSION_MATRIX[role];
  return perms ? perms.includes(permission) : false;
}

/**
 * Domain-layer RBAC assertion. Every application service mutation MUST call this
 * before modifying state so access control never relies on UI visibility.
 */
export function assertPermission(ctx: AuthContext, permission: PermissionCode): void {
  if (!hasPermission(ctx.role, permission)) {
    throw new PermissionDeniedError(permission, ctx.role);
  }
}

/**
 * Domain-layer multi-business isolation guard.
 */
export function assertBusinessIsolation(ctx: AuthContext, recordBusinessId: string | undefined | null): void {
  if (!recordBusinessId || recordBusinessId !== ctx.businessId) {
    throw new TenantIsolationError(ctx.businessId, recordBusinessId ?? undefined);
  }
}

export type NavRouteKey =
  | 'dashboard'
  | 'productivity'
  | 'projects'
  | 'calendar'
  | 'team'
  | 'automation'
  | 'documents'
  | 'customers'
  | 'sales'
  | 'inventory'
  | 'procurement'
  | 'finance'
  | 'reports'
  | 'settings';

export interface NavMenuDefinition {
  key: NavRouteKey;
  label: string;
  shortLabel: string;
  requiredPermission: PermissionCode;
  group: 'utama' | 'produktivitas' | 'operasional' | 'sistem';
}

export const NAVIGATION_ITEMS: readonly NavMenuDefinition[] = [
  { key: 'dashboard', label: 'Dashboard', shortLabel: 'Beranda', requiredPermission: 'dashboard:read', group: 'utama' },
  { key: 'productivity', label: 'Produktivitas', shortLabel: 'Tugas', requiredPermission: 'task:read', group: 'produktivitas' },
  { key: 'projects', label: 'Proyek', shortLabel: 'Proyek', requiredPermission: 'project:read', group: 'produktivitas' },
  { key: 'calendar', label: 'Kalender', shortLabel: 'Kalender', requiredPermission: 'calendar:read', group: 'produktivitas' },
  { key: 'team', label: 'Tim', shortLabel: 'Tim', requiredPermission: 'team:read', group: 'produktivitas' },
  { key: 'automation', label: 'Otomatisasi', shortLabel: 'Otomasi', requiredPermission: 'automation:read', group: 'produktivitas' },
  { key: 'documents', label: 'SOP & Catatan', shortLabel: 'SOP', requiredPermission: 'document:read', group: 'produktivitas' },
  { key: 'customers', label: 'Pelanggan', shortLabel: 'Pelanggan', requiredPermission: 'customer:read', group: 'operasional' },
  { key: 'sales', label: 'Penjualan', shortLabel: 'Penjualan', requiredPermission: 'sales:read', group: 'operasional' },
  { key: 'inventory', label: 'Persediaan', shortLabel: 'Stok', requiredPermission: 'inventory:read', group: 'operasional' },
  { key: 'procurement', label: 'Pembelian', shortLabel: 'Pembelian', requiredPermission: 'procurement:read', group: 'operasional' },
  { key: 'finance', label: 'Keuangan', shortLabel: 'Keuangan', requiredPermission: 'finance:read', group: 'operasional' },
  { key: 'reports', label: 'Laporan', shortLabel: 'Laporan', requiredPermission: 'report:read', group: 'sistem' },
  { key: 'settings', label: 'Pengaturan', shortLabel: 'Setelan', requiredPermission: 'settings:read', group: 'sistem' },
] as const;

export function getAccessibleNavItems(role: RoleCode): NavMenuDefinition[] {
  return NAVIGATION_ITEMS.filter((item) => hasPermission(role, item.requiredPermission));
}
