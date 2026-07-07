import {
  assertAllowedForensicsSourceUrl,
  assertAllowedOutboundUrl,
  resolveAllowlistedBaseUrl,
} from './outbound-target-policy';

describe('outbound-target-policy', () => {
  it('resolves an allowlisted base url', () => {
    expect(
      resolveAllowlistedBaseUrl(
        'bridge',
        [],
        'https://mqtt-bridge:4443',
        ['https://mqtt-bridge:4443'],
      ),
    ).toBe('https://mqtt-bridge:4443');
  });

  it('rejects base urls that are outside the allowlist', () => {
    expect(() =>
      resolveAllowlistedBaseUrl(
        'bridge',
        ['https://evil.example:4443'],
        'https://mqtt-bridge:4443',
        ['https://mqtt-bridge:4443'],
      ),
    ).toThrow(/allowlist/i);
  });

  it('rejects target urls that drift outside the allowlisted base', () => {
    expect(() =>
      assertAllowedOutboundUrl('https://evil.example:4443/api/ws/ticket', {
        label: 'bridge',
        allowedBaseUrls: ['https://mqtt-bridge:4443'],
      }),
    ).toThrow(/allowlist/i);
  });

  it('allows approved forensics urls on allowlisted hosts', () => {
    expect(() =>
      assertAllowedForensicsSourceUrl(
        'https://media.example.com/recordings/clip.mp4',
        {
          label: 'forensics source',
          allowedHosts: ['media.example.com'],
        },
      ),
    ).not.toThrow();
  });

  it('rejects non-https forensics sources and private hosts', () => {
    expect(() =>
      assertAllowedForensicsSourceUrl('http://127.0.0.1/media', {
        label: 'forensics source',
        allowedHosts: ['media.example.com'],
      }),
    ).toThrow(/HTTPS/i);
    expect(() =>
      assertAllowedForensicsSourceUrl('https://127.0.0.1/media', {
        label: 'forensics source',
        allowedHosts: ['media.example.com'],
      }),
    ).toThrow(/private or loopback/i);
  });

  it('rejects tokenized forensics source urls', () => {
    expect(() =>
      assertAllowedForensicsSourceUrl(
        'https://media.example.com/recordings/clip.mp4?token=abc',
        {
          label: 'forensics source',
          allowedHosts: ['media.example.com'],
        },
      ),
    ).toThrow(/tokenized/i);
  });
});
