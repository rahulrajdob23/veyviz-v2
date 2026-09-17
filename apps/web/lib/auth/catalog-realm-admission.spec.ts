const mockReadInternalServiceToken = jest.fn();

jest.mock('@/lib/auth/secret-env', () => ({
  readInternalServiceToken: () => mockReadInternalServiceToken(),
}));

jest.mock('@/lib/server/upstream-policy', () => ({
  resolveCoreApiBase: () => 'http://api-gateway-core:3001',
}));

import { admitRealmFromCatalog } from './catalog-realm-admission';

function gatewayAnswers(body: unknown, ok = true) {
  global.fetch = jest.fn().mockResolvedValue({
    ok,
    json: async () => body,
  }) as unknown as typeof fetch;
}

describe('catalog realm admission', () => {
  beforeEach(() => {
    mockReadInternalServiceToken.mockReset();
    mockReadInternalServiceToken.mockReturnValue('internal-token');
  });

  it('asks the gateway about one realm and sends nothing else', async () => {
    gatewayAnswers({ admitted: true });

    await expect(admitRealmFromCatalog('test')).resolves.toBe('admitted');

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('http://api-gateway-core:3001/api/internal/iam/tenant-realm-admission');
    // The gateway registers this as `@Post`. Any other verb 404s, the 404 arrives here as
    // `unavailable`, and every catalog-realm sign-in is then refused with a 503 that names an
    // outage we do not have.
    expect(init.method).toBe('POST');
    expect(init.headers['x-internal-token']).toBe('internal-token');
    expect(JSON.parse(init.body)).toEqual({ realm: 'test' });
    // No address, no session, no roster request. This asks whether one named realm signs in.
    expect(init.body).not.toMatch(/@/);
  });

  it('reports a realm the catalog does not carry as absent', async () => {
    gatewayAnswers({ admitted: false });
    await expect(admitRealmFromCatalog('nobody')).resolves.toBe('absent');
  });

  /**
   * EVERY FAILURE IS "COULD NOT CHECK", NEVER "NO".
   *
   * `absent` makes the sign-in door answer 404 "that workspace is not available"; `unavailable`
   * makes it answer 503. Collapsing the second into the first tells a paying customer their
   * workspace does not exist because our control plane was unreadable — and it is the exact shape
   * the round-1 defect took one layer up.
   */
  it.each([
    ['a non-2xx from the gateway', () => gatewayAnswers({ admitted: true }, false)],
    [
      'a transport failure',
      () => {
        global.fetch = jest
          .fn()
          .mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
      },
    ],
    [
      'a body that is not JSON',
      () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: async () => {
            throw new Error('unexpected token');
          },
        }) as unknown as typeof fetch;
      },
    ],
    [
      'the gateway saying it could not read the roster',
      () => gatewayAnswers({ admitted: false, catalogUnavailable: true }),
    ],
    ['a body with no verdict at all', () => gatewayAnswers({})],
    ['a verdict that is not a boolean', () => gatewayAnswers({ admitted: 'yes' })],
    ['a null body', () => gatewayAnswers(null)],
  ])('reports %s as unavailable', async (_name, arrange) => {
    arrange();
    await expect(admitRealmFromCatalog('test')).resolves.toBe('unavailable');
  });

  it('reports unavailable rather than admitting when this pod holds no internal token', async () => {
    mockReadInternalServiceToken.mockReturnValue(undefined);
    global.fetch = jest.fn() as unknown as typeof fetch;

    await expect(admitRealmFromCatalog('test')).resolves.toBe('unavailable');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuses an unsafe realm without asking anyone', async () => {
    global.fetch = jest.fn() as unknown as typeof fetch;

    for (const unsafe of ['bad realm', 'evil/../master', 'a?b', 'a#b', '']) {
      // `absent`, not `unavailable`: a name the roster cannot hold is a fact about the name, and
      // routing it through the gateway would turn its 400 into an apparent outage of ours.
      await expect(admitRealmFromCatalog(unsafe)).resolves.toBe('absent');
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
