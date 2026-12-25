import type { DocumentStatus, Note, SopDocument, SopStep, Task } from '@/domain/entities/types';
import { NotFoundError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import { validateAttachmentFile } from '@/domain/schemas/validation';
import { TenantRepository } from '@/infrastructure/repositories/base.repository';
import type { AuditService } from './audit.service';
import type { TaskService } from './task.service';

export interface SopWithSteps {
  document: SopDocument;
  steps: SopStep[];
}

export class DocumentService {
  private readonly storage: StorageAdapter;
  private readonly noteRepo: TenantRepository<'notes'>;
  private readonly sopRepo: TenantRepository<'sop_documents'>;
  private readonly sopStepRepo: TenantRepository<'sop_steps'>;
  private readonly auditService: AuditService;
  private readonly taskService: TaskService;

  constructor(
    storage: StorageAdapter,
    auditService: AuditService,
    taskService: TaskService,
  ) {
    this.storage = storage;
    this.noteRepo = new TenantRepository(storage, 'notes');
    this.sopRepo = new TenantRepository(storage, 'sop_documents');
    this.sopStepRepo = new TenantRepository(storage, 'sop_steps');
    this.auditService = auditService;
    this.taskService = taskService;
  }

  // ===== NOTES =====
  public async listNotes(ctx: AuthContext, status?: DocumentStatus | 'all'): Promise<Note[]> {
    assertPermission(ctx, 'document:read');
    let notes = await this.noteRepo.list(ctx.businessId);
    if (status && status !== 'all') {
      notes = notes.filter((n) => n.status === status);
    }
    return notes.sort((a, b) => {
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }

  public async createNote(
    ctx: AuthContext,
    input: {
      title: string;
      content: string;
      category?: string;
      tags?: string[];
      is_pinned?: boolean;
      attachment?: { fileName: string; mimeType: string; fileSize: number; dataBase64: string } | null;
    },
  ): Promise<Note> {
    assertPermission(ctx, 'document:write');
    if (!input.title.trim()) throw new ValidationError('Judul catatan wajib diisi.');
    if (input.attachment) {
      validateAttachmentFile(
        input.attachment.fileName,
        input.attachment.mimeType,
        input.attachment.fileSize,
      );
    }
    const created = await this.noteRepo.create(ctx.businessId, ctx.userId, {
      title: input.title.trim(),
      content: input.content,
      category: input.category?.trim() || 'Umum',
      tags: input.tags ?? [],
      status: 'active',
      is_pinned: Boolean(input.is_pinned),
      attachment_name: input.attachment?.fileName ?? null,
      attachment_mime: input.attachment?.mimeType ?? null,
      attachment_data_base64: input.attachment?.dataBase64 ?? null,
    });
    await this.auditService.record(ctx, {
      module: 'documents',
      entityType: 'note',
      entityId: created.id,
      action: 'created',
      summary: `Catatan usaha "${created.title}" dibuat.`,
    });
    return created;
  }

  public async updateNote(
    ctx: AuthContext,
    noteId: string,
    patch: Partial<Pick<Note, 'title' | 'content' | 'category' | 'tags' | 'status' | 'is_pinned'>>,
  ): Promise<Note> {
    assertPermission(ctx, patch.status === 'archived' ? 'document:archive' : 'document:write');
    return await this.noteRepo.update(ctx.businessId, noteId, patch);
  }

  public async deleteNote(ctx: AuthContext, noteId: string): Promise<void> {
    assertPermission(ctx, 'document:archive');
    await this.noteRepo.softDelete(ctx.businessId, noteId);
  }

  // ===== SOP DOCUMENTS =====
  public async listSops(
    ctx: AuthContext,
    status?: DocumentStatus | 'all',
  ): Promise<SopWithSteps[]> {
    assertPermission(ctx, 'document:read');
    const [docs, steps] = await Promise.all([
      this.sopRepo.list(ctx.businessId),
      this.sopStepRepo.list(ctx.businessId),
    ]);
    const filtered = status && status !== 'all' ? docs.filter((d) => d.status === status) : docs;
    return filtered
      .map((document) => ({
        document,
        steps: steps
          .filter((s) => s.sop_document_id === document.id)
          .sort((a, b) => a.step_number - b.step_number),
      }))
      .sort((a, b) => a.document.code.localeCompare(b.document.code));
  }

  public async createSop(
    ctx: AuthContext,
    input: {
      code: string;
      title: string;
      category: string;
      summary: string;
      steps: { title: string; instruction: string; is_required: boolean }[];
      attachment?: { fileName: string; mimeType: string; fileSize: number; dataBase64: string } | null;
    },
  ): Promise<SopWithSteps> {
    assertPermission(ctx, 'document:write');
    if (!input.title.trim()) throw new ValidationError('Judul SOP wajib diisi.');
    if (input.steps.length === 0) throw new ValidationError('SOP minimal memiliki 1 langkah prosedur.');
    if (input.attachment) {
      validateAttachmentFile(
        input.attachment.fileName,
        input.attachment.mimeType,
        input.attachment.fileSize,
      );
    }

    let document!: SopDocument;
    const createdSteps: SopStep[] = [];

    await this.storage.transaction(['sop_documents', 'sop_steps', 'audit_logs'], async () => {
      document = await this.sopRepo.create(ctx.businessId, ctx.userId, {
        code: input.code.trim() || `SOP-${Date.now().toString().slice(-4)}`,
        title: input.title.trim(),
        category: input.category.trim() || 'Operasional',
        summary: input.summary.trim(),
        doc_version: 1,
        status: 'active',
        is_template: false,
        template_key: null,
        attachment_name: input.attachment?.fileName ?? null,
        attachment_mime: input.attachment?.mimeType ?? null,
        attachment_data_base64: input.attachment?.dataBase64 ?? null,
      });

      for (let i = 0; i < input.steps.length; i += 1) {
        const st = input.steps[i];
        const step = await this.sopStepRepo.create(ctx.businessId, ctx.userId, {
          sop_document_id: document.id,
          step_number: i + 1,
          title: st.title.trim(),
          instruction: st.instruction.trim(),
          is_required: st.is_required,
          is_checked: false,
        });
        createdSteps.push(step);
      }

      await this.auditService.record(ctx, {
        module: 'documents',
        entityType: 'sop_document',
        entityId: document.id,
        action: 'created',
        summary: `SOP "${document.title}" (${document.code} v1) dibuat.`,
      });
    });

    return { document, steps: createdSteps };
  }

  public async updateSop(
    ctx: AuthContext,
    sopId: string,
    patch: {
      title?: string;
      category?: string;
      summary?: string;
      status?: DocumentStatus;
      steps?: { title: string; instruction: string; is_required: boolean }[];
    },
  ): Promise<SopWithSteps> {
    assertPermission(ctx, patch.status === 'archived' ? 'document:archive' : 'document:write');
    const existing = await this.sopRepo.getById(ctx.businessId, sopId);
    if (!existing) throw new NotFoundError('Dokumen SOP', sopId);

    let updatedDoc!: SopDocument;
    let updatedSteps: SopStep[] = [];

    await this.storage.transaction(['sop_documents', 'sop_steps', 'audit_logs'], async () => {
      updatedDoc = await this.sopRepo.update(ctx.businessId, sopId, {
        title: patch.title ?? existing.title,
        category: patch.category ?? existing.category,
        summary: patch.summary ?? existing.summary,
        status: patch.status ?? existing.status,
        doc_version: patch.steps || patch.title || patch.summary ? existing.doc_version + 1 : existing.doc_version,
      });

      if (patch.steps) {
        const prevSteps = (await this.sopStepRepo.list(ctx.businessId)).filter(
          (s) => s.sop_document_id === sopId,
        );
        for (const ps of prevSteps) {
          await this.sopStepRepo.softDelete(ctx.businessId, ps.id);
        }
        updatedSteps = [];
        for (let i = 0; i < patch.steps.length; i += 1) {
          const st = patch.steps[i];
          const created = await this.sopStepRepo.create(ctx.businessId, ctx.userId, {
            sop_document_id: sopId,
            step_number: i + 1,
            title: st.title.trim(),
            instruction: st.instruction.trim(),
            is_required: st.is_required,
            is_checked: false,
          });
          updatedSteps.push(created);
        }
      } else {
        updatedSteps = (await this.sopStepRepo.list(ctx.businessId))
          .filter((s) => s.sop_document_id === sopId)
          .sort((a, b) => a.step_number - b.step_number);
      }

      await this.auditService.record(ctx, {
        module: 'documents',
        entityType: 'sop_document',
        entityId: sopId,
        action: 'updated',
        summary: `SOP "${updatedDoc.title}" diperbarui ke versi v${updatedDoc.doc_version}.`,
      });
    });

    return { document: updatedDoc, steps: updatedSteps };
  }

  public async toggleSopStep(ctx: AuthContext, stepId: string): Promise<SopStep> {
    assertPermission(ctx, 'document:write');
    const step = await this.sopStepRepo.getById(ctx.businessId, stepId);
    if (!step) throw new NotFoundError('Langkah SOP', stepId);
    return await this.sopStepRepo.update(ctx.businessId, stepId, {
      is_checked: !step.is_checked,
    });
  }

  public async resetSopChecklist(ctx: AuthContext, sopId: string): Promise<void> {
    assertPermission(ctx, 'document:write');
    const steps = (await this.sopStepRepo.list(ctx.businessId)).filter(
      (s) => s.sop_document_id === sopId,
    );
    await this.storage.transaction(['sop_steps'], async () => {
      for (const s of steps) {
        if (s.is_checked) {
          await this.sopStepRepo.update(ctx.businessId, s.id, { is_checked: false });
        }
      }
    });
  }

  public async createTaskFromSop(
    ctx: AuthContext,
    sopId: string,
    assigneeMemberId?: string | null,
  ): Promise<Task> {
    assertPermission(ctx, 'task:create');
    const sop = await this.sopRepo.getById(ctx.businessId, sopId);
    if (!sop) throw new NotFoundError('Dokumen SOP', sopId);
    const steps = (await this.sopStepRepo.list(ctx.businessId))
      .filter((s) => s.sop_document_id === sopId)
      .sort((a, b) => a.step_number - b.step_number);

    return await this.taskService.createTask(
      ctx,
      {
        title: `Jalankan ${sop.code}: ${sop.title}`,
        description: sop.summary,
        priority: 'normal',
        status: 'todo',
        assignee_member_id: assigneeMemberId ?? ctx.memberId,
        project_id: null,
        due_date: new Date(Date.now() + 24 * 3_600_000).toISOString(),
        start_date: new Date().toISOString(),
        label_ids: [],
        estimated_minutes: 30,
        linked_entity_type: 'sop',
        linked_entity_id: sop.id,
      },
      {
        initialChecklists: steps.map((s) => `${s.step_number}. ${s.title}`),
      },
    );
  }
}
