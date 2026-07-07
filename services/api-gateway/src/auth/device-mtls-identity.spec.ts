import { resolveDeviceMtlsIdentity } from './device-mtls-identity';

describe('resolveDeviceMtlsIdentity', () => {
  function pemFromDerBase64(derBase64: string) {
    const wrapped = derBase64.match(/.{1,64}/g)?.join('\n') ?? derBase64;
    return `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`;
  }

  const dnsOnlyCertificateDerBase64 = [
    'MIIC6jCCAdKgAwIBAgIBATANBgkqhkiG9w0BAQsFADAeMRwwGgYDVQQD',
    'ExNkZXZpY2Utd2l0aC1kbnMtc2FuMB4XDTI2MDEwMTAwMDAwMFoXDTM2',
    'MDEwMTAwMDAwMFowHjEcMBoGA1UEAxMTZGV2aWNlLXdpdGgtZG5zLXNh',
    'bjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAKbM+Xs2kJo4',
    'os+pK5OpPC9/CDYs1emTViXpRYOOr6abShklZc0GoWmVci3B1OhXrioT',
    'QVgJKIQmdlky3IyU2zhzG6qP/PxmmTiypDRQuZV4PZRoKXKSL9+wwgdy',
    'hglxjR7MZonwiM5v9P2qPHoUd5PaaJjN3EtnSmq+qzFUZCgpB0yoPoBp',
    'AedW1M9fxvFEdvUMKhkeqqirCUrMv6+/ZncFKXoWiPs4bkSBckbfsqq/',
    'ddbR2FZhjxQJjyDG8IqgJOmNbgYqCZnMGF2Nd+Ym17WWOjS6kNtmgRfZ',
    'gXUL/VTAInYkBEVJ/YALwMlqXWeexG/nDJrHVolDc1JfW951IRUCAwEA',
    'AaMzMDEwCQYDVR0TBAIwADAkBgNVHREEHTAbghlkZXZpY2Utd2l0aC1k',
    'bnMtc2FuLmxvY2FsMA0GCSqGSIb3DQEBCwUAA4IBAQBbC0UlO/e36vZ8',
    'LNXH+ygOc4XYu/KxTKJlaB/FSJDKugd8oXzS9ZdAq/v+MQpkHt3hvdwc',
    'LYOVOr5rOybCQWIOkNFzZfj4KP/ARO8WW1hub5WUkYhU6eAXDu0sh7fr',
    'PpHGI4UHNpeg9xQLq9mZSxedWzm4W8mT+q4SNXUQQHJH+h4UOXKwYT/W',
    'rjI/aS3+I5VGQPobsWDLLRBgAtJyZLuqzF7O6xCYtNgxEXnw11sC8SZN',
    'gK7SaZyAnWlqaW3VGegGyyem8su5EuvpdkcCJoopsocMr09ZGBbEOccu',
    'ZQ7zxEPbSW2R0p6VVwdeMVfcrYUV18HTzboa7RRzHWekjqvH',
  ].join('');
  const veyvizUriCertificateDerBase64 = [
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

  it('derives device identity from the forwarded certificate subject', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'fingerprint-1',
      'x-client-cert-subject': 'CN=device-01,O=Veyviz',
      'x-client-cert-tenant': 'tenant-01',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'fingerprint-1',
      fingerprintSource: 'header',
      deviceId: 'device-01',
      tenantId: 'tenant-01',
    });
  });

  it('does not let explicit forwarded device id override certificate subject identity', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'fingerprint-2',
      'x-client-cert-subject': 'CN=device-subject,O=Veyviz',
      'x-device-id': 'device-header',
      'x-client-cert-tenant': 'tenant-header',
    });

    expect(identity.deviceId).toBe('device-subject');
    expect(identity.tenantId).toBe('tenant-header');
  });

  it('uses trusted tenant fallback when a parsed legacy cert lacks Veyviz URI SAN', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-der-base64': dnsOnlyCertificateDerBase64,
      'x-client-cert-tenant': 'tenant-header',
    });

    expect(identity).toMatchObject({
      verified: true,
      deviceId: 'device-with-dns-san',
      tenantId: 'tenant-header',
    });
  });

  it('prefers the Veyviz URI SAN over tenant fallback headers', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-der-base64': veyvizUriCertificateDerBase64,
      'x-client-cert-tenant': 'tenant-header',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprintSource: 'der',
      deviceId: 'device-san',
      tenantId: 'tenant-san',
    });
  });

  it('accepts Google load balancer RFC 9440 byte sequence DER headers', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'true',
      'x-client-cert-der-base64': `:${veyvizUriCertificateDerBase64}:`,
      'x-client-cert-tenant': 'tenant-header',
    });

    expect(identity).toMatchObject({
      verified: true,
      deviceId: 'device-san',
      tenantId: 'tenant-san',
    });
  });

  it('prefers parsed DER certificate fingerprint over forwarded fingerprint headers', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'true',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-der-base64': `:${veyvizUriCertificateDerBase64}:`,
      'x-client-cert-tenant': 'tenant-header',
    });

    expect(identity.fingerprint).toBeTruthy();
    expect(identity.fingerprint).not.toBe('aabbcc');
    expect(identity.fingerprintSource).toBe('der');
  });

  it('derives tenant and device from forwarded URI SAN headers when DER is absent', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=device-from-subject,O=Veyviz',
      'x-client-cert-uri-sans':
        'URI:urn:veyviz:device:tenant-from-san:device-from-san',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      deviceId: 'device-from-san',
      tenantId: 'tenant-from-san',
    });
  });

  it('derives tenant and device from bare forwarded URI SAN headers when DER is absent', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=device-from-subject,O=Veyviz',
      'x-client-cert-uri-sans':
        'urn:veyviz:device:tenant-from-san:device-from-san',
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      deviceId: 'device-from-san',
      tenantId: 'tenant-from-san',
    });
  });

  it('derives tenant and device from Google load balancer Base64 URI SAN headers', () => {
    const encodedUriSan = Buffer.from(
      'urn:veyviz:device:kgf-studio:rpi-studio',
      'utf8',
    ).toString('base64');

    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint':
        'dHdvLXRoaXJ0eS10d28tYnl0ZS1maW5nZXJwcmludCE=',
      'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      'x-client-cert-uri-sans': encodedUriSan,
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint:
        '74776f2d7468697274792d74776f2d627974652d66696e6765727072696e7421',
      deviceId: 'rpi-studio',
      tenantId: 'kgf-studio',
    });
  });
  it('derives tenant and device from URL-encoded forwarded URI SAN headers', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-fingerprint': 'AA:BB:CC',
      'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      'x-client-cert-uri-sans': encodeURIComponent(
        'urn:veyviz:device:kgf-studio:rpi-studio',
      ),
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprint: 'aabbcc',
      deviceId: 'rpi-studio',
      tenantId: 'kgf-studio',
    });
  });

  it('derives tenant and device from URL-encoded forwarded leaf certificate headers', () => {
    const identity = resolveDeviceMtlsIdentity({
      'x-client-cert-verified': 'SUCCESS',
      'x-client-cert-der-base64': encodeURIComponent(
        pemFromDerBase64(veyvizUriCertificateDerBase64),
      ),
    });

    expect(identity).toMatchObject({
      verified: true,
      fingerprintSource: 'pem',
      deviceId: 'device-san',
      tenantId: 'tenant-san',
    });
  });
});
