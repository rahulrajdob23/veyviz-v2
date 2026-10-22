jest.mock('@/lib/auth/request-auth', () => ({ requireRequestAuth: jest.fn() }));
jest.mock('@/lib/stream-token', () => ({
  ...jest.requireActual('@/lib/stream-token'), verifyStreamToken: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { DELETE, POST } from './route';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { verifyStreamToken } from '@/lib/stream-token';

const SECRET = '11111111-2222-4333-8444-555555555555';
const STREAM = 'tenants/tenant-a/agents/agent-1/camera-1/sd/whep';
const SESSION = `${STREAM}/${SECRET}`;
const BASE = 'https://hub.localtest.me/web-api/live/whep/';
const context = (path: string) => ({ params: Promise.resolve({ path: path.split('/') }) });

describe('browser WHEP admission and session-bound cleanup', () => {
  const originalFetch = global.fetch;
  const originalSecret = process.env.LIVE_STREAM_TOKEN_SECRET;
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const auth = { subject: 'user-1', tenant: 'tenant-a', accessToken: 'access-token', roles: [], token: {} };
  const claims = { sub: 'user-1', tenant: 'tenant-a', agentId: 'agent-1', cameraId: 'camera-1' };
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.LIVE_STREAM_TOKEN_SECRET = 'stream-secret';
    delete process.env.INTERNAL_SERVICE_TOKEN;
    jest.mocked(requireRequestAuth).mockResolvedValue(auth);
    jest.mocked(verifyStreamToken).mockReturnValue(claims as never);
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (originalSecret === undefined) delete process.env.LIVE_STREAM_TOKEN_SECRET;
    else process.env.LIVE_STREAM_TOKEN_SECRET = originalSecret;
    if (originalInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    jest.restoreAllMocks();
    jest.resetAllMocks();
  });

  async function start(location = `/${SESSION}?jwt=leaked-token&foo=bar`) {
    fetchMock.mockResolvedValueOnce(Response.json({ data: {
      password: 'read-jwt', path: STREAM.slice(0, -5),
    } }));
    const answer = new Response('v=0', { status: 201, headers: { location } });
    answer.headers.delete('content-type');
    fetchMock.mockResolvedValueOnce(answer);
    return POST(new NextRequest(`${BASE}${STREAM}?foo=bar`, {
      method: 'POST', body: 'offer', headers: {
        'content-type': 'application/sdp', 'x-veyviz-stream-token': 'signed-token',
      },
    }), context(STREAM));
  }
  function close(cookie = '', path = SESSION, extraHeaders: Record<string, string> = {}) {
    return DELETE(new NextRequest(`${BASE}${path}?foo=bar`, {
      method: 'DELETE', headers: { cookie, host: 'hub.localtest.me', 'x-veyviz-stream-token': 'signed-token', ...extraHeaders },
    }), context(path));
  }
  function cookie(response: Response) { return response.headers.get('set-cookie')?.split(';')[0] ?? ''; }

  it('requires cloud admission and binds a secure cleanup cookie to the exact returned Location secret', async () => {
    const response = await start();
    expect(response.status).toBe(201);
    const readUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(readUrl.pathname).toBe('/api/live/rtsp-access');
    expect(readUrl.searchParams.get('protocol')).toBe('webrtc');
    expect(readUrl.searchParams.get('variant')).toBe('sd');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('?foo=bar&jwt=read-jwt');
    expect(response.headers.get('location')).toBe(`${BASE}${SESSION}?foo=bar`);
    expect(response.headers.get('content-type')).toBe('application/sdp; charset=utf-8');
    const header = response.headers.get('set-cookie') ?? '';
    expect(header).toContain(`Path=/web-api/live/whep/${SESSION}`);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=strict');
    expect(header).toContain('Max-Age=86400');
    expect(header).not.toContain('read-jwt');
  });

  it('closes after cloud admission is removed without minting any read ticket', async () => {
    const issued = await start();
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (_url, init) => init?.method === 'DELETE'
      ? new Response(null, { status: 200 }) : Response.json({ error: 'viewer_route_not_allowed' }, { status: 403 }));
    const response = await close(cookie(issued));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/${SECRET}$`)), expect.objectContaining({
      method: 'DELETE', redirect: 'error', signal: expect.any(AbortSignal),
    }));
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('jwt=');
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(verifyStreamToken).toHaveBeenLastCalledWith('signed-token', 'stream-secret', { expirationLeewaySec: 86400 });
  });

  it('does not let the cleanup cookie authorize a new cloud connection', async () => {
    const issued = await start();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'viewer_route_not_allowed' }, { status: 403 }));
    const response = await POST(new NextRequest(`${BASE}${STREAM}`, {
      method: 'POST', body: 'offer', headers: { cookie: cookie(issued), 'x-veyviz-stream-token': 'signed-token' },
    }), context(STREAM));
    expect(response.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('rejects missing, tampered, expired and different-session capabilities without forwarding', async () => {
    const issued = await start();
    const saved = cookie(issued);
    fetchMock.mockClear();
    expect((await close()).status).toBe(403);
    expect((await close(`${saved}x`)).status).toBe(403);
    expect((await close(saved, `${STREAM}/99999999-2222-4333-8444-555555555555`)).status).toBe(403);
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 86401 * 1000);
    expect((await close(saved)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects another authenticated subject or camera and preserves mutation-origin protection', async () => {
    const issued = await start();
    fetchMock.mockClear();
    jest.mocked(requireRequestAuth).mockResolvedValue({ ...auth, subject: 'other-user' });
    jest.mocked(verifyStreamToken).mockReturnValue({ ...claims, sub: 'other-user' } as never);
    expect((await close(cookie(issued))).status).toBe(403);
    jest.mocked(requireRequestAuth).mockResolvedValue(auth);
    jest.mocked(verifyStreamToken).mockReturnValue(claims as never);
    expect((await close(cookie(issued), SESSION.replace('camera-1', 'camera-2'))).status).toBe(403);
    expect((await close(cookie(issued), SESSION, { origin: 'https://attacker.example' })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 503, 404])('confirms absence but does not hide upstream authorization/control failure (%s)', async (status) => {
    const issued = await start();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    const response = await close(cookie(issued));
    expect(response.status).toBe(status === 404 ? 204 : 502);
    expect(Boolean(response.headers.get('set-cookie'))).toBe(status === 404);
  });

  it.each([
    `https://attacker.example/${SESSION}`, `/${SESSION.replace('camera-1', 'camera-2')}`, `/${STREAM}/not-a-secret`,
  ])('does not mint cleanup capabilities for unbound upstream Locations (%s)', async (location) => {
    const response = await start(location);
    expect(response.status).toBe(502);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('rejects machine AI variants before either ticket issuance or cleanup', async () => {
    const path = STREAM.replace('/sd/', '/hd_ai/');
    const response = await POST(new NextRequest(`${BASE}${path}`, {
      method: 'POST', body: 'offer', headers: { 'x-veyviz-stream-token': 'signed-token' },
    }), context(path));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
