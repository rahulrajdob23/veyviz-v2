/** One playback attempt owns its WHEP handles, including responses arriving after cancellation. */
export function createWhepSessionCleanup(fetcher: typeof fetch = fetch) {
  const sessions = new Map<string, string>();
  let closed = false;
  const release = (url: string) => {
    const token = sessions.get(url);
    if (!token) return;
    sessions.delete(url);
    void fetcher(url, {
      method: 'DELETE', credentials: 'same-origin', keepalive: true,
      headers: { 'x-veyviz-stream-token': token }, signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  };
  return {
    capture(response: Response, requestUrl: string, token: string, origin: string) {
      if (response.status !== 201) return () => undefined;
      const location = response.headers.get('location');
      if (!location) throw new Error('WHEP session location unavailable');
      const base = new URL(requestUrl, origin);
      const url = new URL(location, base);
      if (url.origin !== origin || !url.pathname.startsWith('/web-api/live/whep/'))
        throw new Error('Invalid WHEP session location');
      sessions.set(url.toString(), token);
      if (closed) release(url.toString());
      return () => release(url.toString());
    },
    close() {
      closed = true;
      for (const url of sessions.keys()) release(url);
    },
  };
}
