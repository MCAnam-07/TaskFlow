import type {
  DeviceActivation,
  LicenseAuditLog,
  LicenseRecord,
  LicenseTier,
} from '@/domain/entities/types';
import { IntegrityError, ValidationError } from '@/domain/errors/domain-errors';
import { assertPermission, type AuthContext } from '@/domain/permissions/rbac';
import type { PlatformAdapter } from '@/domain/ports/platform.port';
import type { StorageAdapter } from '@/domain/ports/storage.port';
import {
  evaluateLicensePolicy,
  type EffectiveLicensePolicy,
} from '@/domain/services/domain-calculators';
import {
  canonicalJsonStringify,
  verifyEcdsaP256Signature,
} from '@/infrastructure/crypto/crypto.service';
import { EMBEDDED_LICENSE_PUBLIC_KEY_JWK } from '@/infrastructure/crypto/license-public-key';
import { GlobalRepository } from '@/infrastructure/repositories/base.repository';
import { nowIso } from '@/presentation/lib/utils';

export interface SignedLicensePayload {
  license_id: string;
  product: 'TaskFlow UMKM';
  tier: Exclude<LicenseTier, 'trial'>;
  licensee_name: string;
  licensee_email: string;
  max_businesses: number;
  max_members: number;
  max_devices: number;
  issued_at: string;
  expires_at: string | null;
  transfer_policy: string;
}

export interface SignedLicenseFile {
  formatVersion: 1;
  algorithm: 'ECDSA-P256-SHA256';
  payload: SignedLicensePayload;
  signatureBase64: string;
}

export interface LicenseStatusSummary {
  record: LicenseRecord | null;
  policy: EffectiveLicensePolicy;
  activations: DeviceActivation[];
  currentDeviceId: string;
  isCurrentDeviceActivated: boolean;
  auditLogs: LicenseAuditLog[];
}

export class LicenseService {
  private readonly storage: StorageAdapter;
  private readonly platform: PlatformAdapter;
  private readonly licenseRepo: GlobalRepository<'license_records'>;
  private readonly activationRepo: GlobalRepository<'device_activations'>;
  private readonly auditRepo: GlobalRepository<'license_audit_logs'>;
  private readonly publicKeyJwk: JsonWebKey;

  constructor(
    storage: StorageAdapter,
    platform: PlatformAdapter,
    publicKeyJwk: JsonWebKey = EMBEDDED_LICENSE_PUBLIC_KEY_JWK,
  ) {
    this.storage = storage;
    this.platform = platform;
    this.licenseRepo = new GlobalRepository(storage, 'license_records');
    this.activationRepo = new GlobalRepository(storage, 'device_activations');
    this.auditRepo = new GlobalRepository(storage, 'license_audit_logs');
    this.publicKeyJwk = publicKeyJwk;
  }

