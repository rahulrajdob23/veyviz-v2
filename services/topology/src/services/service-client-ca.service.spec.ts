import * as forge from 'node-forge';
import { ServiceClientCaService } from './service-client-ca.service';

describe('ServiceClientCaService', () => {
  const envKeys = ['SERVICE_CLIENT_CA_CERT_PEM', 'SERVICE_CLIENT_CA_KEY_PEM'] as const;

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

  it('issues a service client leaf certificate with the authoritative SAN', async () => {
    const caKeys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const caCert = forge.pki.createCertificate();
    caCert.publicKey = caKeys.publicKey;
    caCert.serialNumber = '01';
    caCert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
    caCert.validity.notAfter = new Date('2036-01-01T00:00:00Z');
    caCert.setSubject([
      { name: 'commonName', value: 'Veyviz Service Client CA' },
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

    process.env.SERVICE_CLIENT_CA_CERT_PEM = forge.pki.certificateToPem(caCert);
    process.env.SERVICE_CLIENT_CA_KEY_PEM = forge.pki.privateKeyToPem(caKeys.privateKey);

    const csrKeys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
    const csr = forge.pki.createCertificationRequest();
    csr.publicKey = csrKeys.publicKey;
    csr.setSubject([{ name: 'commonName', value: 'ai-service' }]);
    csr.sign(csrKeys.privateKey, forge.md.sha256.create());

    const service = new ServiceClientCaService({} as never);
    const result = await service.issueCertificateFromCsr(
      'tenant-a',
      'ai-service',
      forge.pki.certificationRequestToPem(csr),
    );

    const leaf = forge.pki.certificateFromPem(result.certificatePem);
    const cn = leaf.subject.getField('CN');
    const san = leaf.getExtension('subjectAltName') as
      | { altNames?: Array<{ type?: number; value?: string }> }
      | undefined;

    expect(cn?.value).toBe('ai-service');
    expect(
      san?.altNames?.some(
        (entry) =>
          entry.type === 6 && entry.value === 'urn:veyviz:service-client:tenant-a:ai-service',
      ),
    ).toBe(true);
    expect(result.certificateChainPem).toHaveLength(1);
  });
});
