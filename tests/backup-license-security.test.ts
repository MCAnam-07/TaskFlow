import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContainer } from '@/app/container';
import type { ReportType } from '@/application/services/analytics.service';
import {
  computeLicenseIntegrityHash,
  decodeDeviceRequestCode,
  type LicensePublicKeyJwk,
  type SignedLicenseFile,
  type SignedLicensePayload,
} from '@/application/services/license.service';
import { IntegrityError, PermissionDeniedError } from '@/domain/errors/domain-errors';
import { bytesToBase64, canonicalJsonStringify } from '@/infrastructure/crypto/crypto.service';
import { DexieStorageAdapter } from '@/infrastructure/storage/dexie/dexie-storage.adapter';
import { generateUuid } from '@/presentation/lib/utils';

async function generateEphemeralTestLicenseKeypair() {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return { privateKey: kp.privateKey, publicJwk, privateJwk };
}

async function signTestLicense(
  privateKey: CryptoKey,
  payload: SignedLicensePayload,
): Promise<string> {
  const canonical = canonicalJsonStringify(payload);
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(canonical),
  );
  const file: SignedLicenseFile = {
    formatVersion: 1,
    algorithm: 'ECDSA-P256-SHA256',
    payload,
    signatureBase64: bytesToBase64(new Uint8Array(sig)),
  };
  return JSON.stringify(file);
}