  public async getLicenseStatus(): Promise<LicenseStatusSummary> {
    const [records, activations, auditLogs, currentDeviceId] = await Promise.all([
      this.licenseRepo.getAll(),
      this.activationRepo.getAll(),
      this.auditRepo.getAll(),
      this.platform.getDeviceId(),
    ]);

    const latest = records.sort((a, b) => b.verified_at.localeCompare(a.verified_at))[0] ?? null;
    const policy = evaluateLicensePolicy(latest);
    const activeForRecord = latest
      ? activations.filter((a) => a.license_record_id === latest.id)
      : [];
    const isCurrentDeviceActivated = activeForRecord.some(
      (a) => a.device_id === currentDeviceId && a.is_active,
    );

    return {
      record: latest,
      policy,
      activations: activeForRecord.sort((a, b) => b.activated_at.localeCompare(a.activated_at)),
      currentDeviceId,
      isCurrentDeviceActivated,
      auditLogs: auditLogs.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50),
    };
  }

  /**
   * Verifies and imports an offline digitally signed license file (.tflowlic.json).
   * Uses ONLY the embedded public key (no online activation server required).
   */
  public async importAndActivateLicense(
    ctx: AuthContext,
    rawLicenseJson: string,
  ): Promise<LicenseStatusSummary> {
    assertPermission(ctx, 'license:manage');
    const deviceId = await this.platform.getDeviceId();
    const deviceName = this.platform.getDeviceName();

    let file: SignedLicenseFile;
    try {
      file = JSON.parse(rawLicenseJson) as SignedLicenseFile;
    } catch {
      await this.logLicenseAudit(null, deviceId, 'validation_failed', 'error', 'File lisensi bukan JSON valid.', ctx.userId);
      throw new IntegrityError('File lisensi tidak valid (gagal parsing JSON).');
    }

    if (
      !file ||
      file.algorithm !== 'ECDSA-P256-SHA256' ||
      !file.payload ||
      file.payload.product !== 'TaskFlow UMKM' ||
      !file.signatureBase64
    ) {
      await this.logLicenseAudit(
        file?.payload?.license_id ?? null,
        deviceId,
        'validation_failed',
        'error',
        'Struktur file lisensi tidak sesuai standar TaskFlow UMKM.',
        ctx.userId,
      );
      throw new IntegrityError('Format file lisensi tidak dikenali.');
    }

    const canonicalPayload = canonicalJsonStringify(file.payload);
    const sigValid = await verifyEcdsaP256Signature(
      canonicalPayload,
      file.signatureBase64,
      this.publicKeyJwk,
    );

    if (!sigValid) {
      await this.logLicenseAudit(
        file.payload.license_id,
        deviceId,
        'validation_failed',
        'error',
        'Verifikasi tanda tangan digital ECDSA P-256 GAGAL. Lisensi kemungkinan tidak asli atau dimodifikasi.',
        ctx.userId,
      );
      throw new IntegrityError(
        'Tanda tangan digital lisensi tidak valid. Pastikan file lisensi asli dan tidak diubah.',
      );
    }

    const isExpired =
      file.payload.expires_at !== null &&
      new Date(file.payload.expires_at).getTime() < Date.now();

    const now = nowIso();
    let savedRecord!: LicenseRecord;

    await this.storage.transaction(
      ['license_records', 'device_activations', 'license_audit_logs'],
      async () => {
        const existingAll = await this.licenseRepo.getAll({ includeDeleted: true });
        const existing = existingAll.find((r) => r.license_id === file.payload.license_id);

        if (existing) {
          savedRecord = await this.licenseRepo.update(existing.id, {
            tier: file.payload.tier,
            status: isExpired ? 'expired' : 'active',
            licensee_name: file.payload.licensee_name,
            licensee_email: file.payload.licensee_email,
            max_businesses: file.payload.max_businesses,
            max_members: file.payload.max_members,
            max_devices: file.payload.max_devices,
            issued_at: file.payload.issued_at,
            expires_at: file.payload.expires_at,
            raw_payload_json: canonicalPayload,
            signature_base64: file.signatureBase64,
            verified_at: now,
            deleted_at: null,
          });
        } else {
          savedRecord = await this.licenseRepo.create({
            business_id: ctx.businessId,
            license_id: file.payload.license_id,
            tier: file.payload.tier,
            status: isExpired ? 'expired' : 'active',
            licensee_name: file.payload.licensee_name,
            licensee_email: file.payload.licensee_email,
            max_businesses: file.payload.max_businesses,
            max_members: file.payload.max_members,
            max_devices: file.payload.max_devices,
            issued_at: file.payload.issued_at,
            expires_at: file.payload.expires_at,
            raw_payload_json: canonicalPayload,
            signature_base64: file.signatureBase64,
            verified_at: now,
            created_by: ctx.userId,
          });
        }

        // Device activation check
        const activations = (await this.activationRepo.getAll()).filter(
          (a) => a.license_record_id === savedRecord.id && a.is_active,
        );
        const alreadyActiveHere = activations.find((a) => a.device_id === deviceId);
        if (!alreadyActiveHere) {
          if (activations.length >= savedRecord.max_devices) {
            throw new ValidationError(
              `Batas perangkat (${savedRecord.max_devices}) telah tercapai. Nonaktifkan perangkat lama terlebih dahulu sesuai kebijakan transfer perangkat.`,
            );
          }
          await this.activationRepo.create({
            license_record_id: savedRecord.id,
            device_id: deviceId,
            device_name: deviceName,
            platform: this.platform.platform,
            activated_at: now,
            deactivated_at: null,
            is_active: true,
            created_by: ctx.userId,
          });
        }

        await this.logLicenseAudit(
          savedRecord.license_id,
          deviceId,
          isExpired ? 'expired' : 'activated',
          'ok',
          isExpired
            ? `Lisensi ${savedRecord.license_id} terverifikasi namun telah kedaluwarsa. Data tetap dapat diekspor & dipulihkan.`
            : `Lisensi ${savedRecord.license_id} (${savedRecord.tier}) berhasil diverifikasi dan diaktifkan pada perangkat ${deviceName}.`,
          ctx.userId,
        );
      },
    );

    return await this.getLicenseStatus();
  }

  /**
   * Deactivates a device slot to transfer the offline license to another device.
   */
  public async deactivateDeviceForTransfer(
    ctx: AuthContext,
    activationId: string,
  ): Promise<LicenseStatusSummary> {
    assertPermission(ctx, 'license:manage');
    const act = await this.activationRepo.getById(activationId);
    if (!act) throw new ValidationError('Catatan aktivasi perangkat tidak ditemukan.');

    await this.activationRepo.update(activationId, {
      is_active: false,
      deactivated_at: nowIso(),
    });
    const rec = await this.licenseRepo.getById(act.license_record_id);
    await this.logLicenseAudit(
      rec?.license_id ?? null,
      act.device_id,
      'transferred',
      'ok',
      `Perangkat "${act.device_name}" (${act.device_id}) dinonaktifkan untuk transfer lisensi.`,
      ctx.userId,
    );

    return await this.getLicenseStatus();
  }

  private async logLicenseAudit(
    licenseId: string | null,
    deviceId: string,
    action: LicenseAuditLog['action'],
    status: 'ok' | 'error',
    message: string,
    actorUserId: string | null,
  ): Promise<void> {
    await this.auditRepo.create({
      license_id: licenseId,
      device_id: deviceId,
      action,
      status,
      message,
      actor_user_id: actorUserId,
      created_by: actorUserId,
    });
  }
}
