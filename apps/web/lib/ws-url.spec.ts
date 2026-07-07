import { resolveWebSocketUrl } from './ws-url';

describe('resolveWebSocketUrl', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  afterEach(() => {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('resolves a relative websocket path against the current HTTPS origin', () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          protocol: 'https:',
          host: 'hub.veyviz.com',
        },
      },
    });

    expect(resolveWebSocketUrl('/ws/alerts', '/ws/alerts')).toBe(
      'wss://hub.veyviz.com/ws/alerts',
    );
  });

  it('resolves a relative websocket base to the current HTTPS origin', () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          protocol: 'https:',
          host: 'hub.veyviz.com',
        },
      },
    });

    expect(resolveWebSocketUrl(undefined, '/')).toBe('wss://hub.veyviz.com');
  });
});