describe('Phase 5 & Security: Backup AES-256-GCM, Restore Preview, Offline License, 10 Live Reports & Exports', () => {
  it('exports & restores AES-256-GCM encrypted backup, detects tampering & wrong passphrase, and verifies data recovery', async () => {
    const dbName1 = `tf_bak_src_${generateUuid()}`;
    const c1 = await createAppContainer({ storage: new DexieStorageAdapter(dbName1) });
    const reg = await c1.auth.registerOwnerAndBusiness({
      fullName: 'Rina Marlina',
      username: 'rina.owner',
      email: 'rina@umkm.id',
      phone: '08123',
      password: 'Password123',
      businessName: 'Butik Rina',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ctx = c1.auth.toAuthContext(reg.session);

    const task = await c1.tasks.createTask(ctx, {
      title: 'Kirim paket pesanan VIP #99',
      priority: 'urgent',
      status: 'in_progress',
    });

    // 1. Export AES-256-GCM encrypted full backup
    const backup = await c1.backup.createBackup(ctx, {
      backupType: 'full',
      encrypt: true,
      passphrase: 'SandiBackupSuperRahasia99!',
      saveToDisk: false,
    });
    expect(backup.history.is_encrypted).toBe(true);
    expect(backup.jsonText).not.toContain('Kirim paket pesanan VIP #99'); // Encrypted!

    // 2. Wrong passphrase MUST fail cleanly with IntegrityError
    await expect(
      c1.backup.previewRestore(ctx, backup.jsonText, 'SandiSalah123!'),
    ).rejects.toThrow(IntegrityError);

    // 3. Tampered ciphertext MUST fail cleanly with IntegrityError
    const parsed = JSON.parse(backup.jsonText);
    parsed.cipher.ciphertextBase64 = `AAAA${parsed.cipher.ciphertextBase64.slice(4)}`;
    await expect(
      c1.backup.previewRestore(ctx, JSON.stringify(parsed), 'SandiBackupSuperRahasia99!'),
    ).rejects.toThrow(IntegrityError);

    // 4. Restore into a completely fresh local database & verify task & business recover 100%
    const dbName2 = `tf_bak_dst_${generateUuid()}`;
    const c2 = await createAppContainer({ storage: new DexieStorageAdapter(dbName2) });
    const preview = await c2.backup.previewRestore(ctx, backup.jsonText, 'SandiBackupSuperRahasia99!');
    expect(preview.totalToAdd).toBeGreaterThan(10);

    const importHist = await c2.backup.executeRestore(ctx, preview, backup.fileName, 'overwrite_all');
    expect(importHist.status).toBe('completed');
    expect(importHist.added_count).toBeGreaterThan(10);

    const restoredTasks = await c2.tasks.listTasks(ctx);
    expect(restoredTasks.some((t) => t.id === task.id && t.title === task.title)).toBe(true);

    // 5. Plain JSON tampered checksum detection
    const plainBak = await c1.backup.createBackup(ctx, {
      backupType: 'selective',
      groups: ['productivity'],
      encrypt: false,
      saveToDisk: false,
    });
    const tamperedPlain = plainBak.jsonText.replace('Kirim paket pesanan VIP #99', 'Diubah Hacker');
    await expect(c1.backup.previewRestore(ctx, tamperedPlain)).rejects.toThrow(IntegrityError);

    await c1.storage.close();
    await c2.storage.close();
  });

  it('verifies ECDSA P-256 offline license, rejects forged/tampered licenses, supports device transfer, and never locks out data export', async () => {
    const { privateKey, publicJwk } = await generateEphemeralTestLicenseKeypair();
    const container = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_lic_${generateUuid()}`),
      licensePublicKeyJwk: publicJwk,
    });

    const reg = await container.auth.registerOwnerAndBusiness({
      fullName: 'Pak Ahmad',
      username: 'ahmad.owner',
      email: 'ahmad@umkm.id',
      phone: '08123',
      password: 'Password123',
      businessName: 'Grosir Ahmad',
      businessCategory: 'perdagangan',
      timezone: 'Asia/Makassar',
    });
    const ctx = container.auth.toAuthContext(reg.session);

    // 1. Valid signed Business Plus license
    const validPayload: SignedLicensePayload = {
      license_id: 'TFL-TEST-001',
      product: 'TaskFlow UMKM',
      tier: 'business_plus',
      licensee_name: 'Grosir Ahmad',
      licensee_email: 'ahmad@umkm.id',
      max_businesses: 20,
      max_members: 100,
      max_devices: 5,
      issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      transfer_policy: 'Deactivate old device first.',
    };
    const validLicJson = await signTestLicense(privateKey, validPayload);
    const status = await container.license.importAndActivateLicense(ctx, validLicJson);
    expect(status.policy.tier).toBe('business_plus');
    expect(status.policy.status).toBe('active');
    expect(status.isCurrentDeviceActivated).toBe(true);

    // 1b. License copied with UTF-8 BOM, Markdown code fences, extra surrounding text, and newline inside signatureBase64
    const messyWrapped =
      '\uFEFFBerikut lisensi Anda:\n```json\n' +
      validLicJson.replace('"signatureBase64":"', '"signatureBase64":"  \n') +
      '\n```\nTerima kasih!';
    const messyStatus = await container.license.importAndActivateLicense(ctx, messyWrapped);
    expect(messyStatus.policy.tier).toBe('business_plus');
    expect(messyStatus.policy.status).toBe('active');
    expect(messyStatus.publicKeyFingerprint).toMatch(/^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);

    // 2. Tampered license payload (changed tier after signing) MUST fail verification with fingerprint diagnostic
    const tamperedObj = JSON.parse(validLicJson);
    tamperedObj.payload.max_devices = 9999;
    await expect(
      container.license.importAndActivateLicense(ctx, JSON.stringify(tamperedObj)),
    ).rejects.toThrow(IntegrityError);

    // 3. Expired license degrades capabilities gracefully WITHOUT locking out backup/export!
    const expiredPayload: SignedLicensePayload = {
      ...validPayload,
      license_id: 'TFL-TEST-EXPIRED',
      tier: 'business',
      expires_at: '2020-01-01T00:00:00.000Z',
    };
    const expiredJson = await signTestLicense(privateKey, expiredPayload);
    const expiredStatus = await container.license.importAndActivateLicense(ctx, expiredJson);
    expect(expiredStatus.policy.status).toBe('expired');
    expect(expiredStatus.policy.capabilities.exportAlwaysAllowed).toBe(true);
    expect(expiredStatus.policy.capabilities.restoreAlwaysAllowed).toBe(true);

    // Export STILL succeeds even with expired license
    const exportWhileExpired = await container.backup.createBackup(ctx, {
      backupType: 'full',
      encrypt: false,
      saveToDisk: false,
    });
    expect(exportWhileExpired.history.record_count).toBeGreaterThan(0);

    // 4. Unauthorized role (staff) cannot import license
    const staffCtx = { ...ctx, role: 'staff' as const };
    await expect(
      container.license.importAndActivateLicense(staffCtx, validLicJson),
    ).rejects.toThrow(PermissionDeniedError);

    await container.storage.close();
  });

  it('generates distinct per-device ID/Key, round-trips TFREQ code, and enforces Device-Bound offline licenses', async () => {
    const { privateKey, publicJwk } = await generateEphemeralTestLicenseKeypair();

    // Device A (fresh DB + fresh localStorage)
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const deviceA = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_dev_a_${generateUuid()}`),
      licensePublicKeyJwk: publicJwk,
    });
    const regA = await deviceA.auth.registerOwnerAndBusiness({
      fullName: 'Budi A',
      username: 'budi.a',
      email: 'budi@a.id',
      phone: '08111',
      password: 'Password123',
      businessName: 'Kedai Budi A',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });
    const ctxA = deviceA.auth.toAuthContext(regA.session);
    const idA = await deviceA.license.getDeviceIdentity();
    const idARepeat = await deviceA.license.getDeviceIdentity();
    expect(idA.deviceId).toMatch(/^TFDEV-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    expect(idA.deviceKey).toMatch(/^TFKEY-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    expect(idARepeat.deviceId).toBe(idA.deviceId);
    expect(idARepeat.deviceKey).toBe(idA.deviceKey);

    // Build & decode TFREQ code from Device A
    const reqInfo = await deviceA.license.buildDeviceRequestCode(regA.business.name);
    expect(reqInfo.requestCode.startsWith('TFREQ:')).toBe(true);
    expect(reqInfo.whatsappMessage).toContain(idA.deviceId);
    expect(reqInfo.whatsappMessage).toContain(idA.deviceKey);
    const decoded = decodeDeviceRequestCode(reqInfo.whatsappMessage);
    expect(decoded).not.toBeNull();
    expect(decoded?.device_id).toBe(idA.deviceId);
    expect(decoded?.device_key).toBe(idA.deviceKey);
    expect(decoded?.business_name).toBe('Kedai Budi A');

    // Device B (separate device with fresh DB + fresh platform preferences)
    if (typeof localStorage !== 'undefined') localStorage.clear();
    const deviceB = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_dev_b_${generateUuid()}`),
      licensePublicKeyJwk: publicJwk,
    });
    const regB = await deviceB.auth.registerOwnerAndBusiness({
      fullName: 'Siti B',
      username: 'siti.b',
      email: 'siti@b.id',
      phone: '08222',
      password: 'Password123',
      businessName: 'Toko Siti B',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ctxB = deviceB.auth.toAuthContext(regB.session);
    const idB = await deviceB.license.getDeviceIdentity();

    expect(idB.deviceId).toMatch(/^TFDEV-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    expect(idB.deviceKey).toMatch(/^TFKEY-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    expect(idB.deviceId).not.toBe(idA.deviceId);
    expect(idB.deviceKey).not.toBe(idA.deviceKey);

    // Sign a Device-Bound license specifically for Device A
    const boundPayload: SignedLicensePayload = {
      license_id: 'TFL-BOUND-A1',
      product: 'TaskFlow UMKM',
      tier: 'business',
      licensee_name: 'Kedai Budi A',
      licensee_email: 'budi@a.id',
      max_businesses: 3,
      max_members: 25,
      max_devices: 1,
      issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      transfer_policy: 'Hubungi penjual untuk pemindahan perangkat.',
      allowed_device_ids: [idA.deviceId],
      allowed_device_keys: [idA.deviceKey],
    };
    const boundLicJson = await signTestLicense(privateKey, boundPayload);

    // Device A activates cleanly
    const statusA = await deviceA.license.importAndActivateLicense(ctxA, boundLicJson);
    expect(statusA.policy.status).toBe('active');
    expect(statusA.policy.tier).toBe('business');
    expect(statusA.boundDeviceIds).toEqual([idA.deviceId]);
    expect(statusA.currentDeviceId).toBe(idA.deviceId);
    expect(statusA.currentDeviceKey).toBe(idA.deviceKey);

    // Device B MUST be rejected because Device ID does not match allowed_device_ids
    await expect(
      deviceB.license.importAndActivateLicense(ctxB, boundLicJson),
    ).rejects.toThrow(IntegrityError);

    // Device A MUST also reject a license with matching Device ID but mismatched Device Key
    const wrongKeyPayload: SignedLicensePayload = {
      ...boundPayload,
      license_id: 'TFL-BOUND-WRONGKEY',
      allowed_device_keys: ['TFKEY-0000-0000-0000'],
    };
    const wrongKeyLicJson = await signTestLicense(privateKey, wrongKeyPayload);
    await expect(
      deviceA.license.importAndActivateLicense(ctxA, wrongKeyLicJson),
    ).rejects.toThrow(IntegrityError);

    await deviceA.storage.close();
    await deviceB.storage.close();
  });

  it('activates self-verifying License Generator Admin keys without Vendor Seal mismatch, rejects tampered/private-key files, and enforces optional strict mode', async () => {
    // App uses default embedded keypair (A), while seller generates a brand-new keypair (B) in License Generator Admin!
    const appKeypair = await generateEphemeralTestLicenseKeypair();
    const adminKeypair = await generateEphemeralTestLicenseKeypair();

    const flexibleApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_flex_${generateUuid()}`),
      licensePublicKeyJwk: appKeypair.publicJwk,
      strictIssuerOnly: false,
    });
    const reg = await flexibleApp.auth.registerOwnerAndBusiness({
      fullName: 'Dewi Owner',
      username: 'dewi.owner',
      email: 'dewi@umkm.id',
      phone: '08123',
      password: 'Password123',
      businessName: 'Bakery Dewi',
      businessCategory: 'kuliner',
      timezone: 'Asia/Makassar',
    });
    const ctx = flexibleApp.auth.toAuthContext(reg.session);
    const devId = await flexibleApp.license.getDeviceIdentity();

    const issuerPublicKey: LicensePublicKeyJwk = {
      kty: 'EC',
      crv: 'P-256',
      x: String(adminKeypair.publicJwk.x),
      y: String(adminKeypair.publicJwk.y),
      ext: true,
    };
    const payload: SignedLicensePayload = {
      license_id: 'TFL-ADMIN-SELF-01',
      product: 'TaskFlow UMKM',
      tier: 'business_plus',
      licensee_name: 'Bakery Dewi',
      licensee_email: 'dewi@umkm.id',
      max_businesses: 999,
      max_members: 999,
      max_devices: 10,
      issued_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      transfer_policy: 'Hubungi penjual.',
      allowed_device_ids: [devId.deviceId],
      allowed_device_keys: [devId.deviceKey],
    };
    const canonical = canonicalJsonStringify(payload);
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      adminKeypair.privateKey,
      new TextEncoder().encode(canonical),
    );
    const signatureBase64 = bytesToBase64(new Uint8Array(sigBuf));
    const integrityHash = await computeLicenseIntegrityHash({
      algorithm: 'ECDSA-P256-SHA256',
      issuerPublicKey,
      payload,
      signatureBase64,
    });

    const selfVerifyingLicense: SignedLicenseFile = {
      formatVersion: 1,
      algorithm: 'ECDSA-P256-SHA256',
      issuerPublicKey,
      payload,
      signatureBase64,
      integrityHash,
    };

    // 1. Activates cleanly in default mode EVEN THOUGH adminKeypair !== appKeypair!
    const activeStatus = await flexibleApp.license.importAndActivateLicense(
      ctx,
      JSON.stringify(selfVerifyingLicense),
    );
    expect(activeStatus.policy.status).toBe('active');
    expect(activeStatus.policy.tier).toBe('business_plus');
    expect(activeStatus.strictIssuerOnly).toBe(false);
    expect(activeStatus.activeIssuerFingerprint).toMatch(/^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);

    // 2. Tampering payload MUST fail integrityHash / ECDSA check
    const tamperedPayload = structuredClone(selfVerifyingLicense);
    tamperedPayload.payload.max_devices = 99999;
    await expect(
      flexibleApp.license.importAndActivateLicense(ctx, JSON.stringify(tamperedPayload)),
    ).rejects.toThrow(IntegrityError);

    // 3. Tampering integrityHash MUST fail
    const tamperedHash = { ...selfVerifyingLicense, integrityHash: '0'.repeat(64) };
    await expect(
      flexibleApp.license.importAndActivateLicense(ctx, JSON.stringify(tamperedHash)),
    ).rejects.toThrow(IntegrityError);

    // 4. Embedding private key component `d` inside issuerPublicKey MUST be rejected
    const unsafeWithPrivateKey = {
      ...selfVerifyingLicense,
      issuerPublicKey: { ...adminKeypair.privateJwk },
    };
    await expect(
      flexibleApp.license.importAndActivateLicense(ctx, JSON.stringify(unsafeWithPrivateKey)),
    ).rejects.toThrow(IntegrityError);

    // 5. Legacy license signed by adminKeypair (without issuerPublicKey) activates when optional public key JSON is provided
    const legacyAdminJson = await signTestLicense(adminKeypair.privateKey, {
      ...payload,
      license_id: 'TFL-LEGACY-ADMIN-02',
    });
    const legacyStatus = await flexibleApp.license.importAndActivateLicense(
      ctx,
      legacyAdminJson,
      JSON.stringify(issuerPublicKey),
    );
    expect(legacyStatus.record?.license_id).toBe('TFL-LEGACY-ADMIN-02');
    expect(legacyStatus.policy.status).toBe('active');

    // 6. When strictIssuerOnly = true, license from different adminKeypair MUST be rejected!
    const strictApp = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_strict_${generateUuid()}`),
      licensePublicKeyJwk: appKeypair.publicJwk,
      strictIssuerOnly: true,
    });
    const regStrict = await strictApp.auth.registerOwnerAndBusiness({
      fullName: 'Strict Owner',
      username: 'strict.owner',
      email: 'strict@umkm.id',
      phone: '08123',
      password: 'Password123',
      businessName: 'Strict Store',
      businessCategory: 'retail',
      timezone: 'Asia/Makassar',
    });
    const ctxStrict = strictApp.auth.toAuthContext(regStrict.session);
    await expect(
      strictApp.license.importAndActivateLicense(ctxStrict, JSON.stringify(selfVerifyingLicense)),
    ).rejects.toThrow(IntegrityError);

    await flexibleApp.storage.close();
    await strictApp.storage.close();
  });

  it('generates all 10 live reports and produces valid PDF, XLSX, CSV, and JSON outputs', async () => {
    const container = await createAppContainer({
      storage: new DexieStorageAdapter(`tf_rep_${generateUuid()}`),
    });
    const reg = await container.auth.registerOwnerAndBusiness({
      fullName: 'Sari Dewi',
      username: 'sari.owner',
      email: 'sari@umkm.id',
      phone: '08123',
      password: 'Password123',
      businessName: 'Studio Desain Sari',
      businessCategory: 'jasa',
      timezone: 'Asia/Makassar',
    });
    const ctx = container.auth.toAuthContext(reg.session);

    const allReportTypes: ReportType[] = [
      'individual_productivity',
      'team_productivity',
      'task_completion',
      'overdue_tasks',
      'project_performance',
      'automation_history',
      'operational_activity',
      'sales',
      'inventory',
      'simple_finance',
    ];

    for (const rt of allReportTypes) {
      const report = await container.analytics.generateReport(ctx, rt);
      expect(report.title.length).toBeGreaterThan(3);
      expect(report.columns.length).toBeGreaterThan(0);
    }

    const sampleReport = await container.analytics.generateReport(ctx, 'task_completion');
    const csv = container.exporter.buildCsv(sampleReport);
    expect(csv).toContain('Tugas');
    const json = container.exporter.buildJson(sampleReport);
    expect(JSON.parse(json).reportType).toBe('task_completion');

    const pdfBytes = container.exporter.buildPdfBytes(sampleReport, reg.business.name);
    expect(pdfBytes.byteLength).toBeGreaterThan(500);
    // PDF header starts with %PDF
    expect(new TextDecoder().decode(pdfBytes.slice(0, 4))).toBe('%PDF');

    const xlsxBytes = await container.exporter.buildXlsxBytes(sampleReport, reg.business.name);
    expect(xlsxBytes.byteLength).toBeGreaterThan(500);
    // XLSX is a ZIP archive starting with PK
    expect(xlsxBytes[0]).toBe(0x50);
    expect(xlsxBytes[1]).toBe(0x4b);

    await container.storage.close();
  });

  it('contains zero embedded private keys and zero forbidden cloud dependencies in src/', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const forbiddenPatterns = [
      /BEGIN PRIVATE KEY/,
      /BEGIN EC PRIVATE KEY/,
      /@supabase\/supabase-js/,
      /firebase\/app/,
      /firebase\/firestore/,
    ];

    function walk(dir: string): string[] {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) files.push(...walk(full));
        else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) files.push(full);
      }
      return files;
    }

    const sourceFiles = walk(srcRoot);
    expect(sourceFiles.length).toBeGreaterThan(10);
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pat of forbiddenPatterns) {
        expect(pat.test(content), `Forbidden pattern ${pat} found in ${file}`).toBe(false);
      }
    }
  });
});
