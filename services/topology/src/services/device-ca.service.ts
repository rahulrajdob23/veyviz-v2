import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes, createHash } from 'crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { Model } from 'mongoose';
import * as forge from 'node-forge';
import { DeviceCertificateAuthorityEntity } from '../models/device-certificate-authority.model';

type DeviceCertificateIssueResult = {
  serial: string;
  issuer: string;
  validFrom: Date;
  validTo: Date;
  fingerprint: string;
  csrFingerprint: string;
  publicKeyFingerprint: string;
  certificatePem: string;
  certificateChainPem: string[];
};

type DeviceAuthorityBundle = {
  issuer: string;
  caCertificatePem: string;
  caCertificateFingerprint: string;
};

type AuthorityMaterial = {
  cert: forge.pki.Certificate;
  privateKey: forge.pki.rsa.PrivateKey;
  certPem: string;
  issuerCommonName: string;
};

type DeviceCsr = forge.pki.CertificateSigningRequest & {
  publicKey: forge.pki.PublicKey;
};

type CsrExtensionRequest = forge.pki.Attribute & {
  extensions?: CsrExtension[];
};

type CsrExtension = Record<string, unknown> & {
  name?: string;
  altNames?: SubjectAltNameEntry[];
};

type SubjectAltNameEntry = Record<string, unknown> & {
  type?: number;
  value?: string;
  ip?: string;
};

type LeafExtension = Record<string, unknown> & {
  name: string;
  altNames?: SubjectAltNameEntry[];
};

@Injectable()
export class DeviceCaService {
  private readonly logger = new Logger(DeviceCaService.name);

  constructor(
    @InjectModel(DeviceCertificateAuthorityEntity.name)
    private readonly caModel: Model<DeviceCertificateAuthorityEntity>,
  ) {}

  async issueCertificateFromCsr(
    tenantId: string,
    deviceId: string,
    csrPemRaw: string,
  ): Promise<DeviceCertificateIssueResult> {
    const csrPem = this.normalizePem(csrPemRaw);
    const csr = this.parseAndValidateCsr(csrPem);
    const authority = await this.getOrCreateAuthority(tenantId);

    const csrCommonName = this.readCsrCommonName(csr);
    if (csrCommonName && csrCommonName !== deviceId) {
      throw new BadRequestException(
        `CSR commonName (${csrCommonName}) must match deviceId (${deviceId})`,
      );
    }

    const now = new Date();
    const validityDays = this.resolveValidityDays();
    const validTo = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
    const serial = this.randomSerialHex(16);

    const cert = forge.pki.createCertificate();
    cert.publicKey = csr.publicKey;
    cert.serialNumber = serial;
    cert.validity.notBefore = now;
    cert.validity.notAfter = validTo;
    this.assertStrongKey(csr.publicKey);
    cert.setSubject([
      {
        name: 'commonName',
        value: deviceId,
      },
    ]);
    cert.setIssuer(authority.cert.subject.attributes);
    cert.setExtensions(this.buildLeafExtensions(csr, tenantId, deviceId));
    cert.sign(authority.privateKey, forge.md.sha256.create());

    const certificatePem = forge.pki.certificateToPem(cert);
    const certificateChainPem = [authority.certPem];
    const issuer = this.readCertCommonName(authority.cert) || 'veyviz-device-ca';
    return {
      serial,
      issuer,
      validFrom: now,
      validTo,
      fingerprint: this.sha256FingerprintFromCertificate(cert),
      csrFingerprint: this.sha256Hex(csrPem),
      publicKeyFingerprint: this.sha256FingerprintFromPublicKey(csr.publicKey),
      certificatePem,
      certificateChainPem,
    };
  }

  async getAuthorityBundle(tenantId: string): Promise<DeviceAuthorityBundle> {
    const authority = await this.getOrCreateAuthority(tenantId);
    return {
      issuer: authority.issuerCommonName,
      caCertificatePem: authority.certPem,
      caCertificateFingerprint: this.sha256FingerprintFromCertificate(authority.cert),
    };
  }

  private resolveValidityDays(): number {
    const raw = Number(process.env.DEVICE_CERT_VALIDITY_DAYS ?? '365');
    if (!Number.isFinite(raw)) return 365;
    return Math.max(1, Math.min(3650, Math.trunc(raw)));
  }

