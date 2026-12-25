#!/usr/bin/env node
/**
 * SEPARATE OFFLINE VENDOR TOOL — NEVER IMPORT INSIDE src/!
 * Generates an ECDSA P-256 keypair for signing TaskFlow UMKM offline license files.
 * Keep the generated *.private.jwk strictly offline on the vendor machine.
 * Embed ONLY the *.public.jwk into src/infrastructure/crypto/license-public-key.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

const outDir = path.resolve(process.cwd(), 'tools/license-issuer/keys');
fs.mkdirSync(outDir, { recursive: true });

const keyPair = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
);

const publicJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey);
const privateJwk = await webcrypto.subtle.exportKey('jwk', keyPair.privateKey);

const pubPath = path.join(outDir, 'taskflow.public.jwk.json');
const privPath = path.join(outDir, 'taskflow.private.jwk.json');

fs.writeFileSync(pubPath, JSON.stringify(publicJwk, null, 2));
fs.writeFileSync(privPath, JSON.stringify(privateJwk, null, 2), { mode: 0o600 });

console.log('Berhasil membuat pasangan kunci ECDSA P-256:');
console.log(`  Public key  (tanam di aplikasi): ${pubPath}`);
console.log(`  Private key (RAHASIA, jangan commit!): ${privPath}`);
