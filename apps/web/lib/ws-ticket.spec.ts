describe('fetchWsTicket', () => {
  const realFetch = global.fetch;
  const realDateNow = Date.now;

  function mockResponse(status: number, body?: unknown, headers?: Record<string, string>) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get(name: string) {
          return headers?.[name] ?? headers?.[name.toLowerCase()] ?? null;
        },
      },
      async json() {
        return body ?? {};
      },
    };
  }

  beforeEach(() => {
    jest.resetModules();
    Date.now = jest.fn(() => 1_000);
  });

  afterEach(() => {
    global.fetch = realFetch;
    Date.now = realDateNow;
    jest.resetModules();
    jest.restoreAllMocks();
  });

  it('backs off locally after a ticket rate-limit response', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResponse(429, {}, { 'retry-after': '2' }))
      .mockResolvedValueOnce(mockResponse(200, { ticket: 'ticket-after-cooldown' }));
    global.fetch = fetchMock as never;
    const { fetchWsTicket } = await import('./ws-ticket');

    await expect(fetchWsTicket('sd')).resolves.toBeUndefined();
    await expect(fetchWsTicket('sd')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    (Date.now as jest.Mock).mockReturnValue(3_001);
    await expect(fetchWsTicket('sd')).resolves.toBe('ticket-after-cooldown');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache successful tickets because websocket tickets are single-use', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockResponse(200, { ticket: 'ticket-a' }))
      .mockResolvedValueOnce(mockResponse(200, { ticket: 'ticket-b' }));
    global.fetch = fetchMock as never;
    const { fetchWsTicket } = await import('./ws-ticket');

    await expect(fetchWsTicket('sd')).resolves.toBe('ticket-a');
    await expect(fetchWsTicket('sd')).resolves.toBe('ticket-b');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('passes camera scope when requesting an SD fallback ticket', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(mockResponse(200, { ticket: 'camera-ticket' }));
    global.fetch = fetchMock as never;
    const { fetchWsTicket } = await import('./ws-ticket');

    await expect(
      fetchWsTicket('sd', { agentId: 'agent-1', cameraId: 'camera-1' }),
    ).resolves.toBe('camera-ticket');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      scope: 'sd',
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });
  });
});
