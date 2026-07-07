import { NextRequest } from 'next/server';
import { hasForbiddenQueryParams, isCrossSiteMutation } from './request-guards';

describe('request-guards', () => {
  it('blocks short-form stream tokens in query parameters', () => {
    const searchParams = new URLSearchParams('st=signed-stream-token&foo=bar');
    expect(hasForbiddenQueryParams(searchParams)).toBe(true);
  });

  it('treats same-origin mutation requests as allowed', () => {
    const request = new NextRequest('https://hub.localtest.me/web-api/reports/run', {
      method: 'POST',
      headers: {
        origin: 'https://hub.localtest.me',
        host: 'hub.localtest.me',
        'x-forwarded-proto': 'https',
      },
    });

    expect(isCrossSiteMutation(request)).toBe(false);
  });

  it('blocks cross-site mutation requests', () => {
    const request = new NextRequest('https://hub.localtest.me/web-api/reports/run', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        host: 'hub.localtest.me',
        'x-forwarded-proto': 'https',
      },
    });

    expect(isCrossSiteMutation(request)).toBe(true);
  });
});
