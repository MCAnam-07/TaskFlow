#!/usr/bin/env node
/**
 * Localhost-only server for the offline TaskFlow UMKM License Generator Admin UI.
 * Bound strictly to 127.0.0.1 so browsers grant Secure Context (crypto.subtle)
 * without ever exposing the tool over the network.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(__dirname, 'license-generator-admin.html');
const port = Number(process.env.LICENSE_ADMIN_PORT || 4310);
const host = '127.0.0.1';

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    const html = fs.readFileSync(htmlPath, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(html);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(port, host, () => {
  console.log(`TaskFlow UMKM — License Generator Admin (100% Offline Local)`);
  console.log(`Buka di browser lokal Anda: http://${host}:${port}`);
  console.log(`Tekan Ctrl+C untuk menghentikan.`);
});
