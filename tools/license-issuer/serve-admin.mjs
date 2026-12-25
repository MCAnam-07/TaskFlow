#!/usr/bin/env node
/**
 * Localhost-only server for the offline TaskFlow UMKM License Generator Admin UI.
 * Bound strictly to 127.0.0.1 so browsers grant Secure Context (crypto.subtle)
 * without ever exposing the tool over the network.
 *
 * Includes local-only endpoints:
 * - GET  /api/app-public-key   -> reads current embedded PUBLIC key from src/infrastructure/crypto/license-public-key.ts
 * - POST /api/sync-public-key  -> writes ONLY public key (strictly rejects private key `d`) to license-public-key.ts
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(__dirname, 'license-generator-admin.html');
const appPublicKeyTsPath = path.resolve(__dirname, '../../src/infrastructure/crypto/license-public-key.ts');
const port = Number(process.env.LICENSE_ADMIN_PORT || 4310);
const host = '127.0.0.1';

function computeFingerprint(x, y) {
  const canonical = JSON.stringify({ crv: 'P-256', kty: 'EC', x, y });
  const hex = crypto.createHash('sha256').update(canonical).digest('hex').toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

function readCurrentAppPublicKey() {
  if (!fs.existsSync(appPublicKeyTsPath)) {
    return null;
  }
  const src = fs.readFileSync(appPublicKeyTsPath, 'utf8');
  const xMatch = src.match(/\bx:\s*'([^']+)'/);
  const yMatch = src.match(/\by:\s*'([^']+)'/);
  if (!xMatch || !yMatch) return null;
  const x = xMatch[1];
  const y = yMatch[1];
  return {
    kty: 'EC',
    crv: 'P-256',
    x,
    y,
    ext: true,
    fingerprint: computeFingerprint(x, y),
  };
}

function writeAppPublicKey({ x, y }) {
  const content = `/**
 * Embedded ECDSA P-256 PUBLIC KEY ONLY for offline TaskFlow UMKM license verification.
 *
 * SECURITY RULE:
 * - The matching PRIVATE KEY must NEVER exist in this repository or application bundle.
 * - License files are signed offline by the separate vendor issuer tool (tools/license-issuer/).
 * - Replace this JWK with your production issuer public key before publishing a release.
 */
export const EMBEDDED_LICENSE_PUBLIC_KEY_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: '${x}',
  y: '${y}',
  ext: true,
};
`;
  fs.writeFileSync(appPublicKeyTsPath, content, 'utf8');
}

function isValidBase64UrlCoord(val) {
  return typeof val === 'string' && /^[A-Za-z0-9_-]{40,50}$/.test(val);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(html);
    return;
  }

  if (req.method === 'GET' && req.url === '/api/app-public-key') {
    const info = readCurrentAppPublicKey();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok: Boolean(info), publicKey: info }));
    return;
  }

  if (req.method === 'POST' && req.url === '/api/sync-public-key') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 8192) req.destroy();
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        if ('d' in parsed && parsed.d) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Ditolak: Private key (d) tidak boleh dikirim ke aplikasi.' }));
          return;
        }
        if (
          parsed.kty !== 'EC' ||
          parsed.crv !== 'P-256' ||
          !isValidBase64UrlCoord(parsed.x) ||
          !isValidBase64UrlCoord(parsed.y)
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Public key ECDSA P-256 tidak valid.' }));
          return;
        }
        writeAppPublicKey({ x: parsed.x, y: parsed.y });
        const fingerprint = computeFingerprint(parsed.x, parsed.y);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, fingerprint }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Payload JSON tidak valid.' }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(port, host, () => {
  const current = readCurrentAppPublicKey();
  console.log(`TaskFlow UMKM — License Generator Admin (100% Offline Local)`);
  console.log(`Buka di browser lokal Anda: http://${host}:${port}`);
  if (current) {
    console.log(`Public Key Aplikasi saat ini: ${current.fingerprint}`);
  }
  console.log(`Tekan Ctrl+C untuk menghentikan.`);
});
