import { sessionRecoveryLogin } from './session-recovery';

describe('settled session recovery', () => {
  const origin = 'https://staging.veyviz.com';
  const destination = `${origin}/ar/admin/tools/drawing?siteId=site-a&cameraId=camera-2#shape`;
  it('waits for loading and keeps a valid authenticated session on its route', () => {
    expect(sessionRecoveryLogin('loading', 'expired', destination, origin, 'ar')).toBeNull();
    expect(sessionRecoveryLogin('authenticated', undefined, destination, origin, 'ar')).toBeNull();
  });
  it.each(['unauthenticated', 'authenticated'] as const)('recovers %s to the exact localized route, query and hash', status => {
    const target = sessionRecoveryLogin(status, 'expired', destination, origin, 'ar');
    expect(target).toBe(`/login?callbackUrl=${encodeURIComponent('/ar/admin/tools/drawing?siteId=site-a&cameraId=camera-2#shape')}`);
  });
  it.each(['/en/login', '/ar/%6cogin?callbackUrl=%2F', '/api/auth/signin/keycloak'])(
    'does not return to an authentication route %s',
    candidate => {
      expect(sessionRecoveryLogin('unauthenticated', undefined, candidate, origin, 'ar'))
        .toBe('/login?callbackUrl=%2Far');
    },
  );
  it.each(['https://foreign.example/drawing', '//foreign.example/drawing', '/\\foreign.example/drawing', 'javascript:alert(1)', 'https://user:password@staging.veyviz.com/drawing', 'https://[invalid', 'not-a-path'])('rejects an unsafe destination %s', candidate => {
    expect(sessionRecoveryLogin('unauthenticated', undefined, candidate, origin, 'ar')).toBe('/login?callbackUrl=%2Far');
  });
});
