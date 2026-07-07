import {
  alertLogHash,
  sanitizeLogError,
  summarizeRecipient,
  summarizeRecipients,
  summarizeRedisEndpoint,
  summarizeSnapshotUrl,
} from './alerts-log-safety';

describe('alerts log safety', () => {
  it('summarizes Redis endpoints without credentials or full URL', () => {
    const summary = summarizeRedisEndpoint(
      'rediss://user:secret@redis.internal:6380/4',
    );

    expect(summary).toContain('scheme:rediss');
    expect(summary).toContain('host:redis.internal');
    expect(summary).toContain('db:4');
    expect(summary).toContain('auth:present');
    expect(summary).not.toContain('secret');
    expect(summary).not.toContain('user:');
    expect(summary).not.toContain('rediss://');
  });

  it('summarizes recipients as counts and hashes only', () => {
    const summary = summarizeRecipients('email', [
      'operator@example.com',
      'security@example.com',
    ]);
    const single = summarizeRecipient('whatsapp', '+15551234567');

    expect(summary).toContain('emailRecipients=count:2');
    expect(summary).toContain(alertLogHash('operator@example.com'));
    expect(summary).not.toContain('operator@example.com');
    expect(summary).not.toContain('security@example.com');
    expect(single).toContain(alertLogHash('+15551234567'));
    expect(single).not.toContain('+15551234567');
  });

  it('summarizes snapshot URLs without query strings, credentials, or raw paths', () => {
    const summary = summarizeSnapshotUrl(
      'https://signed.example.com/private/snapshots/alert.jpg?sig=signed-value',
    );

    expect(summary).toContain('snapshot=present');
    expect(summary).toContain('host:signed.example.com');
    expect(summary).toContain('pathHash:');
    expect(summary).not.toContain('/private/snapshots/alert.jpg');
    expect(summary).not.toContain('signed-value');
    expect(summary).not.toContain('sig=');
    expect(summary).not.toContain('https://');
  });

  it('sanitizes errors by type only', () => {
    const summary = sanitizeLogError(
      new Error(
        'failed with token=secret and https://signed.example.com/snap.jpg',
      ),
    );

    expect(summary).toBe('errorType=Error');
    expect(summary).not.toContain('secret');
    expect(summary).not.toContain('signed.example.com');
  });
});
