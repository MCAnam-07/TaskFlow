import {
  DEFAULT_AUTOMATION_TEMPLATES,
  DEFAULT_SOP_TEMPLATES,
} from '@/domain/constants/templates';
import type { RoleCode } from '@/domain/entities/types';
import {
  ALL_PERMISSIONS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLE_PERMISSION_MATRIX,
} from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { GlobalRepository, TenantRepository } from '@/infrastructure/repositories/base.repository';
import { generateUuid, nowIso } from '@/presentation/lib/utils';

const SYSTEM_ROLES: RoleCode[] = ['owner', 'administrator', 'supervisor', 'staff', 'viewer'];

export class SeedService {
  private readonly storage: StorageAdapter;
  private readonly roleRepo: GlobalRepository<'roles'>;
  private readonly permissionRepo: GlobalRepository<'permissions'>;

  constructor(storage: StorageAdapter) {
    this.storage = storage;
    this.roleRepo = new GlobalRepository(storage, 'roles');
    this.permissionRepo = new GlobalRepository(storage, 'permissions');
  }

  /**
   * Idempotent system-wide seeding for roles & permissions.
   */
  public async ensureSystemMetadata(): Promise<void> {
    const existingRoles = await this.roleRepo.getAll({ includeDeleted: true });
    const roleCodes = new Set(existingRoles.map((r) => r.code));
    for (const code of SYSTEM_ROLES) {
      if (!roleCodes.has(code)) {
        await this.roleRepo.create({
          id: `role-${code}`,
          code,
          name: ROLE_LABELS[code],
          description: ROLE_DESCRIPTIONS[code],
          is_system: true,
          created_by: null,
        });
      }
    }

    const existingPerms = await this.permissionRepo.getAll({ includeDeleted: true });
    const permCodes = new Set(existingPerms.map((p) => p.code));
    for (const code of ALL_PERMISSIONS) {
      if (!permCodes.has(code)) {
        const moduleName = code.split(':')[0] ?? 'general';
        const assignedRoles = SYSTEM_ROLES.filter((rc) =>
          ROLE_PERMISSION_MATRIX[rc].includes(code),
        );
        await this.permissionRepo.create({
          id: `perm-${code.replace(':', '-')}`,
          code,
          module: moduleName,
          description: `Izin ${code}`,
          role_codes: assignedRoles,
          created_by: null,
        });
      }
    }
  }

