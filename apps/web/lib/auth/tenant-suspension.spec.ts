import { isTenantSuspended } from './tenant-suspension';

/**
 * The browser sign-in and `/api/live/credentials` are the two web surfaces the api-gateway is not
 * downstream of, so they ask it directly. These cases pin WHAT COUNTS AS AN ANSWER — and in
 * particular that everything except a definite `tenant_suspended` serves, because a control-plane
 * outage must not lock a paying customer out of their own product.
 */
describe('isTenantSuspended', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as never;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  function respond(status: number, body: unknown) {
    fetchMock.mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }

  it('is true only for the stable code the gateway emits', async () => {
    respond(403, {
      type: 'https://httpstatuses.com/403',
      status: 403,
      detail: 'This workspace is suspended. Contact your Veyviz operator.',
      code: 'tenant_suspended',
    });
    await expect(isTenantSuspended('access-token')).resolves.toBe(true);
  });

  it('sends the caller own bearer and nothing else', async () => {
    respond(200, { permissions: [] });
    await isTenantSuspended('access-token');

    const [, init] = fetchMock.mock.calls[0];
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/iam\/me$/);
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer access-token');
  });

  it('is false for an ordinary 403, which is a permission answer and not a lifecycle one', async () => {
    respond(403, { code: 'FORBIDDEN' });
    await expect(isTenantSuspended('access-token')).resolves.toBe(false);
  });

  it('is false when the sentence says suspended but the code does not', async () => {
    respond(403, { detail: 'This workspace is suspended.', code: 'SOMETHING_ELSE' });
    await expect(isTenantSuspended('access-token')).resolves.toBe(false);
  });

  it('says so when it served without an answer, and stays silent when it had one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      respond(200, { permissions: [] });
      await isTenantSuspended('access-token');
      // A definite "not suspended" is not an incident.
      expect(warn).not.toHaveBeenCalled();

      fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
      await isTenantSuspended('access-token');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('tenant_suspension_check_indeterminate');
    } finally {
      warn.mockRestore();
    }
  });

  it.each([500, 502, 503, 401])(
    'says so when the gateway answered %i, which is not an answer about suspension',
    async (status) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        respond(status, { error: 'upstream' });
        await expect(isTenantSuspended('access-token')).resolves.toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain('not_answered');
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('is false for a 403 whose body cannot be read', async () => {
    respond(403, '<html>gateway</html>');
    await expect(isTenantSuspended('access-token')).resolves.toBe(false);
  });

  it('is false when the gateway is unreachable, so an outage serves rather than locks out', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(isTenantSuspended('access-token')).resolves.toBe(false);
  });

  it('does not call the gateway at all without a token', async () => {
    await expect(isTenantSuspended(undefined)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
