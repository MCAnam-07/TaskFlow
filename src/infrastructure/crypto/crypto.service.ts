import { IntegrityError } from '@/domain/errors/domain-errors';

const PBKDF2_PASSWORD_ITERATIONS = 100_000;
const PBKDF2_BACKUP_ITERATIONS = 150_000;

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  throw new IntegrityError('Web Crypto API (crypto.subtle) tidak tersedia di lingkungan ini.');
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new IntegrityError('Format hex tidak valid.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = cleaned.padEnd(cleaned.length + ((4 - (cleaned.length % 4)) % 4), '=');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(padded, 'base64'));
  }
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  globalThis.crypto.getRandomValues(arr);
  return arr;
}

/**
 * Constant-time string comparison for hashes.
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Strong PBKDF2-SHA256 secret hashing for passwords and optional PINs.
 */
export async function hashSecret(
  secret: string,
  existingSaltHex?: string,
  iterations: number = PBKDF2_PASSWORD_ITERATIONS,
): Promise<{ hashHex: string; saltHex: string }> {
  const subtle = getSubtle();
  const saltBytes = existingSaltHex ? hexToBytes(existingSaltHex) : randomBytes(16);
  const enc = new TextEncoder();

  const keyMaterial = await subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );

  return {
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
    saltHex: bytesToHex(saltBytes),
  };
}

export async function verifySecret(
  secret: string,
  expectedHashHex: string,
  saltHex: string,
  iterations: number = PBKDF2_PASSWORD_ITERATIONS,
): Promise<boolean> {
  const { hashHex } = await hashSecret(secret, saltHex, iterations);
  return constantTimeEqual(hashHex, expectedHashHex);
}

/**
 * Compute SHA-256 hex checksum of UTF-8 text.
 */
export async function sha256Hex(content: string): Promise<string> {
  const subtle = getSubtle();
  const data = new TextEncoder().encode(content);
  const digest = await subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export interface EncryptedBackupCipher {
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

/**
 * Encrypt plaintext with AES-256-GCM using a key derived from the user's passphrase.
 * NEVER stores any key in source code.
 */
export async function encryptAes256Gcm(
  plaintext: string,
  passphrase: string,
): Promise<EncryptedBackupCipher> {
  if (!passphrase || passphrase.length < 8) {
    throw new IntegrityError('Kata sandi enkripsi backup minimal 8 karakter.');
  }
  const subtle = getSubtle();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const enc = new TextEncoder();

  const keyMaterial = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_BACKUP_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    enc.encode(plaintext),
  );

  return {
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_BACKUP_ITERATIONS,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(encrypted)),
  };
}

/**
 * Decrypt AES-256-GCM payload with user passphrase; fails cleanly on wrong passphrase or tampered ciphertext.
 */
export async function decryptAes256Gcm(
  cipher: EncryptedBackupCipher,
  passphrase: string,
): Promise<string> {
  if (cipher.algorithm !== 'AES-256-GCM' || cipher.kdf !== 'PBKDF2-SHA256') {
    throw new IntegrityError('Format enkripsi backup tidak didukung.');
  }
  const subtle = getSubtle();
  const salt = base64ToBytes(cipher.saltBase64);
  const iv = base64ToBytes(cipher.ivBase64);
  const ciphertext = base64ToBytes(cipher.ciphertextBase64);
  const enc = new TextEncoder();

  const keyMaterial = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: cipher.iterations || PBKDF2_BACKUP_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );

  try {
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext),
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    throw new IntegrityError(
      'Gagal mendekripsi backup: kata sandi salah atau file backup telah dimodifikasi/rusak.',
    );
  }
}

/**
 * Canonical JSON serialization (sorted keys recursively) for deterministic signature & checksum verification.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const entries = sortedKeys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export interface SignatureVerificationResult {
  valid: boolean;
  reason?:
    | 'no_webcrypto'
    | 'invalid_public_key'
    | 'invalid_signature_encoding'
    | 'signature_mismatch'
    | 'unknown_error';
  detail?: string;
}

/**
 * Computes a short deterministic fingerprint (e.g. "A1B2-C3D4-E5F6") of an ECDSA P-256 public key
 * so users and vendors can compare whether the app and license issuer use the same keypair.
 */
export async function getPublicKeyFingerprint(publicKeyJwk: JsonWebKey): Promise<string> {
  const canonical = canonicalJsonStringify({
    crv: publicKeyJwk.crv,
    kty: publicKeyJwk.kty,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
  try {
    const hex = (await sha256Hex(canonical)).toUpperCase();
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  } catch {
    return String(publicKeyJwk.x ?? '').slice(0, 12).toUpperCase();
  }
}

/**
 * Offline asymmetric ECDSA P-256 signature verification with explicit diagnostic reasons
 * (VERIFY ONLY — no private key ever handled here).
 */
export async function verifyEcdsaP256SignatureDetailed(
  canonicalPayload: string,
  signatureBase64: string,
  publicKeyJwk: JsonWebKey,
): Promise<SignatureVerificationResult> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    return {
      valid: false,
      reason: 'no_webcrypto',
      detail: 'Web Crypto API (crypto.subtle) tidak tersedia pada koneksi HTTP non-localhost.',
    };
  }
  if ('d' in publicKeyJwk && publicKeyJwk.d) {
    return {
      valid: false,
      reason: 'invalid_public_key',
      detail: 'Kunci publik tidak boleh mengandung komponen private key.',
    };
  }

  let sigBytes: Uint8Array;
  try {
    sigBytes = base64ToBytes(signatureBase64);
    if (sigBytes.byteLength < 32) {
      return {
        valid: false,
        reason: 'invalid_signature_encoding',
        detail: 'Data signatureBase64 terlalu pendek atau terpotong saat disalin.',
      };
    }
  } catch {
    return {
      valid: false,
      reason: 'invalid_signature_encoding',
      detail: 'Format Base64 pada signatureBase64 tidak valid atau rusak saat disalin.',
    };
  }

  let publicKey: CryptoKey;
  try {
    publicKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      {
        kty: publicKeyJwk.kty,
        crv: publicKeyJwk.crv,
        x: publicKeyJwk.x,
        y: publicKeyJwk.y,
        ext: true,
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  } catch (err) {
    return {
      valid: false,
      reason: 'invalid_public_key',
      detail: err instanceof Error ? err.message : 'Gagal memuat public key aplikasi.',
    };
  }

  try {
    const payloadBytes = new TextEncoder().encode(canonicalPayload);
    const ok = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      toArrayBuffer(sigBytes),
      payloadBytes,
    );
    return ok ? { valid: true } : { valid: false, reason: 'signature_mismatch' };
  } catch (err) {
    return {
      valid: false,
      reason: 'unknown_error',
      detail: err instanceof Error ? err.message : 'Gagal menjalankan verifikasi tanda tangan.',
    };
  }
}

/**
 * Offline asymmetric ECDSA P-256 signature verification (VERIFY ONLY — no private key ever handled here).
 */
export async function verifyEcdsaP256Signature(
  canonicalPayload: string,
  signatureBase64: string,
  publicKeyJwk: JsonWebKey,
): Promise<boolean> {
  const res = await verifyEcdsaP256SignatureDetailed(
    canonicalPayload,
    signatureBase64,
    publicKeyJwk,
  );
  return res.valid;
}