  /**
   * Idempotently seeds default settings, calendar, labels, cash accounts, categories,
   * 7 SOP templates, 7 Automation templates, and optional starter UMKM operational records
   * for a newly created business.
   */
  public async seedBusinessDefaults(params: {
    businessId: string;
    ownerUserId: string;
    ownerMemberId: string;
    timezone: string;
    includeStarterOperationalData?: boolean;
  }): Promise<void> {
    const { businessId, ownerUserId, ownerMemberId, timezone } = params;

    const settingsRepo = new TenantRepository(this.storage, 'business_settings');
    const calendarRepo = new TenantRepository(this.storage, 'calendars');
    const labelRepo = new TenantRepository(this.storage, 'task_labels');
    const sopRepo = new TenantRepository(this.storage, 'sop_documents');
    const sopStepRepo = new TenantRepository(this.storage, 'sop_steps');
    const ruleRepo = new TenantRepository(this.storage, 'automation_rules');
    const triggerRepo = new TenantRepository(this.storage, 'automation_triggers');
    const condRepo = new TenantRepository(this.storage, 'automation_conditions');
    const actionRepo = new TenantRepository(this.storage, 'automation_actions');
    const cashRepo = new TenantRepository(this.storage, 'cash_accounts');
    const expCatRepo = new TenantRepository(this.storage, 'expense_categories');
    const prodCatRepo = new TenantRepository(this.storage, 'product_categories');

    await this.storage.transaction(
      [
        'business_settings',
        'calendars',
        'task_labels',
        'sop_documents',
        'sop_steps',
        'automation_rules',
        'automation_triggers',
        'automation_conditions',
        'automation_actions',
        'cash_accounts',
        'expense_categories',
        'product_categories',
      ],
      async () => {
        // 1. Business Settings
        const existingSettings = await settingsRepo.list(businessId);
        if (existingSettings.length === 0) {
          await settingsRepo.create(businessId, ownerUserId, {
            timezone: timezone || 'Asia/Makassar',
            work_days: [1, 2, 3, 4, 5, 6],
            work_start_time: '08:00',
            work_end_time: '17:00',
            auto_backup_enabled: false,
            auto_backup_interval_days: 7,
            low_stock_alert_enabled: true,
            default_task_reminder_hours: 24,
            theme_mode: 'light',
            language: 'id',
          });
        }

        // 2. Default Calendar
        const existingCalendars = await calendarRepo.list(businessId);
        if (existingCalendars.length === 0) {
          await calendarRepo.create(businessId, ownerUserId, {
            name: 'Jadwal Operasional Usaha',
            color: '#16324F',
            is_default: true,
          });
        }

        // 3. Default Labels
        const existingLabels = await labelRepo.list(businessId);
        if (existingLabels.length === 0) {
          const defaultLabels = [
            { name: 'Operasional', color: '#16324F' },
            { name: 'Penjualan', color: '#20A88A' },
            { name: 'Stok & Gudang', color: '#F4B942' },
            { name: 'Pelanggan', color: '#2563EB' },
            { name: 'Keuangan', color: '#7C3AED' },
          ];
          for (const lbl of defaultLabels) {
            await labelRepo.create(businessId, ownerUserId, lbl);
          }
        }

        // 4. 7 Default SOP Templates (idempotent by template_key)
        const existingSops = await sopRepo.list(businessId);
        const existingSopKeys = new Set(existingSops.map((s) => s.template_key));
        for (const tpl of DEFAULT_SOP_TEMPLATES) {
          if (existingSopKeys.has(tpl.templateKey)) continue;
          const sop = await sopRepo.create(businessId, ownerUserId, {
            code: tpl.code,
            title: tpl.title,
            category: tpl.category,
            summary: tpl.summary,
            doc_version: 1,
            status: 'active',
            is_template: true,
            template_key: tpl.templateKey,
            attachment_name: null,
            attachment_mime: null,
            attachment_data_base64: null,
          });
          for (let idx = 0; idx < tpl.steps.length; idx += 1) {
            const st = tpl.steps[idx];
            await sopStepRepo.create(businessId, ownerUserId, {
              sop_document_id: sop.id,
              step_number: idx + 1,
              title: st.title,
              instruction: st.instruction,
              is_required: st.is_required,
              is_checked: false,
            });
          }
        }

        // 5. 7 Default Automation Templates (idempotent by template_key)
        const existingRules = await ruleRepo.list(businessId);
        const existingRuleKeys = new Set(existingRules.map((r) => r.template_key));
        for (const tpl of DEFAULT_AUTOMATION_TEMPLATES) {
          if (existingRuleKeys.has(tpl.templateKey)) continue;
          // Activate key practical UMKM templates immediately (stock restock, order prep, follow-up)
          const activeByDefault = [
            'tpl_tugas_stok_ulang',
            'tpl_persiapan_pesanan',
            'tpl_followup_pelanggan',
            'tpl_pengingat_tugas',
          ].includes(tpl.templateKey);

          const rule = await ruleRepo.create(businessId, ownerUserId, {
            name: tpl.name,
            description: tpl.description,
            is_active: activeByDefault,
            template_key: tpl.templateKey,
            max_retries: 2,
            cooldown_seconds: 60,
            schedule_cron_hint: tpl.scheduleCronHint ?? null,
            last_executed_at: null,
            execution_count: 0,
          });

          await triggerRepo.create(businessId, ownerUserId, {
            rule_id: rule.id,
            trigger_type: tpl.triggerType,
            config_json: JSON.stringify(tpl.triggerConfig),
          });

          for (let i = 0; i < tpl.conditions.length; i += 1) {
            const c = tpl.conditions[i];
            await condRepo.create(businessId, ownerUserId, {
              rule_id: rule.id,
              field: c.field,
              operator: c.operator,
              expected_value: c.expectedValue,
              position: i,
            });
          }

          for (let i = 0; i < tpl.actions.length; i += 1) {
            const a = tpl.actions[i];
            await actionRepo.create(businessId, ownerUserId, {
              rule_id: rule.id,
              action_type: a.actionType,
              config_json: JSON.stringify(a.config),
              position: i,
            });
          }
        }

        // 6. Default Cash Accounts
        const existingCash = await cashRepo.list(businessId);
        if (existingCash.length === 0) {
          await cashRepo.create(businessId, ownerUserId, {
            name: 'Kas Tunai Usaha',
            account_type: 'cash',
            opening_balance_idr: 0,
            current_balance_idr: 0,
            is_active: true,
          });
          await cashRepo.create(businessId, ownerUserId, {
            name: 'Rekening Bank Usaha',
            account_type: 'bank',
            opening_balance_idr: 0,
            current_balance_idr: 0,
            is_active: true,
          });
        }

        // 7. Default Finance Categories
        const existingExpCats = await expCatRepo.list(businessId);
        if (existingExpCats.length === 0) {
          const cats: { name: string; tx_type: 'income' | 'expense'; description: string }[] = [
            { name: 'Penjualan Produk/Jasa', tx_type: 'income', description: 'Pemasukan utama usaha' },
            { name: 'Pemasukan Lainnya', tx_type: 'income', description: 'Pendapatan non-operasional' },
            { name: 'Pembelian Bahan & Stok', tx_type: 'expense', description: 'Belanja persediaan dan bahan baku' },
            { name: 'Operasional & Utilitas', tx_type: 'expense', description: 'Listrik, air, internet, kemasan' },
            { name: 'Gaji & Upah Tim', tx_type: 'expense', description: 'Kompensasi karyawan' },
            { name: 'Promosi & Pengiriman', tx_type: 'expense', description: 'Ongkir, iklan, pemasaran' },
          ];
          for (const c of cats) {
            await expCatRepo.create(businessId, ownerUserId, c);
          }
        }

        // 8. Default Product Categories
        const existingProdCats = await prodCatRepo.list(businessId);
        if (existingProdCats.length === 0) {
          await prodCatRepo.create(businessId, ownerUserId, {
            name: 'Produk Utama',
            description: 'Kategori produk jual utama UMKM',
          });
          await prodCatRepo.create(businessId, ownerUserId, {
            name: 'Bahan Baku & Kemasan',
            description: 'Bahan pendukung produksi dan pengemasan',
          });
        }
      },
    );

    if (params.includeStarterOperationalData) {
      await this.seedStarterWorkflow(businessId, ownerUserId, ownerMemberId);
    }
  }

