import { resolveServiceClientMtlsIdentity } from './service-client-mtls-identity';

describe('service client mTLS identity', () => {
  const certificateDerBase64 = [
    'MIIDBDCCAeygAwIBAgIBATANBgkqhkiG9w0BAQsFADAZMRcwFQYDVQQD',
    'Ew5kZXZpY2Utc3ViamVjdDAeFw0yNjAxMDEwMDAwMDBaFw0zNjAxMDEw',
    'MDAwMDBaMBkxFzAVBgNVBAMTDmRldmljZS1zdWJqZWN0MIIBIjANBgkq',
    'hkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4fT78rRu342QLTc4xjA8pDp6',
    'nOxCgOx0q1z4EnP9SzxhXdf4zNqazFdm7u7xcfhUb/KGbE2+iDugDdal',
    'isS+kQzpOYVLQkPUXflpXsKfs67Lv+W6RIFCnOqtIdHv8mvFYOSjP32t',
    'NhXLpQmBzgOIf5UFAUwbokcN95pPp5Nt/KBTUG/p9M0TZauUh5nYb9GC',
    'qKhmquj8MTyRuT2WVrpAhAU8XUTvgNbdtOEPqdERw56cDp82mBKP8uT6',
    'br5C+OFSaG2wYKaoGeb4WiUBVg5fjRbFMAq9YWtYcwM8scWrz5SfhQ4q',
    '3gahojx2iLsh5Qo+q2ndI/evSaaBKpunQGuVvwIDAQABo1cwVTAJBgNV',
    'HRMEAjAAMEgGA1UdEQRBMD+CFGRldmljZS1zdWJqZWN0LmxvY2Fshid1',
    'cm46dmV5dml6OmRldmljZTp0ZW5hbnQtc2FuOmRldmljZS1zYW4wDQYJ',
    'KoZIhvcNAQELBQADggEBAG+2jzSlko1Qjf+2Lu5flmQdsbfMFybP2DeX',
    'snQGcafKqTQA8U2kKYTLDKDCgH9eIf/bvdtpG9B5TA0DOVXjqfFsyyLT',
    'UQHJwYJu8I+Hr9TDsZ1Ge5U1X6P3AbV63EF+3VbivYo5Te7HZW3Xlqm6',
    'iSQOeU0IlmVxLgPGNnf9z5s5eWY3kt4Xbsw7M5FbwW9cKHlGhw03+5jK',
    '74N0dH0I02OHWNtE3vidxk3huzICB0jAv5nKXiUlKozZzYaoJXldVLd+',
    'xz0XAWofYH/gLh58DanCG2efTXbtq1RNbpMJ8ZTbVAwUkTd+KY+wnlX8',
    'O6nGS8Ylff8nU7qwWuwfuOtKhgk=',
  ].join('');

  function pemFromDerBase64(derBase64: string) {
    const wrapped = derBase64.match(/.{1,64}/g)?.join('\n') ?? derBase64;
    return `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`;
  }

  it('extracts clientId from the subject CN and tenant from forwarded headers', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
      'x-client-cert-tenant': 'tenant-a',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      fingerprintSource: 'header',
      tenantId: 'tenant-a',
      clientId: 'ai-service',
    });
  });

  it('does not let explicit forwarded service client id override certificate subject identity', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-service-client-id': 'veyviz-processor',
      'x-client-cert-tenant': 'tenant-a',
      'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
    });

    expect(identity.clientId).toBe('ai-service');
    expect(identity.tenantId).toBe('tenant-a');
  });

  it('normalizes Google load balancer base64 SHA-256 fingerprints to stored hex format', () => {
    const fingerprintBytes = Buffer.from('aa'.repeat(32), 'hex');
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': fingerprintBytes.toString('base64'),
      'x-client-cert-tenant': 'tenant-a',
      'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
    });

    expect(identity.fingerprint).toBe('aa'.repeat(32));
  });

  it('accepts Google load balancer RFC 9440 byte sequence DER headers', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'true',
      'x-client-cert-der-base64': `:${certificateDerBase64}:`,
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprintSource: 'der',
      clientId: 'device-subject',
    });
    expect(identity.fingerprint).toBeTruthy();
  });

  it('prefers parsed DER certificate fingerprint over forwarded fingerprint headers', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'true',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-der-base64': `:${certificateDerBase64}:`,
    });

    expect(identity.fingerprint).toBeTruthy();
    expect(identity.fingerprint).not.toBe('aabbcc');
    expect(identity.fingerprintSource).toBe('der');
  });

  it('derives tenant and client id from forwarded URI SAN headers when DER is absent', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=ai-from-subject,O=Veyviz',
      'x-client-cert-uri-sans':
        'URI:urn:veyviz:service-client:tenant-from-san:ai-from-san',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      tenantId: 'tenant-from-san',
      clientId: 'ai-from-san',
    });
  });

  it('derives tenant and client id from bare forwarded URI SAN headers when DER is absent', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=ai-from-subject,O=Veyviz',
      'x-client-cert-uri-sans':
        'urn:veyviz:service-client:tenant-from-san:ai-from-san',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      tenantId: 'tenant-from-san',
      clientId: 'ai-from-san',
    });
  });

  it('derives tenant and client id from URL-encoded forwarded URI SAN headers', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=ai-from-subject,O=Veyviz',
      'x-client-cert-uri-sans': encodeURIComponent(
        'urn:veyviz:service-client:tenant-from-san:ai-from-san',
      ),
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      tenantId: 'tenant-from-san',
      clientId: 'ai-from-san',
    });
  });

  it('derives tenant and client id from Google load balancer Base64 URI SAN headers', () => {
    const encodedUriSan = Buffer.from(
      'urn:veyviz:service-client:tenant-from-san:ai-from-san',
      'utf8',
    ).toString('base64');

    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint':
        'dHdvLXRoaXJ0eS10d28tYnl0ZS1maW5nZXJwcmludCE=',
      'x-client-cert-subject': 'CN=ai-from-subject,O=Veyviz',
      'x-client-cert-uri-sans': encodedUriSan,
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint:
        '74776f2d7468697274792d74776f2d627974652d66696e6765727072696e7421',
      tenantId: 'tenant-from-san',
      clientId: 'ai-from-san',
    });
  });

  it('accepts URL-encoded forwarded leaf certificate headers', () => {
    const identity = resolveServiceClientMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-der-base64': encodeURIComponent(
        pemFromDerBase64(certificateDerBase64),
      ),
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprintSource: 'der',
      clientId: 'device-subject',
    });
    expect(identity.fingerprint).toBeTruthy();
  });
});
