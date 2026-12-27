import QRCode from 'qrcode';
import { IntegrityError } from '@/domain/errors/domain-errors';
import { hashSecret, randomBytes, verifySecret } from './crypto.service';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_PBKDF2_ITERATIONS = 50_000;

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER_NAME = 'TaskFlow UMKM';

export const RECOMMENDED_AUTHENTICATOR_PROVIDERS = [
  {
    id: '2fas',
    label: '2FAS Auth (Direkomendasikan — Open Source & Bebas Ekosistem Google)',
    shortLabel: '2FAS Auth',
  },
  {
    id: 'aegis_ente',
    label: 'Aegis / Ente Auth (Open Source & Independen)',
    shortLabel: 'Aegis / Ente Auth',
  },
  {
    id: 'google_authenticator',
    label: 'Google Authenticator (Kompatibel Standar TOTP)',
    shortLabel: 'Google Authenticator',
  },
  {
    id: 'other_totp',
    label: 'Aplikasi Authenticator Standar TOTP Lainnya (Bitwarden, Proton, dll.)',
    shortLabel: 'Authenticator TOTP',
  },
] as const;

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  throw new IntegrityError('Web Crypto API (crypto.subtle) tidak tersedia untuk verifikasi TOTP.');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Encodes raw bytes to unpadded RFC 4648 Base32 uppercase string.
 */
export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/**
 * Decodes RFC 4648 Base32 string (ignoring spaces, dashes, and '=' padding) to raw bytes.
 */
export function decodeBase32(input: string): Uint8Array {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (!cleaned) {
    throw new IntegrityError('Kunci rahasia TOTP (Base32) kosong.');
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new IntegrityError(`Karakter Base32 tidak valid pada kunci TOTP: "${cleaned[i]}".`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/**
 * Generates a cryptographically strong 160-bit (20-byte) TOTP secret encoded as 32-char Base32.
 */
export function generateTotpSecret(byteLength: number = 20): string {
  return encodeBase32(randomBytes(byteLength));
}

/**
 * Formats Base32 secret in readable 4-character groups for manual entry into 2FAS Auth / Authenticator.
 */
export function formatTotpSecretForDisplay(secretBase32: string): string {
  const clean = secretBase32.toUpperCase().replace(/[\s-]+/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

/**
 * Builds an industry-standard Key URI (`otpauth://totp/...`) compatible with
 * 2FAS Auth, Aegis, Ente Auth, Bitwarden, and Google Authenticator.
 */
export function buildOtpAuthUri(params: {
  secretBase32: string;
  accountLabel: string;
  issuer?: string;
  period?: number;
  digits?: number;
}): string {
  const issuer = params.issuer ?? TOTP_ISSUER_NAME;
  const period = params.period ?? TOTP_PERIOD_SECONDS;
  const digits = params.digits ?? TOTP_DIGITS;
  const cleanSecret = params.secretBase32.toUpperCase().replace(/[\s=-]+/g, '');
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.accountLabel.trim())}`;
  const query = new URLSearchParams({
    secret: cleanSecret,
    issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * Generates a 100% offline SVG data URL for scanning directly with 2FAS Auth / Authenticator apps.
 * The TOTP secret NEVER leaves the user's device.
 */
export async function generateOfflineQrSvgDataUrl(otpAuthUri: string): Promise<string> {
  const svgString = await QRCode.toString(otpAuthUri, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: {
      dark: '#102D46',
      light: '#FFFFFF',
    },
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
}

async function computeHotpForCounter(
  secretBytes: Uint8Array,
  counter: number,
  digits: number = TOTP_DIGITS,
): Promise<string> {
  const subtle = getSubtle();
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const keyBuf = secretBytes.buffer.slice(
    secretBytes.byteOffset,
    secretBytes.byteOffset + secretBytes.byteLength,
  ) as ArrayBuffer;

  const hmacKey = await subtle.importKey(
    'raw',
    keyBuf,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await subtle.sign('HMAC', hmacKey, counterBuf));

  // RFC 4226 dynamic truncation
  const offset = signature[signature.length - 1] & 0x0f;
  const binary =
    ((signature[offset] & 0x7f) << 24) |
    ((signature[offset + 1] & 0xff) << 16) |
    ((signature[offset + 2] & 0xff) << 8) |
    (signature[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

/**
 * Generates an RFC 6238 TOTP code for a given Base32 secret and timestamp (default: now).
 */
export async function generateTotpCode(
  secretBase32: string,
  timestampMs: number = Date.now(),
  periodSeconds: number = TOTP_PERIOD_SECONDS,
  digits: number = TOTP_DIGITS,
): Promise<string> {
  const secretBytes = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / periodSeconds);
  return await computeHotpForCounter(secretBytes, counter, digits);
}

/**
 * Verifies a 6-digit TOTP code against a Base32 secret with ±windowSteps clock-skew tolerance.
 * Default windowSteps=1 accepts current 30s slot plus 1 previous and 1 next slot (±30s).
 */
export async function verifyTotpCode(
  secretBase32: string,
  code: string,
  timestampMs: number = Date.now(),
  windowSteps: number = 1,
  periodSeconds: number = TOTP_PERIOD_SECONDS,
  digits: number = TOTP_DIGITS,
): Promise<boolean> {
  const cleanCode = code.replace(/[\s-]+/g, '');
  if (!new RegExp(`^\\d{${digits}}$`).test(cleanCode)) {
    return false;
  }
  const secretBytes = decodeBase32(secretBase32);
  const baseCounter = Math.floor(timestampMs / 1000 / periodSeconds);

  let matched = false;
  for (let step = -windowSteps; step <= windowSteps; step += 1) {
    const candidate = await computeHotpForCounter(secretBytes, baseCounter + step, digits);
    if (constantTimeEqual(candidate, cleanCode)) {
      matched = true;
    }
  }
  return matched;
}

/**
 * Normalizes a user-typed recovery code (strips dashes/spaces and uppercases).
 */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Generates human-readable one-time emergency recovery codes (e.g. "K7M4-P9QX").
 */
export function generateRecoveryCodes(count: number = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const rnd = randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += RECOVERY_ALPHABET[rnd[j] % RECOVERY_ALPHABET.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

/**
 * Hashes recovery codes with PBKDF2-SHA256 so plaintext recovery codes are never persisted.
 */
export async function hashRecoveryCodes(codes: readonly string[]): Promise<string[]> {
  const hashed: string[] = [];
  for (const code of codes) {
    const normalized = normalizeRecoveryCode(code);
    const { saltHex, hashHex } = await hashSecret(normalized, undefined, RECOVERY_PBKDF2_ITERATIONS);
    hashed.push(`${saltHex}:${hashHex}`);
  }
  return hashed;
}

/**
 * Verifies a single-use recovery code against stored PBKDF2 hashes.
 * Returns the matched index (so caller can burn/remove the used code) or -1 if invalid.
 */
export async function matchRecoveryCodeIndex(
  candidateCode: string,
  storedHashes: readonly string[],
): Promise<number> {
  const normalized = normalizeRecoveryCode(candidateCode);
  if (normalized.length < 6) return -1;
  for (let i = 0; i < storedHashes.length; i += 1) {
    const parts = storedHashes[i].split(':');
    if (parts.length !== 2) continue;
    const [saltHex, expectedHashHex] = parts;
    const ok = await verifySecret(normalized, expectedHashHex, saltHex, RECOVERY_PBKDF2_ITERATIONS);
    if (ok) return i;
  }
  return -1;
}
