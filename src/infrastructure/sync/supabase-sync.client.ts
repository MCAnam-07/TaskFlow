import { IntegrityError, ValidationError } from '@/domain/errors/domain-errors';

export interface SupabaseEndpointConfig {
  supabaseUrl: string;
  supabaseKey: string;
}

export interface CloudSyncTransport {
  callRpc<TResult>(
    config: SupabaseEndpointConfig,
    rpcName: string,
    params?: Record<string, unknown>,
  ): Promise<TResult>;
  sendEmailOtp?(
    config: SupabaseEndpointConfig,
    email: string,
    redirectTo?: string,
  ): Promise<void>;
  verifyEmailOtp?(
    config: SupabaseEndpointConfig,
    email: string,
    token: string,
  ): Promise<{ email: string; accessToken?: string }>;
  verifyAccessTokenEmail?(
    config: SupabaseEndpointConfig,
    accessToken: string,
  ): Promise<{ email: string }>;
}

/**
 * Inspects a JWT payload (without trusting it) solely to detect accidental paste
 * of a legacy Supabase `service_role` secret key in the browser.
 */
function isLegacyServiceRoleJwt(key: string): boolean {
  if (!key.startsWith('eyJ')) return false;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    const jsonText =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(jsonText) as { role?: string };
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes Supabase URL + public key.
 * Strictly blocks `sb_secret_*` and legacy `service_role` keys from ever being saved in browser clients.
 */
export function validateSupabaseEndpointConfig(
  rawUrl: string,
  rawKey: string,
): SupabaseEndpointConfig {
  const cleanUrl = rawUrl.trim().replace(/\/+$/, '');
  const cleanKey = rawKey.trim();

  if (!cleanUrl) {
    throw new ValidationError('URL Proyek Supabase wajib diisi (contoh: https://xxxx.supabase.co).');
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    throw new ValidationError('Format URL Proyek Supabase tidak valid.');
  }
  const isLocalhost =
    parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1';
  if (parsedUrl.protocol !== 'https:' && !isLocalhost) {
    throw new ValidationError('URL Supabase wajib menggunakan HTTPS.');
  }

  if (!cleanKey || cleanKey.length < 20) {
    throw new ValidationError('Publishable Key / Anon Key Supabase wajib diisi.');
  }
  if (cleanKey.startsWith('sb_secret_') || isLegacyServiceRoleJwt(cleanKey)) {
    throw new IntegrityError(
      'DITOLAK DEMI KEAMANAN: Jangan pernah memasukkan Secret Key (sb_secret_...) atau Service Role Key ke browser/Vercel! Gunakan hanya Publishable Key (sb_publishable_...) atau Anon Key.',
    );
  }

  return { supabaseUrl: cleanUrl, supabaseKey: cleanKey };
}

function buildPublicHeaders(validated: SupabaseEndpointConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: validated.supabaseKey,
  };
  if (validated.supabaseKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${validated.supabaseKey}`;
  }
  return headers;
}

/**
 * Zero-dependency PostgREST RPC & Auth Email OTP client for Supabase.
 * - Sends `apikey` header for ALL key types (modern `sb_publishable_*` and legacy JWT `eyJ*`).
 * - Sends `Authorization: Bearer` ONLY for legacy JWT anon keys (or user session access tokens).
 * - Never calls `GET /rest/v1/` root (which requires secret keys); uses explicit RPC & Auth endpoints only.
 */
export class SupabaseRpcTransport implements CloudSyncTransport {
  public async callRpc<TResult>(
    config: SupabaseEndpointConfig,
    rpcName: string,
    params: Record<string, unknown> = {},
  ): Promise<TResult> {
    const validated = validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);
    const endpoint = `${validated.supabaseUrl}/rest/v1/rpc/${encodeURIComponent(rpcName)}`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: buildPublicHeaders(validated),
        body: JSON.stringify(params),
      });
    } catch {
      throw new Error(
        'Tidak dapat menghubungi server Supabase. Periksa koneksi internet Anda — data tetap aman tersimpan lokal (offline-first).',
      );
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!response.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        message?: string;
        hint?: string;
        code?: string;
      };
      if (response.status === 404 || errObj.code === 'PGRST202') {
        throw new Error(
          `Fungsi RPC "${rpcName}" belum terpasang di Supabase. Jalankan file supabase/schema.sql di menu SQL Editor proyek Supabase Anda terlebih dahulu.`,
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          errObj.message ||
            'Kunci API Supabase (Publishable/Anon Key) ditolak atau tidak valid.',
        );
      }
      throw new Error(
        errObj.message ||
          `Permintaan sinkronisasi Supabase gagal (HTTP ${response.status}).`,
      );
    }

    return parsed as TResult;
  }

  /**
   * Sends a real verification email (6-digit OTP & Magic Link) using Supabase Auth built-in mailer (Free Tier \$0).
   */
  public async sendEmailOtp(
    config: SupabaseEndpointConfig,
    email: string,
    redirectTo?: string,
  ): Promise<void> {
    const validated = validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);
    const cleanEmail = email.trim().toLowerCase();
    const endpoint = `${validated.supabaseUrl}/auth/v1/otp`;

    const body: Record<string, unknown> = {
      email: cleanEmail,
      create_user: true,
    };
    if (redirectTo) {
      body.options = { email_redirect_to: redirectTo };
    }

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: buildPublicHeaders(validated),
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error(
        'Gagal menghubungi server email Supabase. Pastikan koneksi internet aktif, atau gunakan 2FAS Auth (TOTP) yang bekerja 100% offline.',
      );
    }

    if (!response.ok) {
      let msg = '';
      try {
        const err = (await response.json()) as { msg?: string; message?: string; error_description?: string };
        msg = err.msg || err.message || err.error_description || '';
      } catch {
        // Ignore parse failure
      }
      if (response.status === 429 || /rate limit/i.test(msg)) {
        throw new Error(
          'Batas kirim email sementara Supabase tercapai. Tunggu beberapa menit atau gunakan kode 6 digit 2FAS Auth yang aktif offline.',
        );
      }
      throw new Error(
        msg || `Gagal mengirim email verifikasi Supabase (HTTP ${response.status}). Pastikan Auth Email aktif di dashboard Supabase.`,
      );
    }
  }

  /**
   * Verifies a 6-digit / 8-digit Email OTP code via Supabase Auth `/auth/v1/verify`.
   */
  public async verifyEmailOtp(
    config: SupabaseEndpointConfig,
    email: string,
    token: string,
  ): Promise<{ email: string; accessToken?: string }> {
    const validated = validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);
    const cleanEmail = email.trim().toLowerCase();
    const cleanToken = token.trim().replace(/\s+/g, '');
    if (!cleanToken || cleanToken.length < 6) {
      throw new ValidationError('Masukkan kode OTP verifikasi dari email Anda.');
    }

    const endpoint = `${validated.supabaseUrl}/auth/v1/verify`;
    const candidateTypes: Array<'email' | 'magiclink' | 'signup'> = ['email', 'magiclink', 'signup'];
    let lastError = 'Kode OTP email tidak valid atau sudah kedaluwarsa.';

    for (const otpType of candidateTypes) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: buildPublicHeaders(validated),
          body: JSON.stringify({
            email: cleanEmail,
            token: cleanToken,
            type: otpType,
          }),
        });
      } catch {
        throw new Error('Gagal menghubungi server Supabase untuk memverifikasi kode email.');
      }

      if (response.ok) {
        const data = (await response.json()) as {
          access_token?: string;
          user?: { email?: string };
        };
        const verifiedEmail = (data.user?.email ?? cleanEmail).trim().toLowerCase();
        return { email: verifiedEmail, accessToken: data.access_token };
      }

      try {
        const err = (await response.json()) as { msg?: string; message?: string; error_description?: string };
        lastError = err.msg || err.message || err.error_description || lastError;
      } catch {
        // Ignore parse error
      }
    }

    throw new Error(`Verifikasi OTP email gagal: ${lastError}`);
  }

  /**
   * Confirms ownership of an email when user clicked Supabase's Magic Link redirect (`#access_token=...`).
   */
  public async verifyAccessTokenEmail(
    config: SupabaseEndpointConfig,
    accessToken: string,
  ): Promise<{ email: string }> {
    const validated = validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);
    const endpoint = `${validated.supabaseUrl}/auth/v1/user`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          apikey: validated.supabaseKey,
          Authorization: `Bearer ${accessToken.trim()}`,
        },
      });
    } catch {
      throw new Error('Gagal memverifikasi tautan email Supabase.');
    }

    if (!response.ok) {
      throw new Error('Tautan verifikasi email tidak valid atau sudah kedaluwarsa.');
    }

    const userData = (await response.json()) as { email?: string };
    if (!userData.email) {
      throw new Error('Data email tidak ditemukan pada sesi verifikasi Supabase.');
    }
    return { email: userData.email.trim().toLowerCase() };
  }
}
