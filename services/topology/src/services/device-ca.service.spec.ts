import * as forge from 'node-forge';
import { DeviceCaService } from './device-ca.service';

describe('DeviceCaService', () => {
  const envKeys = ['DEVICE_CA_CERT_PEM', 'DEVICE_CA_KEY_PEM'] as const;

  beforeEach(() => {
    for (const key of envKeys) {
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      delete process.env[key];
    }
  });

  function installTestCa() {
    const caKeys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const caCert = forge.pki.createCertificate();
    caCert.publicKey = caKeys.publicKey;
    caCert.serialNumber = '01';
    caCert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
    caCert.validity.notAfter = new Date('2036-01-01T00:00:00Z');
    caCert.setSubject([
      { name: 'commonName', value: 'Veyviz Device CA' },
      { name: 'organizationName', value: 'Veyviz' },
    ]);
    caCert.setIssuer(caCert.subject.attributes);
    caCert.setExtensions([
      { name: 'basicConstraints', cA: true },
      {
        name: 'keyUsage',
        keyCertSign: true,
        cRLSign: true,
        digitalSignature: true,
      },
      { name: 'subjectKeyIdentifier' },
    ]);
    caCert.sign(caKeys.privateKey, forge.md.sha256.create());

    process.env.DEVICE_CA_CERT_PEM = forge.pki.certificateToPem(caCert);
    process.env.DEVICE_CA_KEY_PEM = forge.pki.privateKeyToPem(caKeys.privateKey);
  }

  function createCsr(commonName: string, extensions: Array<Record<string, unknown>> = []) {
    const csrKeys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const csr = forge.pki.createCertificationRequest();
    csr.publicKey = csrKeys.publicKey;
    csr.setSubject([{ name: 'commonName', value: commonName }]);
    if (extensions.length) {
      csr.setAttributes([
        {
          name: 'extensionRequest',
          extensions,
        },
      ]);
    }
    csr.sign(csrKeys.privateKey, forge.md.sha256.create());
    return forge.pki.certificationRequestToPem(csr);
  }

  it('issues a leaf certificate from a valid CSR', async () => {
    installTestCa();

    const service = new DeviceCaService({} as never);
    const result = await service.issueCertificateFromCsr(
      'demo',
      'qa-device-370919',
      createCsr('qa-device-370919'),
    );

    const leaf = forge.pki.certificateFromPem(result.certificatePem);
    const cn = leaf.subject.getField('CN');
    const san = leaf.getExtension('subjectAltName') as
      | { altNames?: Array<{ type?: number; value?: string }> }
      | undefined;

    expect(cn?.value).toBe('qa-device-370919');
    expect(
      san?.altNames?.some(
        (entry) => entry.type === 6 && entry.value === 'urn:veyviz:device:demo:qa-device-370919',
      ),
    ).toBe(true);
    expect(result.certificateChainPem).toHaveLength(1);
  });

  it('preserves CSR DNS/IP SANs and appends the canonical Veyviz device URI SAN', async () => {
    installTestCa();

    const service = new DeviceCaService({} as never);
    const result = await service.issueCertificateFromCsr(
      'demo',
      'qa-device-sans',
      createCsr('qa-device-sans', [
        {
          name: 'subjectAltName',
          altNames: [
            { type: 2, value: 'qa-device-sans.local' },
            { type: 7, ip: '127.0.0.1' },
            { type: 6, value: 'urn:veyviz:device:evil:qa-device-sans' },
          ],
        },
      ]),
    );

    const leaf = forge.pki.certificateFromPem(result.certificatePem);
    const san = leaf.getExtension('subjectAltName') as
      | { altNames?: Array<{ type?: number; value?: string; ip?: string }> }
      | undefined;
    const altNames = san?.altNames ?? [];

    expect(
      altNames.some((entry) => entry.type === 2 && entry.value === 'qa-device-sans.local'),
    ).toBe(true);
    expect(altNames.some((entry) => entry.type === 7 && entry.ip === '127.0.0.1')).toBe(true);
    expect(
      altNames.some(
        (entry) => entry.type === 6 && entry.value === 'urn:veyviz:device:demo:qa-device-sans',
      ),
    ).toBe(true);
    expect(
      altNames.some(
        (entry) => entry.type === 6 && entry.value === 'urn:veyviz:device:evil:qa-device-sans',
      ),
    ).toBe(false);
  });
});