  private normalizePem(value: string): string {
    const normalized = value
      .replace(/^\uFEFF/, '')
      .replace(/\\r\\n|\\n|\\r/g, '\n')
      .replace(/\r/g, '')
      .trim();
    const lines = normalized
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 3) {
      throw new BadRequestException('CSR must be PEM text starting with BEGIN CERTIFICATE REQUEST');
    }
    const begin = lines[0];
    const end = lines[lines.length - 1];
    const validBegin =
      begin === '-----BEGIN CERTIFICATE REQUEST-----' ||
      begin === '-----BEGIN NEW CERTIFICATE REQUEST-----';
    const validEnd =
      end === '-----END CERTIFICATE REQUEST-----' ||
      end === '-----END NEW CERTIFICATE REQUEST-----';
    if (!validBegin || !validEnd) {
      throw new BadRequestException('CSR must be PEM text starting with BEGIN CERTIFICATE REQUEST');
    }
    if (begin.includes('NEW CERTIFICATE REQUEST') !== end.includes('NEW CERTIFICATE REQUEST')) {
      throw new BadRequestException('CSR must be PEM text ending with END CERTIFICATE REQUEST');
    }
    const body = lines.slice(1, -1).join('');
    if (!body || !/^[A-Za-z0-9+/=]+$/.test(body) || body.length % 4 !== 0) {
      throw new BadRequestException('Invalid CSR format');
    }
    const canonical = [
      '-----BEGIN CERTIFICATE REQUEST-----',
      ...lines.slice(1, -1),
      '-----END CERTIFICATE REQUEST-----',
    ].join('\n');
    return `${canonical}\n`;
  }

  private parseAndValidateCsr(csrPem: string): DeviceCsr {
    try {
      const csr = forge.pki.certificationRequestFromPem(csrPem);
      if (!csr.publicKey) {
        throw new BadRequestException('Invalid CSR format');
      }
      if (!csr.verify()) {
        throw new BadRequestException('CSR signature verification failed');
      }
      return csr as DeviceCsr;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException('Invalid CSR format');
    }
  }

  private readCsrCommonName(csr: DeviceCsr): string | undefined {
    const cn = csr.subject.getField('CN') as { value?: unknown } | null;
    const value = typeof cn?.value === 'string' ? cn.value.trim() : '';
    return value || undefined;
  }

  private readCertCommonName(cert: forge.pki.Certificate): string | undefined {
    const cn = cert.subject.getField('CN') as { value?: unknown } | null;
    const value = typeof cn?.value === 'string' ? cn.value.trim() : '';
    return value || undefined;
  }

  private assertStrongKey(publicKey: forge.pki.PublicKey): void {
    const modulus = (publicKey as { n?: { bitLength?: () => number } }).n;
    if (!modulus || typeof modulus.bitLength !== 'function') {
      return;
    }
    const bits = Number(modulus.bitLength());
    if (!Number.isFinite(bits) || bits < 2048) {
      throw new BadRequestException('CSR public key must be at least RSA 2048');
    }
  }

  private buildLeafExtensions(csr: DeviceCsr, tenantId: string, deviceId: string): LeafExtension[] {
    const extensionRequest = csr.getAttribute({
      name: 'extensionRequest',
    }) as CsrExtensionRequest | null;
    const requested = extensionRequest?.extensions ?? [];
    const requestedSan = requested.find((entry) => entry.name === 'subjectAltName');

    const sanAltNames =
      requestedSan && Array.isArray(requestedSan.altNames) ? requestedSan.altNames : [];
    const canonicalDeviceSan = {
      type: 6, // URI
      value: `urn:veyviz:device:${tenantId}:${deviceId}`,
    };
    const preservedSanAltNames = sanAltNames.filter(
      (entry) => !this.isVeyvizDeviceUriAltName(entry),
    );

    return [
      { name: 'basicConstraints', cA: false },
      {
        name: 'keyUsage',
        digitalSignature: true,
        keyEncipherment: true,
      },
      {
        name: 'extKeyUsage',
        clientAuth: true,
      },
      {
        name: 'subjectAltName',
        altNames: [...preservedSanAltNames, canonicalDeviceSan],
      },
      { name: 'subjectKeyIdentifier' },
      { name: 'authorityKeyIdentifier', keyIdentifier: true },
    ];
  }

  private isVeyvizDeviceUriAltName(entry: unknown): boolean {
    if (!entry || typeof entry !== 'object') {
      return false;
    }
    const record = entry as { type?: unknown; value?: unknown };
    return (
      record.type === 6 &&
      typeof record.value === 'string' &&
      /^urn:veyviz:device:/i.test(record.value.trim())
    );
  }

  private async getOrCreateAuthority(tenantId: string): Promise<AuthorityMaterial> {
    const fileBased = this.readAuthorityFromFiles();
    if (fileBased) {
      return fileBased;
    }

    const env = this.readAuthorityFromEnv();
    if (env) {
      return env;
    }

    const existing = await this.caModel.findOne({ tenantId }).lean().exec();
    if (existing) {
      return this.parseAuthority(existing.certPem, existing.keyPem);
    }

    const generated = this.generateAuthorityForTenant(tenantId);
    await this.caModel
      .findOneAndUpdate(
        { tenantId },
        {
          tenantId,
          certPem: generated.certPem,
          keyPem: generated.keyPem,
          issuerCommonName: generated.issuerCommonName,
          generated: true,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
    this.logger.warn(
      `No DEVICE_CA_CERT_PEM/DEVICE_CA_KEY_PEM provided. Generated local CA for tenant ${tenantId}.`,
    );
    return generated;
  }

  private readAuthorityFromFiles(): AuthorityMaterial | null {
    const certPath = process.env.DEVICE_CA_CERT_PATH?.trim() || '';
    const keyPath = process.env.DEVICE_CA_KEY_PATH?.trim() || '';
    if (!certPath && !keyPath) {
      return null;
    }
    if (!certPath || !keyPath) {
      throw new BadRequestException('DEVICE_CA_CERT_PATH and DEVICE_CA_KEY_PATH must both be set');
    }
    if (!existsSync(certPath) || !existsSync(keyPath)) {
      throw new BadRequestException('DEVICE_CA_CERT_PATH/DEVICE_CA_KEY_PATH file does not exist');
    }
    const certPem = this.normalizeEnvPem(readFileSync(certPath, 'utf8'));
    const keyPem = this.normalizeEnvPem(readFileSync(keyPath, 'utf8'));
    return this.parseAuthority(certPem, keyPem);
  }

  private readAuthorityFromEnv(): AuthorityMaterial | null {
    const certPemRaw = process.env.DEVICE_CA_CERT_PEM;
    const keyPemRaw = process.env.DEVICE_CA_KEY_PEM;
    const certPem = certPemRaw ? this.normalizeEnvPem(certPemRaw) : '';
    const keyPem = keyPemRaw ? this.normalizeEnvPem(keyPemRaw) : '';
    if (!certPem && !keyPem) return null;
    if (!certPem || !keyPem) {
      throw new BadRequestException('DEVICE_CA_CERT_PEM and DEVICE_CA_KEY_PEM must both be set');
    }
    return this.parseAuthority(certPem, keyPem);
  }

  private normalizeEnvPem(value: string): string {
    const normalized = value.replace(/\\n/g, '\n').trim();
    return `${normalized}\n`;
  }

  private parseAuthority(certPem: string, keyPem: string): AuthorityMaterial {
    try {
      const cert = forge.pki.certificateFromPem(certPem);
      const privateKey = forge.pki.privateKeyFromPem(keyPem);
      const issuerCommonName = this.readCertCommonName(cert) || 'veyviz-device-ca';
      return { cert, privateKey, certPem, issuerCommonName };
    } catch {
      throw new BadRequestException('Invalid device CA certificate/key material');
    }
  }

  private generateAuthorityForTenant(tenantId: string): AuthorityMaterial & { keyPem: string } {
    const keyPair = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const cert = forge.pki.createCertificate();
    cert.publicKey = keyPair.publicKey;
    cert.serialNumber = this.randomSerialHex(16);
    const now = new Date();
    cert.validity.notBefore = now;
    cert.validity.notAfter = new Date(now.getTime() + 3650 * 24 * 60 * 60 * 1000);
    const commonName = process.env.DEVICE_CA_COMMON_NAME?.trim() || 'Veyviz Device Local CA';
    cert.setSubject([
      { name: 'commonName', value: `${commonName} (${tenantId})` },
      { name: 'organizationName', value: 'Veyviz' },
    ]);
    cert.setIssuer(cert.subject.attributes);
    cert.setExtensions([
      { name: 'basicConstraints', cA: true },
      {
        name: 'keyUsage',
        keyCertSign: true,
        cRLSign: true,
        digitalSignature: true,
      },
      { name: 'subjectKeyIdentifier' },
    ]);
    cert.sign(keyPair.privateKey, forge.md.sha256.create());

    const certPem = forge.pki.certificateToPem(cert);
    const keyPem = forge.pki.privateKeyToPem(keyPair.privateKey);
    return {
      cert,
      privateKey: keyPair.privateKey,
      certPem,
      keyPem,
      issuerCommonName: this.readCertCommonName(cert) || commonName,
    };
  }

  private randomSerialHex(bytes: number): string {
    const buffer = randomBytes(Math.max(1, bytes));
    // Keep the serial positive and non-zero per RFC 5280.
    buffer[0] = buffer[0] & 0x7f || 0x01;
    return buffer.toString('hex').replace(/^0+/, '') || '1';
  }

  private sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  private sha256FingerprintFromCertificate(cert: forge.pki.Certificate): string {
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    return createHash('sha256').update(Buffer.from(der, 'binary')).digest('hex');
  }

  private sha256FingerprintFromPublicKey(publicKey: forge.pki.PublicKey): string {
    const asn1 = forge.pki.publicKeyToAsn1(publicKey);
    const der = forge.asn1.toDer(asn1).getBytes();
    return createHash('sha256').update(Buffer.from(der, 'binary')).digest('hex');
  }
}
