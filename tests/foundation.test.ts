import { describe, expect, it } from 'vitest';
import { AuditService } from '@/application/services/audit.service';
import { AuthService } from '@/application/services/auth.service';
import { BusinessService } from '@/application/services/business.service';
import { SeedService } from '@/application/services/seed.service';
import { ALL_TABLE_NAMES } from '@/domain/entities/types';
import { PermissionDeniedError, TenantIsolationError } from '@/domain/errors/domain-errors';
import { assertPermission, hasPermission } from '@/domain/permissions/rbac';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { generateUuid } from '@/presentation/lib/utils';

async function createIsolatedFoundation() {
  const storage = new DexieStorageAdapter(`tf_foundation_${generateUuid()}`);
  await storage.init();
  const seedService = new SeedService(storage);
  const auditService = new AuditService(storage);
  const authService = new AuthService(storage, seedService, auditService);
  const businessService = new BusinessService(storage, seedService, auditService, authService);
  return { storage, seedService, auditService, authService, businessService };
}

describe('Phase 1-2 Foundation: Storage, Migrations, Auth, RBAC & Multi-Business Isolation', () => {
  it('initializes all 51 tables and records versioned schema migrations idempotently', async () => {
    const { storage } = await createIsolatedFoundation();
    expect(storage.getTableNames().length).toBe(51);
    expect(ALL_TABLE_NAMES.length).toBe(51);

    const version = await storage.getCurrentSchemaVersion();
    expect(version).toBe(3);

    const migrations = await storage.getAll('schema_migrations');
    expect(migrations.map((m) => m.version).sort()).toEqual([1, 2, 3]);
    await storage.close();
  });

  it('registers owner + business with PBKDF2 password hashing (never plaintext), optional PIN, and seeds 7 SOP + 7 Automation templates', async () => {
    const { storage, authService } = await createIsolatedFoundation();

    const reg = await authService.registerOwnerAndBusiness({
      fullName: 'Budi Santoso',
      username: 'budisantoso',
      email: 'budi@kopinusantara.id',
      phone: '081234567890',
      password: 'PasswordKuat123!',
      businessName: 'Kopi Nusantara Makassar',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });

    // Verify password is NEVER stored plaintext
    expect(reg.user.password_hash).not.toContain('PasswordKuat123!');
    expect(reg.user.password_hash.length).toBe(64);
    expect(reg.user.password_salt.length).toBe(32);

    // Verify login works with correct password and fails with wrong password
    await expect(
      authService.login({ username: 'budisantoso', password: 'wrongpassword' }),
    ).rejects.toThrow();

    const session = await authService.login({
      username: 'budisantoso',
      password: 'PasswordKuat123!',
    });
    expect(session.role).toBe('owner');
    expect(session.businessId).toBe(reg.business.id);

    // Verify optional PIN lock/unlock
    await authService.setPin(reg.user.id, '4829');
    const locked = await authService.lockWithPin();
    expect(locked?.pinLocked).toBe(true);
    await expect(authService.unlockWithPin('0000')).rejects.toThrow();
    const unlocked = await authService.unlockWithPin('4829');
    expect(unlocked.pinLocked).toBe(false);

    // Verify 7 SOP templates & 7 automation templates seeded
    const sops = await storage.queryByBusiness('sop_documents', reg.business.id);
    const rules = await storage.queryByBusiness('automation_rules', reg.business.id);
    expect(sops.length).toBe(7);
    expect(rules.length).toBe(7);

    await storage.close();
  });

  it('enforces strict cross-business data isolation at the repository layer', async () => {
    const { storage, authService, businessService } = await createIsolatedFoundation();
    const reg = await authService.registerOwnerAndBusiness({
      fullName: 'Siti Rahma',
      username: 'sitirahma',
      email: 'siti@toko.id',
      phone: '0811111111',
      password: 'PasswordAman123',
      businessName: 'Toko Sembako A',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });

    const ctxA = authService.toAuthContext(reg.session);
    const bizB = await businessService.createBusiness(ctxA, {
      name: 'Warung Kuliner B',
      category: 'kuliner',
      timezone: 'Asia/Jakarta',
    });

    const taskRepo = new TenantRepository(storage, 'tasks');
    const taskA = await taskRepo.create(reg.business.id, reg.user.id, {
      title: 'Rahasia Bisnis A',
      description: '',
      priority: 'high',
      status: 'todo',
      assignee_member_id: null,
      project_id: null,
      due_date: null,
      start_date: null,
      completed_at: null,
      label_ids: [],
      recurring_schedule_id: null,
      linked_entity_type: null,
      linked_entity_id: null,
      estimated_minutes: null,
      position: 0,
    });

    // Listing Business B must NEVER see Task A
    const bizBTasks = await taskRepo.list(bizB.id);
    expect(bizBTasks.some((t) => t.id === taskA.id)).toBe(false);

    // Reading or mutating Task A using Business B's scope MUST throw TenantIsolationError
    await expect(taskRepo.getById(bizB.id, taskA.id)).rejects.toThrow(TenantIsolationError);
    await expect(
      taskRepo.update(bizB.id, taskA.id, { title: 'Sabotase Lintas Usaha' }),
    ).rejects.toThrow(TenantIsolationError);
    await expect(taskRepo.softDelete(bizB.id, taskA.id)).rejects.toThrow(TenantIsolationError);

    await storage.close();
  });

  it('enforces RBAC permissions at the domain layer for all 5 roles', () => {
    expect(hasPermission('owner', 'license:manage')).toBe(true);
    expect(hasPermission('administrator', 'license:manage')).toBe(false);
    expect(hasPermission('supervisor', 'task:assign')).toBe(true);
    expect(hasPermission('staff', 'task:delete')).toBe(false);
    expect(hasPermission('viewer', 'task:create')).toBe(false);
    expect(hasPermission('viewer', 'backup:export')).toBe(true);

    expect(() =>
      assertPermission(
        {
          userId: 'u1',
          memberId: 'm1',
          actorName: 'Viewer',
          businessId: 'b1',
          role: 'viewer',
        },
        'task:create',
      ),
    ).toThrow(PermissionDeniedError);
  });
});
