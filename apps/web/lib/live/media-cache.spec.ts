/** @jest-environment jsdom */
import {
  LIVE_MEDIA_RESET_EVENT,
  STREAM_POSTER_CACHE_PREFIX,
  WHEP_LOOKUP_CACHE,
  mediaCacheKey,
  resetLiveMedia,
  setLiveMediaScope,
} from './media-cache';

afterEach(() => {
  sessionStorage.clear();
  resetLiveMedia();
});

it('partitions colliding cameras by tenant, actor and session, without delimiter collisions', () => {
  const key = (scope: string) => mediaCacheKey(scope, 'agent', 'camera', 'sd');
  expect(new Set(['tenant-a:user-a:session-a', 'tenant-b:user-a:session-a',
    'tenant-a:user-b:session-a', 'tenant-a:user-a:session-b'].map(key)).size).toBe(4);
  expect(mediaCacheKey('a:b', 'c', 'camera', 'sd'))
    .not.toBe(mediaCacheKey('a', 'b:c', 'camera', 'sd'));
});

it('clears legacy and scoped posters and playback lookups on authority changes', () => {
  setLiveMediaScope('tenant:user:session-a');
  sessionStorage.setItem(`${STREAM_POSTER_CACHE_PREFIX}agent:camera:sd`, 'legacy');
  sessionStorage.setItem(`${STREAM_POSTER_CACHE_PREFIX}${mediaCacheKey('tenant:user:session-a', 'agent', 'camera', 'sd')}`, 'current');
  sessionStorage.setItem('unrelated', 'keep');
  WHEP_LOOKUP_CACHE.set('old-scope', { value: '/old', expiresAt: Date.now() + 2000 });
  setLiveMediaScope('tenant:user:session-b');
  expect(sessionStorage.length).toBe(1);
  expect(sessionStorage.getItem('unrelated')).toBe('keep');
  expect(WHEP_LOOKUP_CACHE.size).toBe(0);
});

it('invalidates media synchronously at logout even before auth status updates', () => {
  sessionStorage.setItem(`${STREAM_POSTER_CACHE_PREFIX}legacy`, 'old');
  const listener = jest.fn(() => expect(sessionStorage.getItem(`${STREAM_POSTER_CACHE_PREFIX}legacy`)).toBeNull());
  window.addEventListener(LIVE_MEDIA_RESET_EVENT, listener);
  resetLiveMedia();
  expect(listener).toHaveBeenCalledTimes(1);
  window.removeEventListener(LIVE_MEDIA_RESET_EVENT, listener);
});
