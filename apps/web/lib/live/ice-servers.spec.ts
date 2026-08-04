import { buildIceServers } from './ice-servers';

describe('buildIceServers', () => {
  const input = { turnExternalIp: '34.14.194.77', username: 'u', credential: 'c' };

  it('offers our own STUN, never a third party', () => {
    const servers = buildIceServers(input);
    const urls = servers.flatMap((server) => server.urls as string[]);

    // Google's public STUN has no SLA and sees the IP address of every viewer.
    expect(urls.some((url) => url.includes('google'))).toBe(false);
    expect(urls).toContain('stun:34.14.194.77:3478');
  });

  it('offers TURN over both UDP and TCP', () => {
    const urls = buildIceServers(input).flatMap((server) => server.urls as string[]);

    expect(urls).toContain('turn:34.14.194.77:3478?transport=udp');
    expect(urls).toContain('turn:34.14.194.77:3478?transport=tcp');
  });

  it('refuses to emit a TURN entry with no credential', () => {
    // A TURN URL with an empty credential fails at connection time with a
    // generic ICE failure, which reads to an operator as "the network is bad".
    expect(() => buildIceServers({ ...input, credential: '' })).toThrow(/credential/i);
  });
});
