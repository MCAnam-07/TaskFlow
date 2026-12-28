import { z } from 'zod';
import { ValidationError } from '../errors/domain-errors';

export const businessCategorySchema = z.enum([
  'kuliner',
  'retail',
  'perdagangan',
  'jasa',
  'produksi_rumahan',
  'reseller_distributor',
  'lainnya',
]);

export const roleCodeSchema = z.enum(['owner', 'administrator', 'supervisor', 'staff', 'viewer']);
export const taskPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);
export const taskStatusSchema = z.enum([
  'backlog',
  'todo',
  'in_progress',
  'review',
  'completed',
  'cancelled',
]);
export const projectStatusSchema = z.enum(['planned', 'active', 'on_hold', 'completed', 'archived']);
export const recurrenceFrequencySchema = z.enum(['daily', 'weekly', 'monthly', 'custom_days']);

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter').max(120),
  username: z
    .string()
    .trim()
    .min(3, 'Username minimal 3 karakter')
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, garis bawah, atau strip'),
  email: z
    .string()
    .trim()
    .min(1, 'Email pemilik wajib diisi untuk keamanan & pemulihan akun')
    .email('Format email tidak valid')
    .max(160)
    .transform((v) => v.toLowerCase()),
  phone: z.string().trim().max(30).default(''),
  password: z.string().min(6, 'Password minimal 6 karakter').max(128),
  businessName: z.string().trim().min(2, 'Nama usaha minimal 2 karakter').max(120),
  businessCategory: businessCategorySchema,
  timezone: z.string().trim().min(3).default('Asia/Makassar'),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Email atau username wajib diisi'),
  password: z.string().min(1, 'Password wajib diisi'),
  totpCode: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
});

export const updateEmailSchema = z
  .string()
  .trim()
  .min(1, 'Alamat email wajib diisi')
  .email('Format email tidak valid')
  .max(160)
  .transform((v) => v.toLowerCase());

export const totpCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]+/g, ''))
  .refine((v) => /^\d{6}$/.test(v), 'Kode autentikator harus berupa 6 angka');

export const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,6}$/, 'PIN harus terdiri dari 4 hingga 6 angka');

export const createBusinessSchema = z.object({
  name: z.string().trim().min(2, 'Nama usaha minimal 2 karakter').max(120),
  category: businessCategorySchema,
  phone: z.string().trim().max(30).default(''),
  email: z.string().trim().email('Format email tidak valid').or(z.literal('')).default(''),
  address: z.string().trim().max(300).default(''),
  tax_id: z.string().trim().max(60).default(''),
  timezone: z.string().trim().min(3).default('Asia/Makassar'),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(2, 'Judul tugas minimal 2 karakter').max(200),
  description: z.string().trim().max(4000).default(''),
  priority: taskPrioritySchema.default('normal'),
  status: taskStatusSchema.default('todo'),
  assignee_member_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  due_date: z.string().nullable().default(null),
  start_date: z.string().nullable().default(null),
  label_ids: z.array(z.string()).default([]),
  estimated_minutes: z.number().int().min(0).max(100000).nullable().default(null),
  linked_entity_type: z
    .enum(['customer', 'sales_order', 'product', 'purchase_order', 'sop', 'automation'])
    .nullable()
    .default(null),
  linked_entity_id: z.string().nullable().default(null),
  recurrence: z
    .object({
      frequency: recurrenceFrequencySchema,
      interval_value: z.number().int().min(1).max(365).default(1),
      end_date: z.string().nullable().default(null),
    })
    .nullable()
    .optional(),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(2, 'Nama proyek minimal 2 karakter').max(160),
  description: z.string().trim().max(3000).default(''),
  target_description: z.string().trim().max(1000).default(''),
  start_date: z.string().nullable().default(null),
  end_date: z.string().nullable().default(null),
  status: projectStatusSchema.default('active'),
  budget_idr: z.number().int().min(0).nullable().default(null),
  notes: z.string().trim().max(4000).default(''),
  member_ids: z.array(z.string()).default([]),
});

export const createEventSchema = z.object({
  calendar_id: z.string().optional(),
  title: z.string().trim().min(2, 'Judul kegiatan minimal 2 karakter').max(180),
  description: z.string().trim().max(2000).default(''),
  start_at: z.string().min(10, 'Waktu mulai wajib diisi'),
  end_at: z.string().min(10, 'Waktu selesai wajib diisi'),
  all_day: z.boolean().default(false),
  location: z.string().trim().max(200).default(''),
  event_type: z.enum(['meeting', 'deadline', 'operational', 'reminder', 'personal']).default('operational'),
  linked_task_id: z.string().nullable().default(null),
  linked_project_id: z.string().nullable().default(null),
});

