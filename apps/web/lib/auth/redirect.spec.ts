import {
  normalizeInternalRedirectPath,
  normalizeRedirectForBaseUrl,
} from './redirect';

describe('redirect normalization', () => {
  it('allows only same-origin relative redirect paths', () => {
    expect(normalizeInternalRedirectPath('/alerts?severity=high', '/')).toBe(
      '/alerts?severity=high',
    );
    expect(normalizeInternalRedirectPath('https://evil.example/steal', '/')).toBe('/');
    expect(normalizeInternalRedirectPath('//evil.example/steal', '/')).toBe('/');
    expect(normalizeInternalRedirectPath('', '/login')).toBe('/login');
  });

  it('collapses absolute URLs to safe same-origin paths only', () => {
    expect(
      normalizeRedirectForBaseUrl(
        'https://hub.localtest.me/settings?tab=profile',
        'https://hub.localtest.me',
        '/',
      ),
    ).toBe('/settings?tab=profile');
    expect(
      normalizeRedirectForBaseUrl(
        'https://evil.example/phish',
        'https://hub.localtest.me',
        '/',
      ),
    ).toBe('/');
  });
});
