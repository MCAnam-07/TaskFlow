#!/usr/bin/env node
/**
 * TaskFlow UMKM — Zero-Dependency VAPID Keypair Generator (RFC 8292, ECDSA P-256)
 *
 * Generates:
 *  - VITE_VAPID_PUBLIC_KEY  -> safe to put in Vercel Environment Variables / browser
 *  - VAPID_PRIVATE_KEY      -> SECRET! Put ONLY in Supabase Edge Function Secrets (NEVER commit!)
 *
 * Usage:
 *   npm run push:vapid
 */
import crypto from 'node:crypto';

function base64UrlToBytes(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
  return Buffer.from(padded, 'base64');
}

function bytesToBase64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
});

const pubJwk = publicKey.export({ format: 'jwk' });
const privJwk = privateKey.export({ format: 'jwk' });

// RFC 8292 uncompressed EC P-256 public key: 0x04 || X (32 bytes) || Y (32 bytes) = 65 bytes
const xBytes = base64UrlToBytes(pubJwk.x);
const yBytes = base64UrlToBytes(pubJwk.y);
const uncompressedPublic = Buffer.concat([Buffer.from([0x04]), xBytes, yBytes]);

const vapidPublicKey = bytesToBase64Url(uncompressedPublic);
const vapidPrivateKey = privJwk.d;
const cronSecret = crypto.randomBytes(24).toString('hex');

console.log('\n=== TASKFLOW UMKM — VAPID WEB PUSH KEYPAIR (RFC 8292) ===\n');
console.log('1) Tempel di Vercel Environment Variables (Aman untuk Frontend / Browser):');
console.log(`   VITE_VAPID_PUBLIC_KEY=${vapidPublicKey}\n`);
console.log('2) Pasang di Supabase Edge Function Secrets (RAHASIA — JANGAN PERNAH COMMIT KE GIT!):');
console.log('   npx supabase secrets set \\');
console.log(`     VAPID_PUBLIC_KEY="${vapidPublicKey}" \\`);
console.log(`     VAPID_PRIVATE_KEY="${vapidPrivateKey}" \\`);
console.log('     VAPID_SUBJECT="mailto:owner@usahaanda.id" \\');
console.log(`     PUSH_CRON_SECRET="${cronSecret}"\n`);
console.log('3) Deploy Edge Function pengirim push pengingat:');
console.log('   npx supabase functions deploy send-push-reminders --no-verify-jwt\n');
