from difflib import unified_diff
from pathlib import Path
import hashlib
import json

root = Path(__file__).resolve().parents[4]
service_path = 'services/api-gateway/src/api/mobile/mobile-auth.service.ts'
spec_path = 'services/api-gateway/src/api/mobile/mobile-auth.service.spec.ts'
old = """    if (!response.ok) {
      throw new UnauthorizedException('mobile authentication failed');
    }
    const token = (await response.json()) as KeycloakTokenResponse;
    if (!token.access_token || !token.refresh_token) {
"""
new = """    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        throw new ServiceUnavailableException(
          'mobile identity service unavailable',
        );
      }
      let error: unknown;
      try {
        error = (await response.json())?.error;
      } catch {
        // A malformed error body must not replace the HTTP failure or expose it.
      }
      if (error === 'invalid_client' || error === 'unauthorized_client') {
        throw new ServiceUnavailableException(
          'mobile identity service unavailable',
        );
      }
      throw new UnauthorizedException('mobile authentication failed');
    }
    let token: KeycloakTokenResponse;
    try {
      token = (await response.json()) as KeycloakTokenResponse;
    } catch {
      throw new ServiceUnavailableException('mobile identity response invalid');
    }
    if (!token?.access_token || !token.refresh_token) {
"""
tests = """  describe('token endpoint failure classification', () => {
    const device = {
      deviceId: 'device-identifier-1234',
      platform: 'android' as const,
      appVersion: '1.0.0',
    };
    const requests = {
      code: (service: MobileAuthService) =>
        service.exchangeCode({
          tenantId: 'kgf',
          code: 'authorization-code',
          codeVerifier: 'a'.repeat(43),
          nonce: 'n'.repeat(32),
          redirectUri: 'veyviz://auth/callback',
          device,
        }),
      credentials: (service: MobileAuthService) =>
        service.login({
          tenantId: 'kgf',
          email: 'sensitive@example.com',
          password: 'never-log-this-password',
          device,
        }),
      refresh: (service: MobileAuthService) =>
        service.refresh({
          tenantId: 'kgf',
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: device.deviceId,
          authMode: 'native-credential',
        }),
    };

    beforeEach(() => {
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
      jest.spyOn(tenantState, 'verdictFor').mockResolvedValue({
        decision: 'serve',
        lifecycleState: 'ACTIVE',
        reason: 'ACTIVE',
      });
    });

    describe.each(Object.entries(requests))('%s', (_mode, request) => {
      it.each([
        [401, '{"error":"invalid_client","error_description":"broker-secret"}', 503],
        [400, '{"error":"unauthorized_client","error_description":"sensitive@example.com"}', 503],
        [400, '{"error":"invalid_grant","error_description":"never-log-this-password"}', 401],
        [401, '{"error":"invalid_grant"}', 401],
        [400, '{"error":"invalid_request"}', 401],
        [400, '{"error_description":"invalid_client"}', 401],
        [400, '{"error":{"invalid_client":true}}', 401],
        [400, 'not-json', 401],
        [400, 'null', 401],
        [429, '{"error":"invalid_grant"}', 503],
        [429, 'not-json', 503],
        [500, '{"error":"invalid_grant"}', 503],
        [503, 'not-json', 503],
        [200, 'not-json', 503],
        [200, 'null', 503],
      ])('maps HTTP %s body %s to %s safely', async (status, body, expectedStatus) => {
        global.fetch = jest.fn().mockResolvedValue(
          new Response(body as string, { status: status as number }),
        ) as typeof fetch;
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const logger = { log: jest.fn(), warn: jest.fn() };
        Object.defineProperty(service, 'logger', { value: logger });

        await expect(request(service)).rejects.toMatchObject({
          status: expectedStatus,
          message:
            status === 200
              ? body === 'null'
                ? 'mobile identity response incomplete'
                : 'mobile identity response invalid'
              : expectedStatus === 503
                ? 'mobile identity service unavailable'
                : 'mobile authentication failed',
        });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(jwtVerifier.verifyAssertion).not.toHaveBeenCalled();
        expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(
          /sensitive@example\\.com|never-log-this-password|broker-secret|refresh-token-value/,
        );
      });
    });
  });

"""
anchor = "  afterAll(() => {\n"
changes = []
patch = []
for file, before, after in [(service_path, old, new), (spec_path, anchor, tests + anchor)]:
    original = (root / file).read_text(encoding='utf-8')
    assert original.count(before) == 1, file
    changed = original.replace(before, after)
    patch.extend(unified_diff(original.splitlines(True), changed.splitlines(True),
                              fromfile='a/' + file, tofile='b/' + file))
    changes.append({'path': file, 'beforeSha256': hashlib.sha256(original.encode()).hexdigest(),
                    'afterSha256': hashlib.sha256(changed.encode()).hexdigest()})
output = Path(__file__).with_name('native-auth-error-fix-20261005.patch')
output.write_text(''.join(patch), encoding='utf-8')
Path(__file__).with_name('native-auth-error-readiness-20261005.json').write_text(json.dumps({
    'status': 'prepared-only', 'productFilesEdited': False, 'testsExecuted': False,
    'buildExecuted': False, 'changes': changes,
    'testCommand': 'rtk proxy pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-auth.service.spec.ts --runInBand',
    'awaiting': 'Root R08 source/heavy lease release; no deployment or extra human sign-in.'
}, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'preparedPatch': str(output), 'regressionCases': 45, 'productFilesEdited': False}))
