import { resolveRequestSourceIp } from './request-audit';

describe('resolveRequestSourceIp', () => {
  const originalTrustedProxyCidrs = process.env.API_TRUSTED_PROXY_CIDRS;

  afterEach(() => {
    process.env.API_TRUSTED_PROXY_CIDRS = originalTrustedProxyCidrs;
  });

  it('fails closed to the direct caller for audit mode when the proxy is not trusted', () => {
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';

    const sourceIp = resolveRequestSourceIp(
      {
        ip: '198.51.100.22',
        headers: {
          'x-forwarded-for': '203.0.113.10',
          'x-real-ip': '203.0.113.11',
        },
      },
      'audit',
    );

    expect(sourceIp).toBe('198.51.100.22');
  });

  it('uses forwarded headers only when the direct caller is a trusted proxy', () => {
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';

    const sourceIp = resolveRequestSourceIp(
      {
        ip: '10.1.2.3',
        headers: {
          'x-forwarded-for': '203.0.113.10',
          'x-real-ip': '203.0.113.11',
        },
      },
      'audit',
    );

    expect(sourceIp).toBe('203.0.113.10');
  });
});
