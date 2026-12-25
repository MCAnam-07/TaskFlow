/**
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
  x: 'G5Hhc6n2lHKuyBQvX8uLPxVN_qRYQytaq1sT8C9asyQ',
  y: 'D0C69SyeUYZfIwKnRlnaEQGX9IfTCGOg_-4U3t2stM8',
  ext: true,
};
