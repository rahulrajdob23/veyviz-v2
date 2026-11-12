import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type * as forge from 'node-forge';
import {
  DeviceIdentityStore,
  type IdentitySubjectKind,
} from '../persistence/device-identity.store';

type Authority = {
  cert: forge.pki.Certificate;
  privateKey: forge.pki.rsa.PrivateKey;
  certPem: string;
  keyPem: string;
  issuerCommonName: string;
};

type VerifiedCsr = forge.pki.CertificateSigningRequest & {
  publicKey: forge.pki.PublicKey;
};

@Injectable()
export class CertificateAuthorityService {
  private forgeModule: typeof forge | null = null;
  private readonly logger = new Logger(CertificateAuthorityService.name);

  constructor(private readonly store: DeviceIdentityStore) {}

  // node-forge is a whole crypto stack in JavaScript — roughly a megabyte of
  // source pulled in as one barrel — and the pod was loading it at boot even
  // though most of what this service does (device registration, bootstrap
  // tokens, policy reads) never signs a certificate. It is loaded here, on the
  // first certificate operation, so a pod that never issues one never pays it.
  private get forge(): typeof forge {
    if (!this.forgeModule) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.forgeModule = require('node-forge') as typeof forge;
    }
    return this.forgeModule;
  }

  async issue(tenantId: string, kind: IdentitySubjectKind, subjectId: string, csrPemRaw: string) {
    const csrPem = this.normalizeCsr(csrPemRaw);
    const csr = this.parseCsr(csrPem);
    const commonName = this.commonName(csr.subject);
    if (commonName && commonName !== subjectId) {
      throw new BadRequestException(
        `CSR commonName (${commonName}) must match ${kind === 'device' ? 'deviceId' : 'clientId'} (${subjectId})`,
      );
    }
    this.assertStrongKey(csr.publicKey);
    const authority = await this.authority(tenantId, kind);
    const now = new Date();
    // A leaf cannot outlive its issuer. Every peer that walks the chain rejects a
    // certificate once the CA above it has expired, so an authority with a week
    // left must not hand out a year-long certificate: the device would trust it
    // and the fleet would refuse it, with no error at issuance time to explain it.
    const validTo = new Date(
      Math.min(
        now.getTime() + this.validityDays(kind) * 86_400_000,
        authority.cert.validity.notAfter.getTime(),
      ),
    );
    const serial = this.serial();
    const cert = this.forge.pki.createCertificate();
    cert.publicKey = csr.publicKey;
    cert.serialNumber = serial;
    cert.validity.notBefore = now;
    cert.validity.notAfter = validTo;
    cert.setSubject([{ name: 'commonName', value: subjectId }]);
    cert.setIssuer(authority.cert.subject.attributes);
    cert.setExtensions([
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', clientAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          {
            type: 6,
            value: `urn:veyviz:${kind === 'device' ? 'device' : 'service-client'}:${tenantId}:${subjectId}`,
          },
        ],
      },
      { name: 'subjectKeyIdentifier' },
      {
        name: 'authorityKeyIdentifier',
        keyIdentifier: this.forge.util.hexToBytes(
          (authority.cert.getExtension('subjectKeyIdentifier') as
            | { subjectKeyIdentifier?: string }
            | null)?.subjectKeyIdentifier ?? authority.cert.generateSubjectKeyIdentifier().toHex(),
        ),
      },
    ]);
    cert.sign(authority.privateKey, this.forge.md.sha256.create());
    const certificatePem = this.forge.pki.certificateToPem(cert);
    return {
      serial,
      issuer: authority.issuerCommonName,
      validFrom: now.toISOString(),
      validTo: validTo.toISOString(),
      fingerprint: this.certFingerprint(cert),
      csrFingerprint: this.sha256(csrPem),
      publicKeyFingerprint: this.publicKeyFingerprint(csr.publicKey),
      certificatePem,
      certificateChainPem: [authority.certPem],
    };
  }

  async bundle(tenantId: string, kind: IdentitySubjectKind) {
    const authority = await this.authority(tenantId, kind);
    return {
      issuer: authority.issuerCommonName,
      caCertificatePem: authority.certPem,
      caCertificateFingerprint: this.certFingerprint(authority.cert),
    };
  }

  /** Public read never creates or persists an authority. */
  async existingPublicBundle(tenantId:string,kind:IdentitySubjectKind){
    const configured=this.readConfiguredAuthority(kind),stored=configured?null:await this.store.getAuthority(tenantId,kind);
    const authority=configured??(stored?this.parseAuthority(stored.cert_pem,stored.key_pem,`the stored ${kind} certificate authority`):null);
    if(!authority)throw new Error('certificate_authority_unavailable');
    const fingerprint=this.certFingerprint(authority.cert);return {version:1 as const,tenantId,purpose:kind,issuer:authority.issuerCommonName,revision:fingerprint,caCertificatePem:authority.certPem,caCertificateFingerprint:fingerprint};
  }
  private async authority(tenantId: string, kind: IdentitySubjectKind): Promise<Authority> {
    const configured = this.readConfiguredAuthority(kind);
    if (configured) return configured;
    const storedSource = `the stored ${kind} certificate authority for tenant ${tenantId}`;
    const stored = await this.store.getAuthority(tenantId, kind);
    if (stored) return this.parseAuthority(stored.cert_pem, stored.key_pem, storedSource);
    const generated = this.generateAuthority(tenantId, kind);
    const persisted = await this.store.putAuthority({
      tenantId,
      kind,
      certPem: generated.certPem,
      keyPem: generated.keyPem,
      issuerCommonName: generated.issuerCommonName,
    });
    if (!persisted) throw new Error('certificate authority persistence failed');
    return this.parseAuthority(persisted.cert_pem, persisted.key_pem, storedSource);
  }

  private readConfiguredAuthority(kind: IdentitySubjectKind): Authority | null {
    const prefix = kind === 'device' ? 'DEVICE_CA' : 'SERVICE_CLIENT_CA';
    const certPath = process.env[`${prefix}_CERT_PATH`]?.trim();
    const keyPath = process.env[`${prefix}_KEY_PATH`]?.trim();
    if (certPath || keyPath) {
      if (!certPath || !keyPath || !existsSync(certPath) || !existsSync(keyPath)) {
        this.caUnavailable(
          `${prefix}_CERT_PATH and ${prefix}_KEY_PATH`,
          `${prefix}_CERT_PATH and ${prefix}_KEY_PATH must exist`,
        );
      }
      return this.parseAuthority(
        readFileSync(certPath, 'utf8'),
        readFileSync(keyPath, 'utf8'),
        `${prefix}_CERT_PATH and ${prefix}_KEY_PATH`,
      );
    }
    const certPem = process.env[`${prefix}_CERT_PEM`]?.trim();
    const keyPem = process.env[`${prefix}_KEY_PEM`]?.trim();
    if (!certPem && !keyPem) return null;
    if (!certPem || !keyPem) {
      this.caUnavailable(
        `${prefix}_CERT_PEM and ${prefix}_KEY_PEM`,
        `${prefix}_CERT_PEM and ${prefix}_KEY_PEM must both be set`,
      );
    }
    return this.parseAuthority(
      certPem.replace(/\\n/g, '\n'),
      keyPem.replace(/\\n/g, '\n'),
      `${prefix}_CERT_PEM and ${prefix}_KEY_PEM`,
    );
  }

  private generateAuthority(tenantId: string, kind: IdentitySubjectKind): Authority {
    const keyPair = this.forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const cert = this.forge.pki.createCertificate();
    cert.publicKey = keyPair.publicKey;
    cert.serialNumber = this.serial();
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date(Date.now() + 3650 * 86_400_000);
    const label = kind === 'device' ? 'Veyviz Device CA' : 'Veyviz Service Client CA';
    cert.setSubject([
      { name: 'commonName', value: `${label} (${tenantId})` },
      { name: 'organizationName', value: 'Veyviz' },
    ]);
    cert.setIssuer(cert.subject.attributes);
    cert.setExtensions([
      { name: 'basicConstraints', cA: true },
      { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true },
      { name: 'subjectKeyIdentifier' },
    ]);
    cert.sign(keyPair.privateKey, this.forge.md.sha256.create());
    return {
      cert,
      privateKey: keyPair.privateKey,
      certPem: this.forge.pki.certificateToPem(cert),
      keyPem: this.forge.pki.privateKeyToPem(keyPair.privateKey),
      issuerCommonName: this.commonName(cert.subject) ?? label,
    };
  }

  private parseAuthority(certPemRaw: string, keyPemRaw: string, source: string): Authority {
    let parsed: { cert: forge.pki.Certificate; privateKey: forge.pki.rsa.PrivateKey };
    const certPem = `${certPemRaw.replace(/\\n/g, '\n').trim()}\n`;
    const keyPem = `${keyPemRaw.replace(/\\n/g, '\n').trim()}\n`;
    try {
      parsed = {
        cert: this.forge.pki.certificateFromPem(certPem),
        privateKey: this.forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey,
      };
    } catch {
      this.caUnavailable(source, `invalid certificate authority material from ${source}`);
    }
    // Deliberately outside the try: these checks throw the message that tells an
    // operator which one failed, and a catch here would flatten all of them back
    // into 'invalid certificate authority material'.
    this.assertAuthorityUsable(parsed.cert, parsed.privateKey, source);
    return {
      cert: parsed.cert,
      privateKey: parsed.privateKey,
      certPem,
      keyPem,
      issuerCommonName: this.commonName(parsed.cert.subject) ?? 'Veyviz Identity CA',
    };
  }

  // A broken, missing, or mismatched certificate authority is this deployment's
  // fault, never the caller's. Answering 400 sends an operator hunting through a
  // CSR that was fine, and repeats the detail of how the CA is mounted to anyone
  // who can reach the endpoint. The reason stays in the log; the wire gets 503
  // and one sentence.
  private caUnavailable(source: string, detail: string): never {
    this.logger.error(JSON.stringify({ event: 'certificate_authority_unusable', source, detail }));
    throw new ServiceUnavailableException('certificate authority is unavailable');
  }

  // A certificate and a private key parse independently of each other, so a
  // mis-mounted secret — certificate from one Secret Manager entry, key from
  // another — parses cleanly and then signs a whole fleet of mTLS identities that
  // no peer can verify. Nothing errors at boot and nothing errors at issuance;
  // the first symptom is devices failing to connect. Same for a CA that is not a
  // CA, or one that expired: every certificate it signs is dead on arrival.
  private assertAuthorityUsable(
    cert: forge.pki.Certificate,
    privateKey: forge.pki.rsa.PrivateKey,
    source: string,
  ) {
    const publicKey = cert.publicKey as forge.pki.rsa.PublicKey | undefined;
    if (!publicKey?.n || !privateKey?.n) {
      this.caUnavailable(
        source,
        `certificate authority material from ${source} must be an RSA certificate with an RSA private key`,
      );
    }
    if (
      publicKey.n.compareTo(privateKey.n) !== 0 ||
      !publicKey.e ||
      !privateKey.e ||
      publicKey.e.compareTo(privateKey.e) !== 0
    ) {
      this.caUnavailable(
        source,
        `certificate authority private key from ${source} does not match its certificate: the certificate and the key are from different CAs`,
      );
    }
    // Matching modulus and exponent is not possession. A key whose CRT parameters
    // are damaged — a truncated restore, a hand-patched PEM — still parses, still
    // reports the same modulus, and still signs; the signatures simply do not
    // verify against the certificate. Comparing numbers passes that key. Signing
    // a challenge and checking it against the certificate is the only test that
    // fails it, and it is the same operation every issuance depends on.
    if (!this.provesPossession(publicKey, privateKey)) {
      this.caUnavailable(
        source,
        `certificate authority private key from ${source} cannot produce a signature its own certificate verifies: the key material is damaged`,
      );
    }
    if (publicKey.n.bitLength() < 2048) {
      this.caUnavailable(
        source,
        `certificate authority key from ${source} must be at least RSA 2048`,
      );
    }
    const basicConstraints = cert.getExtension('basicConstraints') as { cA?: boolean } | undefined;
    if (!basicConstraints?.cA) {
      this.caUnavailable(
        source,
        `certificate authority certificate from ${source} is not a CA certificate: basicConstraints cA is not true`,
      );
    }
    // Refused rather than warned: certificates signed by an expired CA are
    // rejected by every peer that checks the chain, so continuing to issue them
    // would keep reporting success while the fleet cannot connect.
    if (cert.validity.notAfter.getTime() < Date.now()) {
      this.caUnavailable(
        source,
        `certificate authority certificate from ${source} expired on ${cert.validity.notAfter.toISOString()} and must be replaced`,
      );
    }
    // The same argument in the other direction: a CA whose validity has not begun
    // — a clock-skewed mint, a pre-staged rotation mounted early — is rejected by
    // those same peers today, so anything it signs now is dead on arrival too.
    if (cert.validity.notBefore.getTime() > Date.now()) {
      this.caUnavailable(
        source,
        `certificate authority certificate from ${source} is not valid until ${cert.validity.notBefore.toISOString()} and cannot sign yet`,
      );
    }
  }

  // Sign a fresh random challenge with the private key and check it with the key
  // inside the certificate. Fresh because a fixed challenge would let a cached
  // signature stand in for the key.
  private provesPossession(
    publicKey: forge.pki.rsa.PublicKey,
    privateKey: forge.pki.rsa.PrivateKey,
  ) {
    const challenge = randomBytes(32).toString('hex');
    try {
      const toSign = this.forge.md.sha256.create();
      toSign.update(challenge, 'utf8');
      const signature = privateKey.sign(toSign);
      const toVerify = this.forge.md.sha256.create();
      toVerify.update(challenge, 'utf8');
      return publicKey.verify(toVerify.digest().getBytes(), signature);
    } catch {
      return false;
    }
  }

  private normalizeCsr(value: string) {
    const normalized = value
      .replace(/^\uFEFF/, '')
      .replace(/\\r\\n|\\n|\\r/g, '\n')
      .trim();
    if (!normalized.includes('BEGIN CERTIFICATE REQUEST')) {
      throw new BadRequestException('CSR must be PEM text starting with BEGIN CERTIFICATE REQUEST');
    }
    return `${normalized}\n`;
  }

  private parseCsr(value: string): VerifiedCsr {
    try {
      const csr = this.forge.pki.certificationRequestFromPem(value);
      if (!csr.publicKey) throw new BadRequestException('CSR public key is missing');
      if (!csr.verify()) throw new BadRequestException('CSR signature verification failed');
      return csr as VerifiedCsr;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Invalid CSR format');
    }
  }

  private assertStrongKey(publicKey: forge.pki.PublicKey) {
    const modulus = (publicKey as forge.pki.rsa.PublicKey).n;
    if (modulus && modulus.bitLength() < 2048) {
      throw new BadRequestException('CSR public key must be at least RSA 2048');
    }
  }

  private commonName(subject: { getField(name: string): { value?: unknown } | null }) {
    const value = subject.getField('CN')?.value;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private validityDays(kind: IdentitySubjectKind) {
    const key =
      kind === 'device' ? 'DEVICE_CERT_VALIDITY_DAYS' : 'SERVICE_CLIENT_CERT_VALIDITY_DAYS';
    const parsed = Number(process.env[key] ?? '365');
    return Number.isFinite(parsed) ? Math.max(1, Math.min(3650, Math.trunc(parsed))) : 365;
  }

  private serial() {
    const bytes = randomBytes(16);
    bytes[0] = bytes[0] & 0x7f || 0x01;
    return bytes.toString('hex').replace(/^0+/, '') || '1';
  }

  private sha256(value: string | Buffer) {
    return createHash('sha256').update(value).digest('hex');
  }

  private certFingerprint(cert: forge.pki.Certificate) {
    const der = this.forge.asn1.toDer(this.forge.pki.certificateToAsn1(cert)).getBytes();
    return this.sha256(Buffer.from(der, 'binary'));
  }

  private publicKeyFingerprint(publicKey: forge.pki.PublicKey) {
    const der = this.forge.asn1.toDer(this.forge.pki.publicKeyToAsn1(publicKey)).getBytes();
    return this.sha256(Buffer.from(der, 'binary'));
  }
}
