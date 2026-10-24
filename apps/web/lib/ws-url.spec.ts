import { resolveWebSocketUrl } from './ws-url';

describe('resolveWebSocketUrl', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const setLocation = (protocol = 'https:') => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { protocol, host: 'staging.veyviz.com' } },
    });
  };

  beforeEach(() => setLocation());

  afterEach(() => {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it.each([undefined, '', '   ', '/'])('resolves SD base %p to the current HTTPS origin', raw => {
    expect(resolveWebSocketUrl(raw, '/')).toBe('wss://staging.veyviz.com');
  });

  it.each([undefined, '', '   ', '/ws/alerts'])('preserves the shared alerts fallback for %p', raw => {
    expect(resolveWebSocketUrl(raw, '/ws/alerts')).toBe('wss://staging.veyviz.com/ws/alerts');
  });

  it('normalizes a trimmed root-relative base and its trailing slash', () => {
    expect(resolveWebSocketUrl(' /preview/ ', '/')).toBe('wss://staging.veyviz.com/preview');
  });

  it.each(['http', 'https', 'ws', 'wss'])('normalizes an absolute %s base on an HTTPS page', protocol => {
    expect(resolveWebSocketUrl(`${protocol}://preview.veyviz.com/base/`, '/')).toBe(
      'wss://preview.veyviz.com/base',
    );
  });

  it.each([
    ['http', 'ws'], ['https', 'wss'], ['ws', 'ws'], ['wss', 'wss'],
  ])('resolves %s to %s on an HTTP page', (input, expected) => {
    setLocation('http:');
    expect(resolveWebSocketUrl(`${input}://preview.veyviz.com/`, '/')).toBe(
      `${expected}://preview.veyviz.com`,
    );
  });

  it('resolves an empty SD base on an HTTP page', () => {
    setLocation('http:');
    expect(resolveWebSocketUrl('', '/')).toBe('ws://staging.veyviz.com');
  });

  it.each<[string | undefined, string, string]>([
    [undefined, '/', '/'], ['', '/', '/'], ['   ', '/', '/'], ['/', '/', '/'],
    [undefined, '/ws/alerts', '/ws/alerts'], ['', '/ws/alerts', '/ws/alerts'],
    [' /preview/ ', '/', '/preview/'],
    [' ws://preview.veyviz.com/ ', '/', 'ws://preview.veyviz.com/'],
  ])('preserves SSR selection for raw %p with fallback %p', (raw, fallback, expected) => {
    Reflect.deleteProperty(globalThis, 'window');
    expect(resolveWebSocketUrl(raw, fallback)).toBe(expected);
  });
});
