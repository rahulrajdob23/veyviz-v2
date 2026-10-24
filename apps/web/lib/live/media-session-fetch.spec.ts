/** @jest-environment jsdom */
import { fetchMediaSession } from './media-session-fetch';

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

it.each(['/web-api/live/whep/camera/session', '/api/media/session'])(
  'binds same-origin Hub media requests to the captured scope: %s', async (path) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    await fetchMediaSession('tenant:viewer:session-a', path, { method: 'DELETE' });
    expect(global.fetch).toHaveBeenCalledWith(path, expect.objectContaining({
      headers: expect.objectContaining({ 'x-veyviz-auth-scope': 'tenant:viewer:session-a' }),
    }));
  },
);

it.each(['https://media.example.invalid/web-api/live/whep/session', '/direct-media/session'])(
  'keeps the scope header out of remote and non-Hub media requests: %s', async (path) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    const init = { method: 'DELETE' };
    await fetchMediaSession('tenant:viewer:session-a', path, init);
    expect(global.fetch).toHaveBeenCalledWith(path, init);
  },
);