  private async seedStarterWorkflow(
    businessId: string,
    ownerUserId: string,
    ownerMemberId: string,
  ): Promise<void> {
    const projectRepo = new TenantRepository(this.storage, 'projects');
    const existingProjects = await projectRepo.list(businessId);
    if (existingProjects.length > 0) return;

    const projectMemberRepo = new TenantRepository(this.storage, 'project_members');
    const taskRepo = new TenantRepository(this.storage, 'tasks');
    const checklistRepo = new TenantRepository(this.storage, 'task_checklists');
    const noteRepo = new TenantRepository(this.storage, 'notes');

    const today = new Date();
    const plus3 = new Date(today.getTime() + 3 * 86_400_000).toISOString();
    const plus14 = new Date(today.getTime() + 14 * 86_400_000).toISOString();

    await this.storage.transaction(
      ['projects', 'project_members', 'tasks', 'task_checklists', 'notes'],
      async () => {
        const project = await projectRepo.create(businessId, ownerUserId, {
          name: 'Penataan Operasional UMKM',
          description: 'Proyek awal untuk merapikan tugas harian, stok barang, dan SOP tim.',
          target_description: 'Seluruh SOP inti aktif dan stok awal terverifikasi.',
          start_date: nowIso().slice(0, 10),
          end_date: plus14.slice(0, 10),
          status: 'active',
          progress_percent: 0,
          budget_idr: 1_500_000,
          notes: 'Gunakan proyek ini sebagai panduan minggu pertama menjalankan TaskFlow UMKM.',
          owner_member_id: ownerMemberId,
        });

        await projectMemberRepo.create(businessId, ownerUserId, {
          project_id: project.id,
          member_id: ownerMemberId,
          project_role: 'lead',
        });

        const task1 = await taskRepo.create(businessId, ownerUserId, {
          id: generateUuid(),
          title: 'Lengkapi katalog produk & batas stok minimum',
          description: 'Masukkan produk utama usaha beserta jumlah stok dan batas minimum di modul Persediaan.',
          priority: 'high',
          status: 'todo',
          assignee_member_id: ownerMemberId,
          project_id: project.id,
          due_date: plus3,
          start_date: nowIso(),
          completed_at: null,
          label_ids: [],
          recurring_schedule_id: null,
          linked_entity_type: null,
          linked_entity_id: null,
          estimated_minutes: 45,
          position: 0,
        });

        await checklistRepo.create(businessId, ownerUserId, {
          task_id: task1.id,
          title: 'Tambahkan minimal 3 produk utama',
          is_completed: false,
          position: 0,
          completed_at: null,
        });
        await checklistRepo.create(businessId, ownerUserId, {
          task_id: task1.id,
          title: 'Atur stok minimum untuk peringatan otomatis',
          is_completed: false,
          position: 1,
          completed_at: null,
        });

        await taskRepo.create(businessId, ownerUserId, {
          title: 'Tinjau 7 template SOP dan sesuaikan untuk tim',
          description: 'Buka modul SOP & Catatan untuk meninjau prosedur pembukaan, penutupan, dan pelayanan.',
          priority: 'normal',
          status: 'in_progress',
          assignee_member_id: ownerMemberId,
          project_id: project.id,
          due_date: plus3,
          start_date: nowIso(),
          completed_at: null,
          label_ids: [],
          recurring_schedule_id: null,
          linked_entity_type: null,
          linked_entity_id: null,
          estimated_minutes: 30,
          position: 1,
        });

        await noteRepo.create(businessId, ownerUserId, {
          title: 'Panduan Cepat TaskFlow UMKM (Offline-First)',
          content:
            'Seluruh data usaha tersimpan secara lokal di perangkat Anda dan dapat diakses tanpa internet. Lakukan backup terenkripsi berkala melalui menu Pengaturan > Backup & Restore.',
          category: 'Panduan Internal',
          tags: ['offline', 'panduan'],
          status: 'active',
          is_pinned: true,
          attachment_name: null,
          attachment_mime: null,
          attachment_data_base64: null,
        });
      },
    );
  }
}
