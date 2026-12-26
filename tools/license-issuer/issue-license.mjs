#!/usr/bin/env node
/**
 * SEPARATE OFFLINE VENDOR TOOL — NEVER IMPORT INSIDE src/!
 * Issues a digitally signed .tflowlic.json offline license file for TaskFlow UMKM.
 *
 * Usage:
 *   node tools/license-issuer/issue-license.mjs \
 *     --private-key tools/license-issuer/keys/taskflow.private.jwk.json \
 *     --tier business \
 *     --name "Toko Maju Jaya" \
 *     --email "owner@tokomaju.id" \
 *     --device-ids "TFDEV-A1B2-C3D4-E5F6" \
 *     --device-keys "TFKEY-9F8E-7D6C-5B4A" \
 *     --days 365 \
 *     --out license-toko-maju.tflowlic.json
 */
import fs from 'node:fs';
import { createHash, randomUUID, webcrypto } from 'node:crypto';

function canonicalJsonStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((i) => canonicalJsonStringify(i)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(value[k])}`)
    .join(',')}}`;
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function parseList(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

const privateKeyPath = getArg('--private-key');
const tier = getArg('--tier', 'business');
const licenseeName = getArg('--name', 'Pemilik UMKM');
const licenseeEmail = getArg('--email', 'owner@umkm.id');
const daysArg = getArg('--days', '365');
const deviceIds = parseList(getArg('--device-ids', ''));
const deviceKeys = parseList(getArg('--device-keys', ''));
const outFile = getArg('--out', `taskflow-${tier}-${Date.now()}.tflowlic.json`);

if (!privateKeyPath || !fs.existsSync(privateKeyPath)) {
  console.error('Error: --private-key wajib mengarah ke file private JWK yang valid.');
  process.exit(1);
}

const TIER_DEFAULTS = {
  personal: { max_businesses: 1, max_members: 3, max_devices: 1 },
  business: { max_businesses: 3, max_members: 25, max_devices: 3 },
  business_plus: { max_businesses: 999, max_members: 999, max_devices: 10 },
};

if (!TIER_DEFAULTS[tier]) {
  console.error('Error: --tier harus personal, business, atau business_plus.');
  process.exit(1);
}

const privJwk = JSON.parse(fs.readFileSync(privateKeyPath, 'utf8'));
const privateKey = await webcrypto.subtle.importKey(
  'jwk',
  privJwk,
  { name: 'ECDSA', namedCurve: 'P-256' },
  false,
  ['sign'],
);

// Public-only issuer JWK (NEVER includes private key component `d`)
const issuerPublicKey = {
  kty: 'EC',
  crv: 'P-256',
  x: privJwk.x,
  y: privJwk.y,
  ext: true,
};

const issuedAt = new Date().toISOString();
const days = Number(daysArg);
const expiresAt =
  Number.isFinite(days) && days > 0
    ? new Date(Date.now() + days * 86_400_000).toISOString()
    : null;

const payload = {
  license_id: `TFL-${randomUUID().slice(0, 8).toUpperCase()}`,
  product: 'TaskFlow UMKM',
  tier,
  licensee_name: licenseeName,
  licensee_email: licenseeEmail,
  ...TIER_DEFAULTS[tier],
  issued_at: issuedAt,
  expires_at: expiresAt,
  transfer_policy: 'Nonaktifkan perangkat lama di menu Lisensi sebelum mengaktifkan di perangkat baru.',
  ...(deviceIds.length > 0 ? { allowed_device_ids: deviceIds } : {}),
  ...(deviceKeys.length > 0 ? { allowed_device_keys: deviceKeys } : {}),
};

const canonical = canonicalJsonStringify(payload);
const sigBuf = await webcrypto.subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' },
  privateKey,
  new TextEncoder().encode(canonical),
);
const signatureBase64 = Buffer.from(sigBuf).toString('base64');

const integrityHash = createHash('sha256')
  .update(
    canonicalJsonStringify({
      algorithm: 'ECDSA-P256-SHA256',
      issuerPublicKey,
      payload,
      signatureBase64,
    }),
  )
  .digest('hex');

const licenseFile = {
  formatVersion: 1,
  algorithm: 'ECDSA-P256-SHA256',
  issuerPublicKey,
  payload,
  signatureBase64,
  integrityHash,
};

fs.writeFileSync(outFile, JSON.stringify(licenseFile, null, 2));
console.log(`Lisensi offline berhasil diterbitkan: ${outFile}`);
console.log(
  `License ID: ${payload.license_id} | Tier: ${tier} | Devices: ${deviceIds.length > 0 ? deviceIds.join(',') : 'Universal'} | Berlaku hingga: ${expiresAt ?? 'Selamanya'}`,
);
