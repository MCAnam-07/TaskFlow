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

/**
 * Zero-dependency PostgREST RPC client for Supabase.
 * - Sends `apikey` header for ALL key types (modern `sb_publishable_*` and legacy JWT `eyJ*`).
 * - Sends `Authorization: Bearer` ONLY for legacy JWT anon keys (per Supabase Dec 2026 API Key spec).
 * - Never calls `GET /rest/v1/` root (which requires secret keys); uses explicit RPC endpoints only.
 */
export class SupabaseRpcTransport implements CloudSyncTransport {
  public async callRpc<TResult>(
    config: SupabaseEndpointConfig,
    rpcName: string,
    params: Record<string, unknown> = {},
  ): Promise<TResult> {
    const validated = validateSupabaseEndpointConfig(config.supabaseUrl, config.supabaseKey);
    const endpoint = `${validated.supabaseUrl}/rest/v1/rpc/${encodeURIComponent(rpcName)}`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: validated.supabaseKey,
    };
    if (validated.supabaseKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${validated.supabaseKey}`;
    }

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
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
}
