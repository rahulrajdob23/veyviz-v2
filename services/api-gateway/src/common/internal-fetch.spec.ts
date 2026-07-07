import { fetchWithTimeoutAndRetry } from './internal-fetch';

describe('internal-fetch', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('fails closed on redirects by default', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 200,
      }),
    );
    global.fetch = fetchMock as typeof fetch;

    await fetchWithTimeoutAndRetry('http://internal.service.local/health', {
      policy: {
        label: 'test',
        allowedBaseUrls: ['http://internal.service.local'],
      },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://internal.service.local/health',
      expect.objectContaining({
        redirect: 'error',
      }),
    );
  });

  it('preserves an explicit redirect policy when a caller sets one', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 200,
      }),
    );
    global.fetch = fetchMock as typeof fetch;

    await fetchWithTimeoutAndRetry('http://internal.service.local/health', {
      redirect: 'manual',
      policy: {
        label: 'test',
        allowedBaseUrls: ['http://internal.service.local'],
      },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://internal.service.local/health',
      expect.objectContaining({
        redirect: 'manual',
      }),
    );
  });

  it('rejects outbound targets outside the allowlist', async () => {
    await expect(
      fetchWithTimeoutAndRetry('http://evil.example/health', {
        policy: {
          label: 'test',
          allowedBaseUrls: ['http://internal.service.local'],
        },
      }),
    ).rejects.toThrow(/allowlist/i);
  });
});
