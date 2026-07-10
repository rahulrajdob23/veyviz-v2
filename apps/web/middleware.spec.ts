jest.mock('@/lib/auth/nextauth-token', () => ({
  readNextAuthToken: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { middleware } from './middleware';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';

describe('web middleware', () => {
  beforeEach(() => {
    process.env.KEYCLOAK_REALM = 'demo';
    delete process.env.TENANT_DEFAULT_LOCALE;
    delete process.env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALE;
    jest.resetAllMocks();
  });

  it('lets machine live client routes reach their bearer-auth handlers', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/web-api/live/client/credentials'),
    );

    expect(readNextAuthToken).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('lets service-client admin routes reach the BFF without redirecting to login', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/web-api/service-clients/bootstrap-token'),
    );

    expect(readNextAuthToken).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('publishes imported mobile Stitch preview assets without login', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest(
        'https://app.example.test/mobile-preview/stitch/a02_sign_in_redesigned/code.html',
      ),
    );

    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('still redirects browser routes without a session to login', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const localeRedirect = await middleware(
      new NextRequest('https://app.example.test/live', {
        headers: {
          'accept-language': 'ar-SA,ar;q=0.9,en;q=0.8',
        },
      }),
    );

    expect(localeRedirect.status).toBe(307);
    expect(localeRedirect.headers.get('location')).toBe('https://app.example.test/en/live');

    const response = await middleware(new NextRequest('https://app.example.test/en/live'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/en/login?callbackUrl=%2Fen%2Flive');
    expect(new URL(response.headers.get('location') ?? '').searchParams.get('tenant')).toBeNull();
  });

  it('does not let a stale tenant cookie bypass workspace discovery', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/en/live', {
        headers: {
          cookie: 'vv_tenant=veyviz-prod-b',
        },
      }),
    );

    const redirect = new URL(response.headers.get('location') ?? '');
    expect(redirect.pathname).toBe('/en/login');
    expect(redirect.searchParams.get('tenant')).toBeNull();
    expect(response.cookies.get('vv_tenant')?.value).toBe('');
  });

  it('carries the edge tenant header into the first login redirect', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/en/live', {
        headers: {
          'x-veyviz-tenant': 'veyviz-prod',
        },
      }),
    );

    const redirect = new URL(response.headers.get('location') ?? '');
    expect(redirect.pathname).toBe('/en/login');
    expect(redirect.searchParams.get('tenant')).toBe('veyviz-prod');
  });

  it('keeps English as the default route locale without an explicit user choice', async () => {
    process.env.TENANT_DEFAULT_LOCALE = 'ar';
    process.env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALE = 'ar';
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const response = await middleware(
      new NextRequest('https://app.example.test/alerts', {
        headers: {
          'accept-language': 'ar-SA,ar;q=0.9,en;q=0.8',
        },
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://app.example.test/en/alerts');
  });

  it('publishes public legal document pages but keeps legal acceptance authenticated', async () => {
    (readNextAuthToken as jest.Mock).mockResolvedValue(null);

    const localeRedirect = await middleware(
      new NextRequest('https://app.example.test/legal/docs?document=terms_and_conditions'),
    );

    expect(localeRedirect.status).toBe(307);
    expect(localeRedirect.headers.get('location')).toBe(
      'https://app.example.test/en/legal/docs?document=terms_and_conditions',
    );

    const publicDocs = await middleware(
      new NextRequest('https://app.example.test/en/legal/docs?document=terms_and_conditions'),
    );

    expect(publicDocs.headers.get('x-middleware-next')).toBe('1');

    const publicDocsApi = await middleware(
      new NextRequest('https://app.example.test/api/legal/public/current?locale=en'),
    );

    expect(publicDocsApi.headers.get('x-middleware-next')).toBe('1');

    const acceptance = await middleware(
      new NextRequest('https://app.example.test/en/legal/accept'),
    );

    expect(acceptance.status).toBe(307);
    expect(acceptance.headers.get('location')).toContain(
      '/en/login?callbackUrl=%2Fen%2Flegal%2Faccept',
    );
  });
});
