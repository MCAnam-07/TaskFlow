-- ============================================================================
-- TaskFlow UMKM — Supabase Online Multi-Device Sync Schema & RBAC RPCs
-- ============================================================================
-- 100% kompatibel dengan Supabase Free Tier ($0, tanpa kartu kredit, tanpa Edge Functions).
-- Cara pasang:
--   1. Buka proyek Supabase Anda -> menu "SQL Editor" -> "New query"
--   2. Tempel seluruh isi file ini -> klik "Run"
--   3. Salin Project URL dan Publishable Key (Settings -> API Keys) ke Vercel / TaskFlow Settings.
--
-- ARSITEKTUR KEAMANAN (OWNER FULL CONTROL):
--   - Seluruh tabel mengaktifkan Row-Level Security (RLS) dengan DENY ALL untuk akses langsung anon/public.
--   - Semua operasi klien berjalan lewat fungsi SECURITY DEFINER yang memverifikasi:
--       1. Hash SHA-256 token sesi perangkat (token mentah tidak pernah disimpan di database).
--       2. Status perangkat (tidak dicabut / revoked) & keaktifan anggota di usaha (business_id).
--       3. Role RBAC per tabel (Viewer = baca saja, Staff = operasional terbatas, Supervisor = manajemen
--          operasional, Administrator = admin non-owner, Owner = kendali penuh + cabut perangkat).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Workspaces (Identitas usaha & kepemilikan Owner)
CREATE TABLE IF NOT EXISTS public.taskflow_workspaces (
  business_id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  owner_member_id TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Makassar',
  currency TEXT NOT NULL DEFAULT 'IDR',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Sync Members (Cermin status & role anggota yang dikendalikan Owner)
CREATE TABLE IF NOT EXISTS public.taskflow_sync_members (
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  role_code TEXT NOT NULL CHECK (role_code IN ('owner', 'administrator', 'supervisor', 'staff', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified_at TIMESTAMPTZ,
  email_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, member_id)
);

-- Idempotent column upgrades for existing Supabase projects
ALTER TABLE public.taskflow_sync_members ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE public.taskflow_sync_members ADD COLUMN IF NOT EXISTS email_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.taskflow_sync_members ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_tf_sync_members_user
  ON public.taskflow_sync_members (business_id, user_id);

-- 3. Connected Team Devices (Perangkat aktif & remote kill-switch oleh Owner)
CREATE TABLE IF NOT EXISTS public.taskflow_sync_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT 'Perangkat TaskFlow',
  platform TEXT NOT NULL DEFAULT 'web',
  user_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  role_code TEXT NOT NULL CHECK (role_code IN ('owner', 'administrator', 'supervisor', 'staff', 'viewer')),
  session_token_hash TEXT NOT NULL UNIQUE,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_tf_sync_devices_biz
  ON public.taskflow_sync_devices (business_id, is_revoked);

-- 4. Team Invites (Kode undangan berbatas waktu & terikat role oleh Owner)
CREATE TABLE IF NOT EXISTS public.taskflow_team_invites (
  invite_code TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL,
  target_member_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  target_username TEXT NOT NULL DEFAULT '',
  target_email TEXT NOT NULL DEFAULT '',
  target_phone TEXT NOT NULL DEFAULT '',
  target_job_title TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL CHECK (target_role IN ('owner', 'administrator', 'supervisor', 'staff', 'viewer')),
  created_by_user_id TEXT NOT NULL,
  verification_pin_hash TEXT,
  failed_attempts INT NOT NULL DEFAULT 0,
  max_failed_attempts INT NOT NULL DEFAULT 5,
  locked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INT NOT NULL DEFAULT 1,
  used_count INT NOT NULL DEFAULT 0,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent column upgrades for existing Supabase projects
ALTER TABLE public.taskflow_team_invites ADD COLUMN IF NOT EXISTS verification_pin_hash TEXT;
ALTER TABLE public.taskflow_team_invites ADD COLUMN IF NOT EXISTS failed_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE public.taskflow_team_invites ADD COLUMN IF NOT EXISTS max_failed_attempts INT NOT NULL DEFAULT 5;
ALTER TABLE public.taskflow_team_invites ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tf_team_invites_biz
  ON public.taskflow_team_invites (business_id, is_revoked, expires_at);

-- 5. Sync Records (Penyimpanan delta seluruh tabel bisnis terisolasi per business_id)
CREATE TABLE IF NOT EXISTS public.taskflow_sync_records (
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  updated_by_user_id TEXT,
  updated_by_device_id TEXT,
  sync_seq BIGSERIAL NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, table_name, record_id)
);

CREATE INDEX IF NOT EXISTS idx_tf_sync_records_seq
  ON public.taskflow_sync_records (business_id, sync_seq);

-- ============================================================================
-- STRICT ROW-LEVEL SECURITY: Blokir semua akses tabel langsung dari browser!
-- ============================================================================
ALTER TABLE public.taskflow_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.taskflow_sync_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.taskflow_sync_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.taskflow_team_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.taskflow_sync_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.taskflow_workspaces FROM anon, authenticated;
REVOKE ALL ON public.taskflow_sync_members FROM anon, authenticated;
REVOKE ALL ON public.taskflow_sync_devices FROM anon, authenticated;
REVOKE ALL ON public.taskflow_team_invites FROM anon, authenticated;
REVOKE ALL ON public.taskflow_sync_records FROM anon, authenticated;

-- ============================================================================
-- HELPER FUNCTIONS (Internal)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_hash_token(p_token TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = public, extensions
AS $$
  SELECT encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

CREATE OR REPLACE FUNCTION public.tf_is_syncable_table(p_table TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT p_table IN (
    'businesses', 'business_settings', 'business_members',
    'tasks', 'task_checklists', 'task_comments', 'task_attachments', 'task_labels',
    'projects', 'project_members',
    'calendars', 'events', 'reminders', 'recurring_schedules',
    'notes', 'sop_documents', 'sop_steps',
    'automation_rules', 'automation_triggers', 'automation_conditions', 'automation_actions', 'automation_logs',
    'customers', 'customer_interactions', 'follow_ups',
    'sales_orders', 'sales_order_items', 'sales_activities',
    'products', 'product_categories', 'stock_movements', 'stock_alerts',
    'suppliers', 'purchase_requests', 'purchase_orders', 'goods_receipts',
    'cash_accounts', 'financial_transactions', 'expense_categories', 'budgets',
    'audit_logs'
  );
$$;

-- Server-side RBAC enforcement per role & table
CREATE OR REPLACE FUNCTION public.tf_role_can_write_table(p_role TEXT, p_table TEXT)
RETURNS BOOLEAN
LANGUAGE PLPGSQL
IMMUTABLE
AS $$
BEGIN
  IF NOT public.tf_is_syncable_table(p_table) THEN
    RETURN FALSE;
  END IF;

  IF p_role = 'owner' THEN
    RETURN TRUE;
  END IF;

  IF p_role = 'administrator' THEN
    RETURN p_table <> 'businesses';
  END IF;

  IF p_role = 'supervisor' THEN
    RETURN p_table NOT IN ('businesses', 'business_settings', 'business_members');
  END IF;

  IF p_role = 'staff' THEN
    RETURN p_table IN (
      'tasks', 'task_checklists', 'task_comments', 'task_attachments', 'task_labels',
      'events', 'reminders',
      'notes',
      'customers', 'customer_interactions', 'follow_ups',
      'sales_orders', 'sales_order_items', 'sales_activities',
      'stock_movements', 'stock_alerts',
      'goods_receipts',
      'audit_logs'
    );
  END IF;

  -- viewer = read-only!
  RETURN FALSE;
END;
$$;

-- ============================================================================
-- PUBLIC RPC 1: Health check & schema verification
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_ping()
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT jsonb_build_object(
    'ok', TRUE,
    'service', 'TaskFlow UMKM Cloud Sync',
    'schema_version', 1,
    'server_time', NOW()
  );
$$;

-- ============================================================================
-- PUBLIC RPC 2: Owner registers / activates workspace online sync
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_register_workspace(
  p_business_id TEXT,
  p_business_name TEXT,
  p_owner_user_id TEXT,
  p_owner_member_id TEXT,
  p_owner_name TEXT,
  p_owner_username TEXT,
  p_owner_email TEXT,
  p_timezone TEXT,
  p_device_id TEXT,
  p_device_name TEXT,
  p_platform TEXT,
  p_session_token TEXT,
  p_existing_session_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_existing public.taskflow_workspaces%ROWTYPE;
  v_auth_device public.taskflow_sync_devices%ROWTYPE;
  v_new_hash TEXT;
BEGIN
  IF length(coalesce(p_session_token, '')) < 24 THEN
    RAISE EXCEPTION 'Token sesi tidak valid.';
  END IF;

  v_new_hash := public.tf_hash_token(p_session_token);

  SELECT * INTO v_existing
  FROM public.taskflow_workspaces
  WHERE business_id = p_business_id;

  IF FOUND THEN
    -- Prevent takeover: existing workspace requires valid non-revoked Owner token
    SELECT * INTO v_auth_device
    FROM public.taskflow_sync_devices
    WHERE business_id = p_business_id
      AND session_token_hash = public.tf_hash_token(coalesce(p_existing_session_token, p_session_token))
      AND role_code = 'owner'
      AND is_revoked = FALSE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ruang kerja usaha ini sudah terdaftar di Supabase oleh Owner lain atau sesi Owner tidak cocok.';
    END IF;

    UPDATE public.taskflow_workspaces
    SET business_name = p_business_name,
        owner_name = p_owner_name,
        owner_email = p_owner_email,
        timezone = coalesce(nullif(p_timezone, ''), 'Asia/Makassar'),
        updated_at = NOW()
    WHERE business_id = p_business_id;
  ELSE
    INSERT INTO public.taskflow_workspaces (
      business_id, business_name, owner_user_id, owner_member_id,
      owner_name, owner_email, timezone
    ) VALUES (
      p_business_id, p_business_name, p_owner_user_id, p_owner_member_id,
      p_owner_name, p_owner_email, coalesce(nullif(p_timezone, ''), 'Asia/Makassar')
    );
  END IF;

  INSERT INTO public.taskflow_sync_members (
    business_id, member_id, user_id, full_name, username, email, job_title, role_code, is_active, updated_at
  ) VALUES (
    p_business_id, p_owner_member_id, p_owner_user_id, p_owner_name,
    coalesce(p_owner_username, ''), coalesce(p_owner_email, ''), 'Pemilik Usaha', 'owner', TRUE, NOW()
  )
  ON CONFLICT (business_id, member_id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      username = EXCLUDED.username,
      email = EXCLUDED.email,
      role_code = 'owner',
      is_active = TRUE,
      updated_at = NOW();

  INSERT INTO public.taskflow_sync_devices (
    business_id, device_id, device_name, platform, user_id, member_id,
    role_code, session_token_hash, is_revoked, last_sync_at, updated_at
  ) VALUES (
    p_business_id, p_device_id, coalesce(p_device_name, 'Perangkat Owner'),
    coalesce(p_platform, 'web'), p_owner_user_id, p_owner_member_id,
    'owner', v_new_hash, FALSE, NOW(), NOW()
  )
  ON CONFLICT (business_id, device_id) DO UPDATE
  SET device_name = EXCLUDED.device_name,
      platform = EXCLUDED.platform,
      session_token_hash = EXCLUDED.session_token_hash,
      is_revoked = FALSE,
      last_sync_at = NOW(),
      updated_at = NOW();

  RETURN jsonb_build_object(
    'ok', TRUE,
    'business_id', p_business_id,
    'role_code', 'owner'
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 3: Owner / Admin creates a role-bound verification code invite
-- ============================================================================
DROP FUNCTION IF EXISTS public.tf_create_invite(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.tf_create_invite(
  p_business_id TEXT,
  p_session_token TEXT,
  p_invite_code TEXT,
  p_target_user_id TEXT,
  p_target_member_id TEXT,
  p_target_name TEXT,
  p_target_username TEXT,
  p_target_email TEXT,
  p_target_phone TEXT,
  p_target_job_title TEXT,
  p_target_role TEXT,
  p_expires_hours INT DEFAULT 24,
  p_max_uses INT DEFAULT 1,
  p_verification_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller public.taskflow_sync_devices%ROWTYPE;
  v_expires TIMESTAMPTZ;
  v_clean_code TEXT;
  v_clean_pin TEXT;
  v_pin_hash TEXT;
BEGIN
  SELECT * INTO v_caller
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi perangkat tidak valid atau sudah dicabut oleh Owner.';
  END IF;

  IF v_caller.role_code NOT IN ('owner', 'administrator') THEN
    RAISE EXCEPTION 'Hanya Owner atau Administrator yang dapat membuat kode undangan tim.';
  END IF;

  IF v_caller.role_code = 'administrator' AND p_target_role = 'owner' THEN
    RAISE EXCEPTION 'Administrator tidak dapat menerbitkan undangan dengan peran Owner.';
  END IF;

  IF p_target_role NOT IN ('owner', 'administrator', 'supervisor', 'staff', 'viewer') THEN
    RAISE EXCEPTION 'Role tujuan tidak valid.';
  END IF;

  v_clean_code := upper(trim(coalesce(p_invite_code, '')));
  IF length(v_clean_code) < 6 THEN
    RAISE EXCEPTION 'Kode undangan tidak valid.';
  END IF;

  v_clean_pin := regexp_replace(coalesce(p_verification_pin, ''), '\s+', '', 'g');
  IF v_clean_pin <> '' THEN
    IF v_clean_pin !~ '^\d{6}$' THEN
      RAISE EXCEPTION 'PIN verifikasi undangan harus terdiri dari 6 angka.';
    END IF;
    v_pin_hash := public.tf_hash_token(v_clean_code || ':' || v_clean_pin);
  ELSE
    v_pin_hash := NULL;
  END IF;

  v_expires := NOW() + make_interval(hours => GREATEST(1, LEAST(coalesce(p_expires_hours, 24), 720)));

  -- Upsert member record so server knows their authoritative role & active state
  INSERT INTO public.taskflow_sync_members (
    business_id, member_id, user_id, full_name, username, email, phone, job_title, role_code, is_active, updated_at
  ) VALUES (
    p_business_id, p_target_member_id, p_target_user_id, p_target_name,
    coalesce(p_target_username, ''), coalesce(p_target_email, ''),
    coalesce(p_target_phone, ''), coalesce(p_target_job_title, 'Anggota'),
    p_target_role, TRUE, NOW()
  )
  ON CONFLICT (business_id, member_id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      username = EXCLUDED.username,
      email = EXCLUDED.email,
      phone = EXCLUDED.phone,
      job_title = EXCLUDED.job_title,
      role_code = EXCLUDED.role_code,
      is_active = TRUE,
      updated_at = NOW();

  INSERT INTO public.taskflow_team_invites (
    invite_code, business_id, target_user_id, target_member_id, target_name,
    target_username, target_email, target_phone, target_job_title, target_role,
    created_by_user_id, verification_pin_hash, failed_attempts, max_failed_attempts,
    locked_at, expires_at, max_uses, used_count, is_revoked
  ) VALUES (
    v_clean_code, p_business_id, p_target_user_id, p_target_member_id, p_target_name,
    coalesce(p_target_username, ''), coalesce(p_target_email, ''),
    coalesce(p_target_phone, ''), coalesce(p_target_job_title, 'Anggota'), p_target_role,
    v_caller.user_id, v_pin_hash, 0, 5, NULL,
    v_expires, GREATEST(1, LEAST(coalesce(p_max_uses, 1), 10)), 0, FALSE
  );

  RETURN jsonb_build_object(
    'ok', TRUE,
    'invite_code', v_clean_code,
    'requires_pin', v_pin_hash IS NOT NULL,
    'expires_at', v_expires
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.tf_mask_email(p_email TEXT)
RETURNS TEXT
LANGUAGE PLPGSQL
IMMUTABLE
SET search_path = public, extensions
AS $$
DECLARE
  v_clean TEXT;
  v_at INT;
  v_local TEXT;
  v_domain TEXT;
BEGIN
  v_clean := lower(trim(coalesce(p_email, '')));
  v_at := position('@' IN v_clean);
  IF v_at <= 1 THEN
    RETURN '';
  END IF;
  v_local := substring(v_clean FROM 1 FOR v_at - 1);
  v_domain := substring(v_clean FROM v_at + 1);
  IF length(v_local) <= 2 THEN
    RETURN left(v_local, 1) || '***@' || v_domain;
  END IF;
  RETURN left(v_local, 2) || '***' || right(v_local, 1) || '@' || v_domain;
END;
$$;

-- ============================================================================
-- PUBLIC RPC 3B: Safe preview of a short verification invite code (no data leaked)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_preview_invite(
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_code TEXT;
  v_inv public.taskflow_team_invites%ROWTYPE;
  v_ws public.taskflow_workspaces%ROWTYPE;
  v_mem public.taskflow_sync_members%ROWTYPE;
  v_email TEXT;
BEGIN
  v_clean_code := upper(trim(coalesce(p_invite_code, '')));
  SELECT * INTO v_inv
  FROM public.taskflow_team_invites
  WHERE invite_code = v_clean_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'NOT_FOUND', 'message', 'Kode undangan tidak ditemukan.');
  END IF;

  IF v_inv.locked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'INVITE_LOCKED', 'message', 'Kode undangan ini terkunci otomatis karena terlalu banyak percobaan PIN salah. Minta kode baru ke Owner.');
  END IF;

  IF v_inv.is_revoked THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'REVOKED', 'message', 'Kode undangan ini telah dibatalkan oleh Owner.');
  END IF;

  IF v_inv.expires_at < NOW() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'EXPIRED', 'message', 'Kode undangan sudah kedaluwarsa. Minta kode baru kepada Owner.');
  END IF;

  IF v_inv.used_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'EXHAUSTED', 'message', 'Kode undangan ini sudah pernah digunakan. Minta kode baru kepada Owner.');
  END IF;

  SELECT * INTO v_ws
  FROM public.taskflow_workspaces
  WHERE business_id = v_inv.business_id;

  SELECT * INTO v_mem
  FROM public.taskflow_sync_members
  WHERE business_id = v_inv.business_id
    AND member_id = v_inv.target_member_id;

  IF FOUND AND v_mem.is_active = FALSE THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'MEMBER_INACTIVE', 'message', 'Akun anggota ini sedang dinonaktifkan oleh Owner.');
  END IF;

  v_email := lower(trim(coalesce(nullif(trim(v_mem.email), ''), nullif(trim(v_inv.target_email), ''), '')));

  RETURN jsonb_build_object(
    'ok', TRUE,
    'invite_code', v_inv.invite_code,
    'business_name', coalesce(v_ws.business_name, 'Workspace UMKM'),
    'target_name', coalesce(v_mem.full_name, v_inv.target_name),
    'target_username', coalesce(nullif(v_mem.username, ''), v_inv.target_username),
    'target_role', coalesce(v_mem.role_code, v_inv.target_role),
    'has_email', v_email <> '',
    'target_email_masked', public.tf_mask_email(v_email),
    'requires_pin', v_inv.verification_pin_hash IS NOT NULL,
    'expires_at', v_inv.expires_at,
    'remaining_attempts', GREATEST(0, coalesce(v_inv.max_failed_attempts, 5) - coalesce(v_inv.failed_attempts, 0))
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 4: Team member redeems invite with verification PIN + brute-force lock
-- ============================================================================
DROP FUNCTION IF EXISTS public.tf_redeem_invite(TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.tf_redeem_invite(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.tf_redeem_invite(
  p_invite_code TEXT,
  p_device_id TEXT,
  p_device_name TEXT,
  p_platform TEXT,
  p_new_session_token TEXT,
  p_verification_pin TEXT DEFAULT NULL,
  p_member_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_code TEXT;
  v_clean_pin TEXT;
  v_inv public.taskflow_team_invites%ROWTYPE;
  v_ws public.taskflow_workspaces%ROWTYPE;
  v_mem public.taskflow_sync_members%ROWTYPE;
  v_effective_role TEXT;
  v_final_email TEXT;
  v_next_failed INT;
  v_max_failed INT;
BEGIN
  IF length(coalesce(p_new_session_token, '')) < 24 THEN
    RAISE EXCEPTION 'Token sesi perangkat baru tidak valid.';
  END IF;

  v_clean_code := upper(trim(coalesce(p_invite_code, '')));
  SELECT * INTO v_inv
  FROM public.taskflow_team_invites
  WHERE invite_code = v_clean_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'NOT_FOUND', 'message', 'Kode undangan tidak ditemukan.');
  END IF;

  IF v_inv.locked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'INVITE_LOCKED', 'message', 'Kode undangan ini terkunci permanen karena 5x kesalahan PIN verifikasi. Minta Owner menerbitkan kode baru.');
  END IF;

  IF v_inv.is_revoked THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'REVOKED', 'message', 'Kode undangan ini telah dibatalkan oleh Owner.');
  END IF;

  IF v_inv.expires_at < NOW() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'EXPIRED', 'message', 'Kode undangan sudah kedaluwarsa. Minta kode baru kepada Owner.');
  END IF;

  IF v_inv.used_count >= v_inv.max_uses THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'EXHAUSTED', 'message', 'Kode undangan ini sudah pernah digunakan. Minta kode baru kepada Owner.');
  END IF;

  -- Enforce 6-digit verification PIN with persistent brute-force counter (commits on JSON return!)
  IF v_inv.verification_pin_hash IS NOT NULL THEN
    v_clean_pin := regexp_replace(coalesce(p_verification_pin, ''), '\s+', '', 'g');
    IF v_clean_pin = '' OR public.tf_hash_token(v_inv.invite_code || ':' || v_clean_pin) <> v_inv.verification_pin_hash THEN
      v_max_failed := GREATEST(1, coalesce(v_inv.max_failed_attempts, 5));
      v_next_failed := coalesce(v_inv.failed_attempts, 0) + 1;
      IF v_next_failed >= v_max_failed THEN
        UPDATE public.taskflow_team_invites
        SET failed_attempts = v_next_failed,
            is_revoked = TRUE,
            locked_at = NOW()
        WHERE invite_code = v_inv.invite_code;
        RETURN jsonb_build_object(
          'ok', FALSE,
          'error_code', 'INVITE_LOCKED',
          'remaining_attempts', 0,
          'message', 'PIN verifikasi salah terlalu banyak (5x). Demi keamanan data usaha, kode undangan ini langsung dikunci permanen — minta Owner membuat kode baru.'
        );
      ELSE
        UPDATE public.taskflow_team_invites
        SET failed_attempts = v_next_failed
        WHERE invite_code = v_inv.invite_code;
        RETURN jsonb_build_object(
          'ok', FALSE,
          'error_code', 'INVALID_PIN',
          'remaining_attempts', v_max_failed - v_next_failed,
          'message', format('PIN verifikasi 6 angka salah. Sisa percobaan: %s kali sebelum kode dikunci otomatis.', v_max_failed - v_next_failed)
        );
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_ws
  FROM public.taskflow_workspaces
  WHERE business_id = v_inv.business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'WORKSPACE_MISSING', 'message', 'Ruang kerja usaha tidak ditemukan di server.');
  END IF;

  SELECT * INTO v_mem
  FROM public.taskflow_sync_members
  WHERE business_id = v_inv.business_id
    AND member_id = v_inv.target_member_id;

  IF FOUND AND v_mem.is_active = FALSE THEN
    RETURN jsonb_build_object('ok', FALSE, 'error_code', 'MEMBER_INACTIVE', 'message', 'Akun anggota ini sedang dinonaktifkan oleh Owner.');
  END IF;

  v_effective_role := coalesce(v_mem.role_code, v_inv.target_role);
  v_final_email := lower(trim(coalesce(
    nullif(trim(v_mem.email), ''),
    nullif(trim(v_inv.target_email), ''),
    nullif(trim(p_member_email), ''),
    ''
  )));

  -- Backfill email on sync_members if legacy invite had no email and member provided one
  IF FOUND AND coalesce(trim(v_mem.email), '') = '' AND v_final_email <> '' THEN
    UPDATE public.taskflow_sync_members
    SET email = v_final_email, updated_at = NOW()
    WHERE business_id = v_inv.business_id
      AND member_id = v_inv.target_member_id;
  END IF;

  INSERT INTO public.taskflow_sync_devices (
    business_id, device_id, device_name, platform, user_id, member_id,
    role_code, session_token_hash, is_revoked, last_sync_at, updated_at
  ) VALUES (
    v_inv.business_id, p_device_id, coalesce(p_device_name, 'Perangkat Anggota'),
    coalesce(p_platform, 'web'), v_inv.target_user_id, v_inv.target_member_id,
    v_effective_role, public.tf_hash_token(p_new_session_token), FALSE, NOW(), NOW()
  )
  ON CONFLICT (business_id, device_id) DO UPDATE
  SET device_name = EXCLUDED.device_name,
      platform = EXCLUDED.platform,
      user_id = EXCLUDED.user_id,
      member_id = EXCLUDED.member_id,
      role_code = EXCLUDED.role_code,
      session_token_hash = EXCLUDED.session_token_hash,
      is_revoked = FALSE,
      last_sync_at = NOW(),
      updated_at = NOW();

  UPDATE public.taskflow_team_invites
  SET used_count = used_count + 1
  WHERE invite_code = v_inv.invite_code;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'workspace', jsonb_build_object(
      'business_id', v_ws.business_id,
      'business_name', v_ws.business_name,
      'timezone', v_ws.timezone,
      'currency', v_ws.currency,
      'owner_name', v_ws.owner_name
    ),
    'member', jsonb_build_object(
      'user_id', v_inv.target_user_id,
      'member_id', v_inv.target_member_id,
      'full_name', coalesce(v_mem.full_name, v_inv.target_name),
      'username', coalesce(nullif(v_mem.username, ''), v_inv.target_username),
      'email', v_final_email,
      'email_verified_at', v_mem.email_verified_at,
      'email_notifications_enabled', coalesce(v_mem.email_notifications_enabled, TRUE),
      'phone', coalesce(v_mem.phone, v_inv.target_phone),
      'job_title', coalesce(v_mem.job_title, v_inv.target_job_title),
      'role_code', v_effective_role
    )
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 5: Push local delta changes (with server-side RBAC + Owner protection)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_push_changes(
  p_business_id TEXT,
  p_session_token TEXT,
  p_changes JSONB
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
  v_member public.taskflow_sync_members%ROWTYPE;
  v_effective_role TEXT;
  v_item JSONB;
  v_table TEXT;
  v_record_id TEXT;
  v_payload JSONB;
  v_version INT;
  v_updated_at TEXT;
  v_deleted_at TEXT;
  v_existing public.taskflow_sync_records%ROWTYPE;
  v_accepted INT := 0;
  v_rejected JSONB := '[]'::JSONB;
  v_latest_seq BIGINT := 0;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak ditemukan.';
  END IF;

  SELECT * INTO v_member
  FROM public.taskflow_sync_members
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  IF v_device.is_revoked OR (FOUND AND v_member.is_active = FALSE) THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'is_revoked', TRUE,
      'server_role', coalesce(v_member.role_code, v_device.role_code),
      'accepted', 0,
      'rejected', '[]'::JSONB,
      'latest_seq', 0
    );
  END IF;

  v_effective_role := coalesce(v_member.role_code, v_device.role_code);

  IF jsonb_typeof(p_changes) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_changes)
    LOOP
      v_table := v_item->>'table_name';
      v_record_id := v_item->>'record_id';
      v_payload := v_item->'payload';
      v_version := coalesce((v_item->>'version')::INT, 1);
      v_updated_at := coalesce(v_item->>'updated_at', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
      v_deleted_at := v_item->>'deleted_at';

      IF v_table IS NULL OR v_record_id IS NULL OR v_payload IS NULL THEN
        CONTINUE;
      END IF;

      -- 1. Enforce strict business_id isolation
      IF v_table = 'businesses' THEN
        IF v_record_id <> p_business_id THEN
          v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'tenant_isolation');
          CONTINUE;
        END IF;
      ELSIF coalesce(v_payload->>'business_id', '') <> p_business_id THEN
        v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'tenant_isolation');
        CONTINUE;
      END IF;

      -- 2. Enforce database-level RBAC by role & table
      IF NOT public.tf_role_can_write_table(v_effective_role, v_table) THEN
        v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'role_denied');
        CONTINUE;
      END IF;

      -- 3. Protect Owner membership from non-owner edits
      IF v_table = 'business_members' AND v_effective_role <> 'owner' THEN
        IF coalesce(v_payload->>'role_code', '') = 'owner' THEN
          v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'owner_protected');
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.taskflow_sync_members
          WHERE business_id = p_business_id AND member_id = v_record_id AND role_code = 'owner'
        ) THEN
          v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'owner_protected');
          CONTINUE;
        END IF;
      END IF;

      -- 4. Optimistic concurrency check (accept newer version or newer timestamp)
      SELECT * INTO v_existing
      FROM public.taskflow_sync_records
      WHERE business_id = p_business_id
        AND table_name = v_table
        AND record_id = v_record_id;

      IF FOUND THEN
        IF v_version < v_existing.version AND v_updated_at <= v_existing.updated_at THEN
          v_rejected := v_rejected || jsonb_build_object('table_name', v_table, 'record_id', v_record_id, 'reason', 'stale_version');
          CONTINUE;
        END IF;

        UPDATE public.taskflow_sync_records
        SET payload = v_payload,
            version = GREATEST(v_version, v_existing.version),
            updated_at = v_updated_at,
            deleted_at = v_deleted_at,
            updated_by_user_id = v_device.user_id,
            updated_by_device_id = v_device.device_id,
            sync_seq = nextval(pg_get_serial_sequence('public.taskflow_sync_records', 'sync_seq')),
            server_updated_at = NOW()
        WHERE business_id = p_business_id
          AND table_name = v_table
          AND record_id = v_record_id;
      ELSE
        INSERT INTO public.taskflow_sync_records (
          business_id, table_name, record_id, payload, version, updated_at, deleted_at,
          updated_by_user_id, updated_by_device_id
        ) VALUES (
          p_business_id, v_table, v_record_id, v_payload, v_version, v_updated_at, v_deleted_at,
          v_device.user_id, v_device.device_id
        );
      END IF;

      -- Keep taskflow_sync_members mirrored when business_members updates are pushed by Owner/Admin
      IF v_table = 'business_members' THEN
        INSERT INTO public.taskflow_sync_members (
          business_id, member_id, user_id, full_name, email, phone, job_title, role_code, is_active, updated_at
        ) VALUES (
          p_business_id,
          v_record_id,
          coalesce(v_payload->>'user_id', ''),
          coalesce(v_payload->>'full_name', ''),
          coalesce(v_payload->>'email', ''),
          coalesce(v_payload->>'phone', ''),
          coalesce(v_payload->>'job_title', ''),
          coalesce(v_payload->>'role_code', 'staff'),
          coalesce((v_payload->>'is_active')::BOOLEAN, TRUE) AND (v_deleted_at IS NULL),
          NOW()
        )
        ON CONFLICT (business_id, member_id) DO UPDATE
        SET full_name = EXCLUDED.full_name,
            email = EXCLUDED.email,
            phone = EXCLUDED.phone,
            job_title = EXCLUDED.job_title,
            role_code = EXCLUDED.role_code,
            is_active = EXCLUDED.is_active,
            updated_at = NOW();
      END IF;

      v_accepted := v_accepted + 1;
    END LOOP;
  END IF;

  UPDATE public.taskflow_sync_devices
  SET last_sync_at = NOW(), role_code = v_effective_role, updated_at = NOW()
  WHERE id = v_device.id;

  SELECT coalesce(MAX(sync_seq), 0) INTO v_latest_seq
  FROM public.taskflow_sync_records
  WHERE business_id = p_business_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'is_revoked', FALSE,
    'server_role', v_effective_role,
    'accepted', v_accepted,
    'rejected', v_rejected,
    'latest_seq', v_latest_seq
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 6: Pull incremental changes since last sequence (strict business isolation)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_pull_changes(
  p_business_id TEXT,
  p_session_token TEXT,
  p_since_seq BIGINT DEFAULT 0,
  p_limit INT DEFAULT 500
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
  v_member public.taskflow_sync_members%ROWTYPE;
  v_ws public.taskflow_workspaces%ROWTYPE;
  v_effective_role TEXT;
  v_safe_limit INT;
  v_records JSONB;
  v_latest_seq BIGINT;
  v_total_remaining INT;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak ditemukan.';
  END IF;

  SELECT * INTO v_member
  FROM public.taskflow_sync_members
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  v_effective_role := coalesce(v_member.role_code, v_device.role_code);

  IF v_device.is_revoked OR (FOUND AND v_member.is_active = FALSE) THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'is_revoked', TRUE,
      'server_role', v_effective_role,
      'records', '[]'::JSONB,
      'latest_seq', coalesce(p_since_seq, 0),
      'has_more', FALSE
    );
  END IF;

  SELECT * INTO v_ws
  FROM public.taskflow_workspaces
  WHERE business_id = p_business_id;

  v_safe_limit := GREATEST(1, LEAST(coalesce(p_limit, 500), 1000));

  SELECT
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'table_name', r.table_name,
          'record_id', r.record_id,
          'payload', r.payload,
          'version', r.version,
          'updated_at', r.updated_at,
          'deleted_at', r.deleted_at,
          'sync_seq', r.sync_seq
        )
        ORDER BY r.sync_seq ASC
      ),
      '[]'::JSONB
    ),
    coalesce(MAX(r.sync_seq), coalesce(p_since_seq, 0))
  INTO v_records, v_latest_seq
  FROM (
    SELECT table_name, record_id, payload, version, updated_at, deleted_at, sync_seq
    FROM public.taskflow_sync_records
    WHERE business_id = p_business_id
      AND sync_seq > coalesce(p_since_seq, 0)
    ORDER BY sync_seq ASC
    LIMIT v_safe_limit
  ) r;

  SELECT COUNT(*) INTO v_total_remaining
  FROM public.taskflow_sync_records
  WHERE business_id = p_business_id
    AND sync_seq > v_latest_seq;

  UPDATE public.taskflow_sync_devices
  SET last_sync_at = NOW(), role_code = v_effective_role, updated_at = NOW()
  WHERE id = v_device.id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'is_revoked', FALSE,
    'server_role', v_effective_role,
    'workspace', jsonb_build_object(
      'business_id', v_ws.business_id,
      'business_name', v_ws.business_name,
      'timezone', v_ws.timezone
    ),
    'records', v_records,
    'latest_seq', v_latest_seq,
    'has_more', (v_total_remaining > 0)
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 7: Owner / Admin inspects connected team devices & pending invites
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_owner_overview(
  p_business_id TEXT,
  p_session_token TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller public.taskflow_sync_devices%ROWTYPE;
  v_devices JSONB;
  v_invites JSONB;
BEGIN
  SELECT * INTO v_caller
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND OR v_caller.role_code NOT IN ('owner', 'administrator') THEN
    RAISE EXCEPTION 'Hanya Owner atau Administrator yang dapat melihat perangkat tim.';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'device_id', d.device_id,
        'device_name', d.device_name,
        'platform', d.platform,
        'user_id', d.user_id,
        'member_id', d.member_id,
        'member_name', coalesce(m.full_name, d.device_name),
        'role_code', coalesce(m.role_code, d.role_code),
        'is_revoked', d.is_revoked,
        'last_sync_at', d.last_sync_at,
        'created_at', d.created_at
      )
      ORDER BY d.created_at DESC
    ),
    '[]'::JSONB
  )
  INTO v_devices
  FROM public.taskflow_sync_devices d
  LEFT JOIN public.taskflow_sync_members m
    ON m.business_id = d.business_id AND m.member_id = d.member_id
  WHERE d.business_id = p_business_id;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'invite_code', i.invite_code,
        'target_member_id', i.target_member_id,
        'target_name', i.target_name,
        'target_role', i.target_role,
        'expires_at', i.expires_at,
        'max_uses', i.max_uses,
        'used_count', i.used_count,
        'is_revoked', i.is_revoked,
        'requires_pin', (i.verification_pin_hash IS NOT NULL),
        'failed_attempts', coalesce(i.failed_attempts, 0),
        'max_failed_attempts', coalesce(i.max_failed_attempts, 5),
        'locked_at', i.locked_at,
        'created_at', i.created_at
      )
      ORDER BY i.created_at DESC
    ),
    '[]'::JSONB
  )
  INTO v_invites
  FROM public.taskflow_team_invites i
  WHERE i.business_id = p_business_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'devices', v_devices,
    'invites', v_invites
  );
