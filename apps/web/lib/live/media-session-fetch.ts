import { authenticatedFetch } from '@/lib/authenticated-fetch';

export function fetchMediaSession(scope: string, url: string, init: RequestInit) {
  const target = new URL(url, window.location.origin);
  if (target.origin === window.location.origin && /^\/(?:api|web-api)\//u.test(target.pathname)) {
    return authenticatedFetch(scope, url, init);
  }
  return fetch(url, init);
}