export const createMemberSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama anggota minimal 2 karakter').max(120),
  email: z
    .string()
    .trim()
    .min(1, 'Email anggota tim wajib diisi untuk verifikasi akun & notifikasi pesan')
    .email('Format email anggota tidak valid')
    .max(160)
    .transform((v) => v.toLowerCase()),
  email_notifications_enabled: z.boolean().default(true),
  phone: z.string().trim().max(30).default(''),
  job_title: z.string().trim().max(100).default('Staf'),
  role_code: roleCodeSchema.default('staff'),
  username: z.string().trim().min(3).max(40).optional(),
  password: z.string().min(6).max(128).optional(),
});

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, 'Nama pelanggan minimal 2 karakter').max(140),
  phone: z.string().trim().max(30).default(''),
  email: z.string().trim().email('Email tidak valid').or(z.literal('')).default(''),
  address: z.string().trim().max(300).default(''),
  segment: z.enum(['regular', 'vip', 'reseller', 'prospect']).default('regular'),
  notes: z.string().trim().max(2000).default(''),
});

export const createProductSchema = z.object({
  category_id: z.string().nullable().default(null),
  sku: z.string().trim().min(2, 'SKU minimal 2 karakter').max(64),
  name: z.string().trim().min(2, 'Nama produk minimal 2 karakter').max(160),
  unit: z.string().trim().min(1, 'Satuan wajib diisi').max(30).default('pcs'),
  stock_qty: z.number().int().min(0, 'Stok awal tidak boleh negatif').default(0),
  min_stock_qty: z.number().int().min(0, 'Stok minimum tidak boleh negatif').default(5),
  cost_price_idr: z.number().int().min(0, 'Harga beli tidak boleh negatif').default(0),
  sell_price_idr: z.number().int().min(0, 'Harga jual tidak boleh negatif').default(0),
});

export const createSalesOrderSchema = z.object({
  customer_id: z.string().nullable().default(null),
  customer_name: z.string().trim().min(1, 'Nama pelanggan wajib diisi').max(140),
  order_date: z.string().min(10),
  discount_idr: z.number().int().min(0).default(0),
  payment_status: z.enum(['unpaid', 'partial', 'paid']).default('unpaid'),
  processing_notes: z.string().trim().max(1000).default(''),
  items: z
    .array(
      z.object({
        product_id: z.string().nullable().default(null),
        product_name: z.string().trim().min(1),
        sku: z.string().trim().default('-'),
        quantity: z.number().int().min(1, 'Jumlah minimal 1'),
        unit: z.string().trim().default('pcs'),
        unit_price_idr: z.number().int().min(0),
      }),
    )
    .min(1, 'Pesanan harus memiliki minimal 1 produk'),
});

export const createFinanceTxSchema = z.object({
  cash_account_id: z.string().min(1, 'Akun kas wajib dipilih'),
  category_id: z.string().nullable().default(null),
  category_name: z.string().trim().min(1, 'Kategori wajib diisi').max(100),
  tx_type: z.enum(['income', 'expense', 'transfer']),
  amount_idr: z.number().int().positive('Nominal harus lebih besar dari Rp 0'),
  tx_date: z.string().min(10),
  description: z.string().trim().max(500).default(''),
  reference_type: z.enum(['sales_order', 'purchase_order', 'manual']).nullable().default('manual'),
  reference_id: z.string().nullable().default(null),
});

export const MAX_LOCAL_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB local attachment limit
export const ALLOWED_ATTACHMENT_MIMES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
] as const;

export function validateAttachmentFile(fileName: string, mimeType: string, sizeBytes: number): void {
  if (!fileName.trim()) {
    throw new ValidationError('Nama file lampiran tidak valid.');
  }
  if (sizeBytes > MAX_LOCAL_ATTACHMENT_BYTES) {
    throw new ValidationError('Ukuran lampiran lokal maksimal 2 MB.');
  }
  if (!ALLOWED_ATTACHMENT_MIMES.includes(mimeType as (typeof ALLOWED_ATTACHMENT_MIMES)[number])) {
    throw new ValidationError(
      `Tipe file "${mimeType}" tidak diizinkan. Gunakan PNG, JPG, WEBP, PDF, TXT, CSV, atau JSON.`,
    );
  }
}

export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const res = schema.safeParse(input);
  if (!res.success) {
    const firstIssue = res.error.issues[0];
    throw new ValidationError(firstIssue?.message ?? 'Data masukan tidak valid.', {
      issues: res.error.issues,
    });
  }
  return res.data;
}