END;
$$;

-- ============================================================================
-- PUBLIC RPC 8: Owner remote kill-switch (revoke any team device immediately)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_owner_revoke_device(
  p_business_id TEXT,
  p_session_token TEXT,
  p_target_device_id TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_caller
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND OR v_caller.role_code <> 'owner' THEN
    RAISE EXCEPTION 'Hanya Owner yang berhak mencabut akses perangkat tim.';
  END IF;

  IF v_caller.device_id = p_target_device_id THEN
    RAISE EXCEPTION 'Tidak dapat mencabut perangkat Owner yang sedang digunakan saat ini.';
  END IF;

  UPDATE public.taskflow_sync_devices
  SET is_revoked = TRUE, updated_at = NOW()
  WHERE business_id = p_business_id
    AND device_id = p_target_device_id;

  RETURN jsonb_build_object('ok', TRUE, 'revoked_device_id', p_target_device_id);
END;
$$;

-- ============================================================================
-- PUBLIC RPC 9: Owner updates member role or deactivates member remotely
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_owner_update_member_access(
  p_business_id TEXT,
  p_session_token TEXT,
  p_target_member_id TEXT,
  p_new_role TEXT,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_caller
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND OR v_caller.role_code <> 'owner' THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah hak akses anggota di server.';
  END IF;

  IF v_caller.member_id = p_target_member_id AND (p_new_role <> 'owner' OR p_is_active = FALSE) THEN
    RAISE EXCEPTION 'Owner aktif tidak dapat menurunkan atau menonaktifkan dirinya sendiri.';
  END IF;

  UPDATE public.taskflow_sync_members
  SET role_code = p_new_role,
      is_active = p_is_active,
      updated_at = NOW()
  WHERE business_id = p_business_id
    AND member_id = p_target_member_id;

  UPDATE public.taskflow_sync_devices
  SET role_code = p_new_role,
      is_revoked = CASE WHEN p_is_active = FALSE THEN TRUE ELSE is_revoked END,
      updated_at = NOW()
  WHERE business_id = p_business_id
    AND member_id = p_target_member_id;

  RETURN jsonb_build_object('ok', TRUE, 'member_id', p_target_member_id, 'role_code', p_new_role, 'is_active', p_is_active);
END;
$$;

-- ============================================================================
-- PUBLIC RPC 10: Owner revokes a pending invite code
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_owner_revoke_invite(
  p_business_id TEXT,
  p_session_token TEXT,
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_caller
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND OR v_caller.role_code NOT IN ('owner', 'administrator') THEN
    RAISE EXCEPTION 'Hanya Owner atau Administrator yang dapat membatalkan kode undangan.';
  END IF;

  UPDATE public.taskflow_team_invites
  SET is_revoked = TRUE
  WHERE business_id = p_business_id
    AND invite_code = upper(trim(p_invite_code));

  RETURN jsonb_build_object('ok', TRUE, 'revoked_invite_code', p_invite_code);
END;
$$;

-- ============================================================================
-- PUBLIC RPC 10B: Any active member (Owner / Admin / Supervisor / Staff / Viewer)
-- updates ONLY their own email, verification status, email notification toggle & 2FA flag.
-- Strictly scoped to v_device.member_id so non-owners can NEVER escalate role_code!
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_update_my_email_prefs(
  p_business_id TEXT,
  p_session_token TEXT,
  p_email TEXT DEFAULT NULL,
  p_email_verified_at TIMESTAMPTZ DEFAULT NULL,
  p_email_notifications_enabled BOOLEAN DEFAULT NULL,
  p_totp_enabled BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
  v_member public.taskflow_sync_members%ROWTYPE;
  v_clean_email TEXT;
  v_next_email TEXT;
  v_next_verified TIMESTAMPTZ;
  v_next_notif BOOLEAN;
  v_next_totp BOOLEAN;
  v_rec public.taskflow_sync_records%ROWTYPE;
  v_now_iso TEXT;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak valid atau perangkat telah dicabut.';
  END IF;

  SELECT * INTO v_member
  FROM public.taskflow_sync_members
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profil anggota sinkronisasi tidak ditemukan.';
  END IF;

  IF v_member.is_active = FALSE THEN
    RAISE EXCEPTION 'Akun anggota ini sedang dinonaktifkan oleh Owner.';
  END IF;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  IF v_clean_email <> '' THEN
    IF v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'Format alamat email tidak valid.';
    END IF;
    v_next_email := v_clean_email;
    IF lower(trim(coalesce(v_member.email, ''))) <> v_clean_email THEN
      v_next_verified := p_email_verified_at;
    ELSE
      v_next_verified := coalesce(p_email_verified_at, v_member.email_verified_at);
    END IF;
  ELSE
    v_next_email := v_member.email;
    v_next_verified := coalesce(p_email_verified_at, v_member.email_verified_at);
  END IF;

  v_next_notif := coalesce(p_email_notifications_enabled, v_member.email_notifications_enabled, TRUE);
  v_next_totp := coalesce(p_totp_enabled, v_member.totp_enabled, FALSE);

  UPDATE public.taskflow_sync_members
  SET email = v_next_email,
      email_verified_at = v_next_verified,
      email_notifications_enabled = v_next_notif,
      totp_enabled = v_next_totp,
      updated_at = NOW()
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  -- Safely mirror ONLY non-privilege email/verification fields to business_members sync record
  -- so Owner immediately sees "Email Terverifikasi" badge on TeamPage without opening RBAC!
  SELECT * INTO v_rec
  FROM public.taskflow_sync_records
  WHERE business_id = p_business_id
    AND table_name = 'business_members'
    AND record_id = v_device.member_id;

  IF FOUND THEN
    v_now_iso := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    UPDATE public.taskflow_sync_records
    SET payload = v_rec.payload || jsonb_build_object(
          'email', v_next_email,
          'email_verified_at', CASE WHEN v_next_verified IS NOT NULL THEN to_char(v_next_verified AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE NULL END,
          'email_notifications_enabled', v_next_notif,
          'updated_at', v_now_iso,
          'version', v_rec.version + 1
        ),
        version = v_rec.version + 1,
        updated_at = v_now_iso,
        updated_by_user_id = v_device.user_id,
        updated_by_device_id = v_device.device_id,
        sync_seq = nextval(pg_get_serial_sequence('public.taskflow_sync_records', 'sync_seq')),
        server_updated_at = NOW()
    WHERE business_id = p_business_id
      AND table_name = 'business_members'
      AND record_id = v_device.member_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'member_id', v_device.member_id,
    'email', v_next_email,
    'email_verified_at', v_next_verified,
    'email_notifications_enabled', v_next_notif,
    'totp_enabled', v_next_totp
  );
END;
$$;

-- Grant execute ONLY on the vetted RPC entry points
GRANT EXECUTE ON FUNCTION public.tf_ping() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_register_workspace(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_create_invite(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT, INT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_preview_invite(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_redeem_invite(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_push_changes(TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_pull_changes(TEXT, TEXT, BIGINT, INT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_owner_overview(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_owner_revoke_device(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_owner_update_member_access(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_owner_revoke_invite(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_update_my_email_prefs(TEXT, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN, BOOLEAN) TO anon, authenticated;

-- ============================================================================
-- SECTION 6: WEB PUSH & FREE EMAIL BACKGROUND REMINDERS ($0)
-- ============================================================================

-- 6. Push Subscriptions (Per-device browser PushManager endpoints)
CREATE TABLE IF NOT EXISTS public.taskflow_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tf_push_subs_biz_member
  ON public.taskflow_push_subscriptions (business_id, member_id, is_active);

-- 7. Scheduled Push & Email Reminders Queue (Idempotent per business_id + source_key)
CREATE TABLE IF NOT EXISTS public.taskflow_scheduled_pushes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id TEXT NOT NULL REFERENCES public.taskflow_workspaces(business_id) ON DELETE CASCADE,
  source_key TEXT NOT NULL,
  target_member_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  route TEXT NOT NULL DEFAULT 'calendar',
  entity_id TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL,
  send_email BOOLEAN NOT NULL DEFAULT TRUE,
  email_sent_count INT NOT NULL DEFAULT 0,
  email_last_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'cancelled', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, source_key)
);

-- Idempotent column upgrades for existing Supabase projects
ALTER TABLE public.taskflow_scheduled_pushes ADD COLUMN IF NOT EXISTS send_email BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.taskflow_scheduled_pushes ADD COLUMN IF NOT EXISTS email_sent_count INT NOT NULL DEFAULT 0;
ALTER TABLE public.taskflow_scheduled_pushes ADD COLUMN IF NOT EXISTS email_last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_tf_sched_push_due
  ON public.taskflow_scheduled_pushes (status, scheduled_for);

ALTER TABLE public.taskflow_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.taskflow_scheduled_pushes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.taskflow_push_subscriptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.taskflow_scheduled_pushes FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- PUBLIC RPC 11: Register or refresh a device's Web Push subscription
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_upsert_push_subscription(
  p_business_id TEXT,
  p_session_token TEXT,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_user_agent TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak valid atau perangkat telah dicabut.';
  END IF;

  INSERT INTO public.taskflow_push_subscriptions (
    business_id, device_id, user_id, member_id, endpoint, p256dh, auth, user_agent, is_active, updated_at
  ) VALUES (
    p_business_id, v_device.device_id, v_device.user_id, v_device.member_id,
    trim(p_endpoint), trim(p_p256dh), trim(p_auth), left(coalesce(p_user_agent, ''), 200), TRUE, NOW()
  )
  ON CONFLICT (endpoint) DO UPDATE
    SET business_id = EXCLUDED.business_id,
        device_id = EXCLUDED.device_id,
        user_id = EXCLUDED.user_id,
        member_id = EXCLUDED.member_id,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent,
        is_active = TRUE,
        updated_at = NOW();

  RETURN jsonb_build_object('ok', TRUE, 'device_id', v_device.device_id);
END;
$$;

-- ============================================================================
-- PUBLIC RPC 12: Disable / delete a device's Web Push subscription
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_delete_push_subscription(
  p_business_id TEXT,
  p_session_token TEXT,
  p_endpoint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak ditemukan.';
  END IF;

  IF p_endpoint IS NOT NULL AND trim(p_endpoint) <> '' THEN
    DELETE FROM public.taskflow_push_subscriptions
    WHERE business_id = p_business_id
      AND device_id = v_device.device_id
      AND endpoint = trim(p_endpoint);
  ELSE
    DELETE FROM public.taskflow_push_subscriptions
    WHERE business_id = p_business_id
      AND device_id = v_device.device_id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- ============================================================================
-- PUBLIC RPC 13: Enqueue or update a scheduled Web Push & Free Email reminder (idempotent)
-- ============================================================================
DROP FUNCTION IF EXISTS public.tf_enqueue_push_reminder(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION public.tf_enqueue_push_reminder(
  p_business_id TEXT,
  p_session_token TEXT,
  p_source_key TEXT,
  p_target_member_id TEXT,
  p_title TEXT,
  p_body TEXT,
  p_route TEXT DEFAULT 'calendar',
  p_entity_id TEXT DEFAULT NULL,
  p_scheduled_for TIMESTAMPTZ DEFAULT NOW(),
  p_send_email BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
  v_member public.taskflow_sync_members%ROWTYPE;
  v_effective_role TEXT;
  v_is_self_test BOOLEAN;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak valid atau perangkat telah dicabut.';
  END IF;

  SELECT * INTO v_member
  FROM public.taskflow_sync_members
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  IF FOUND AND v_member.is_active = FALSE THEN
    RAISE EXCEPTION 'Anggota sudah dinonaktifkan.';
  END IF;

  v_effective_role := coalesce(v_member.role_code, v_device.role_code);
  v_is_self_test := trim(coalesce(p_source_key, '')) LIKE 'email_test:%'
    AND p_target_member_id = v_device.member_id;

  IF v_effective_role = 'viewer' AND NOT v_is_self_test THEN
    RAISE EXCEPTION 'Peran Viewer hanya memiliki akses baca.';
  END IF;

  INSERT INTO public.taskflow_scheduled_pushes (
    business_id, source_key, target_member_id, title, body, route, entity_id,
    scheduled_for, send_email, status, attempts, sent_at, last_error, updated_at
  ) VALUES (
    p_business_id, trim(p_source_key), p_target_member_id,
    left(trim(p_title), 160), left(trim(p_body), 400),
    coalesce(nullif(trim(p_route), ''), 'calendar'), p_entity_id,
    p_scheduled_for, coalesce(p_send_email, TRUE), 'pending', 0, NULL, NULL, NOW()
  )
  ON CONFLICT (business_id, source_key) DO UPDATE
    SET target_member_id = EXCLUDED.target_member_id,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        route = EXCLUDED.route,
        entity_id = EXCLUDED.entity_id,
        scheduled_for = EXCLUDED.scheduled_for,
        send_email = EXCLUDED.send_email,
        status = CASE
          WHEN public.taskflow_scheduled_pushes.status = 'sent'
           AND public.taskflow_scheduled_pushes.scheduled_for = EXCLUDED.scheduled_for
          THEN 'sent'
          ELSE 'pending'
        END,
        attempts = CASE
          WHEN public.taskflow_scheduled_pushes.scheduled_for <> EXCLUDED.scheduled_for THEN 0
          ELSE public.taskflow_scheduled_pushes.attempts
        END,
        last_error = NULL,
        updated_at = NOW();

  RETURN jsonb_build_object('ok', TRUE, 'source_key', trim(p_source_key));
END;
$$;

-- ============================================================================
-- PUBLIC RPC 14: Cancel a queued Web Push / Email reminder (when task completed/dismissed)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_cancel_push_reminder(
  p_business_id TEXT,
  p_session_token TEXT,
  p_source_key TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak valid.';
  END IF;

  UPDATE public.taskflow_scheduled_pushes
  SET status = 'cancelled', updated_at = NOW()
  WHERE business_id = p_business_id
    AND source_key = trim(p_source_key)
    AND status IN ('pending', 'processing');

  RETURN jsonb_build_object('ok', TRUE, 'source_key', trim(p_source_key));
END;
$$;

-- ============================================================================
-- PUBLIC RPC 15: Inspect Web Push & Email queue summary for current business
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_list_push_status(
  p_business_id TEXT,
  p_session_token TEXT
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_device public.taskflow_sync_devices%ROWTYPE;
  v_member public.taskflow_sync_members%ROWTYPE;
  v_subs INT := 0;
  v_pending INT := 0;
BEGIN
  SELECT * INTO v_device
  FROM public.taskflow_sync_devices
  WHERE business_id = p_business_id
    AND session_token_hash = public.tf_hash_token(p_session_token)
    AND is_revoked = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi sinkronisasi tidak valid.';
  END IF;

  SELECT * INTO v_member
  FROM public.taskflow_sync_members
  WHERE business_id = p_business_id
    AND member_id = v_device.member_id;

  SELECT count(*) INTO v_subs
  FROM public.taskflow_push_subscriptions
  WHERE business_id = p_business_id AND is_active = TRUE;

  SELECT count(*) INTO v_pending
  FROM public.taskflow_scheduled_pushes
  WHERE business_id = p_business_id AND status = 'pending';

  RETURN jsonb_build_object(
    'ok', TRUE,
    'active_subscriptions', v_subs,
    'pending_pushes', v_pending,
    'member_email', coalesce(v_member.email, ''),
    'email_verified', v_member.email_verified_at IS NOT NULL,
    'email_notifications_enabled', coalesce(v_member.email_notifications_enabled, TRUE)
  );
END;
$$;

-- ============================================================================
-- SERVICE-ROLE ONLY WORKER RPC: Atomically claim due push/email reminders (SKIP LOCKED)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.tf_claim_due_push_reminders(p_limit INT DEFAULT 50)
RETURNS SETOF public.taskflow_scheduled_pushes
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT id
    FROM public.taskflow_scheduled_pushes
    WHERE status = 'pending'
      AND scheduled_for <= NOW()
      AND attempts < 3
    ORDER BY scheduled_for ASC
    LIMIT greatest(1, least(coalesce(p_limit, 50), 100))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.taskflow_scheduled_pushes q
  SET status = 'processing',
      attempts = q.attempts + 1,
      updated_at = NOW()
  FROM due
  WHERE q.id = due.id
  RETURNING q.*;
END;
$$;

GRANT EXECUTE ON FUNCTION public.tf_upsert_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_delete_push_subscription(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_enqueue_push_reminder(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_cancel_push_reminder(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_list_push_status(TEXT, TEXT) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.tf_claim_due_push_reminders(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tf_claim_due_push_reminders(INT) TO service_role;


