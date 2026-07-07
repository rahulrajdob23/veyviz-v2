import {
  isRecentReauthentication,
  resolveSessionSecurityContext,
} from './session-security';

function buildJwt(payload: Record<string, unknown>): string {
  return [
    'header',
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'signature',
  ].join('.');
}

describe('session security helpers', () => {
  it('prefers auth_time from the id token and session id from access token', () => {
    const context = resolveSessionSecurityContext({
      accessToken: buildJwt({
        sub: 'user-1',
        sid: 'sid-123',
        auth_time: 100,
      }),
      idToken: buildJwt({
        sub: 'user-1',
        auth_time: 200,
      }),
    });

    expect(context).toEqual({
      subject: 'user-1',
      sessionId: 'sid-123',
      authTime: 200,
    });
  });

  it('treats missing or stale auth_time as not recently reauthenticated', () => {
    expect(isRecentReauthentication(undefined, 300)).toBe(false);
    expect(
      isRecentReauthentication(Math.floor(Date.now() / 1000) - 301, 300),
    ).toBe(false);
  });

  it('accepts auth_time values within the allowed max age', () => {
    expect(
      isRecentReauthentication(Math.floor(Date.now() / 1000) - 120, 300),
    ).toBe(true);
  });
});
