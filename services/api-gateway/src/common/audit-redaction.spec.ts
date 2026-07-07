import { redactAuditContext } from './audit-redaction';

describe('audit-redaction', () => {
  it('redacts password and pii keys recursively', () => {
    const input = {
      actor: {
        email: 'user@example.com',
      },
      body: {
        password: 'P@ssword123!',
        profile: {
          phone: '+1-202-555-0149',
        },
      },
    };

    const output = redactAuditContext(input)!;
    expect(output).toMatchObject({
      actor: {
        email: '[REDACTED]',
      },
      body: {
        password: '[REDACTED]',
        profile: {
          phone: '[REDACTED]',
        },
      },
    });
  });

  it('hashes token-like values instead of logging them raw', () => {
    const input = {
      authorization: 'Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9',
      refresh_token: 'refresh-token-value',
      headers: {
        cookie: 'next-auth.session-token=abc123',
      },
    };

    const output = redactAuditContext(input)!;
    expect(String(output.authorization)).toMatch(/^sha256:/);
    expect(String(output.refresh_token)).toMatch(/^sha256:/);
    expect(String((output.headers as Record<string, unknown>).cookie)).toMatch(
      /^sha256:/,
    );
  });

  it('keeps non-sensitive metadata untouched', () => {
    const input = {
      method: 'POST',
      path: '/api/alerts',
      statusCode: 403,
      reason: 'mutation_request_forbidden',
    };

    expect(redactAuditContext(input)).toEqual(input);
  });

  it('redacts bearer material embedded in ordinary string fields', () => {
    const input = {
      message:
        'provider failed with Authorization: Bearer live-provider-token and retry token=abc123',
      providerError: 'smtp password rejected',
      correlationId: 'corr-1',
    };

    const output = redactAuditContext(input)!;
    const serialized = JSON.stringify(output);

    expect(output.message).toContain('Bearer [REDACTED]');
    expect(output.providerError).toBe('[REDACTED]');
    expect(output.correlationId).toBe('corr-1');
    expect(serialized).not.toContain('live-provider-token');
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('smtp password');
  });

  it('redacts direct GCS signed read URL material', () => {
    const input = {
      signedUrl:
        'https://storage.googleapis.com/private-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?X-Goog-Signature=abc123&X-Goog-Credential=signer&X-Goog-Expires=300',
      message:
        'media read failed https://storage.googleapis.com/private-bucket/object?GoogleAccessId=signer&Signature=sig-value&Expires=1780000000',
      trace:
        'snapshot fetch https://storage.googleapis.com/private-bucket/object?X-Goog-Signature=abc123&X-Goog-Credential=signer',
    };

    const output = redactAuditContext(input)!;
    const serialized = JSON.stringify(output);

    expect(output.signedUrl).toBe('[REDACTED]');
    expect(serialized).toContain('X-Goog-Signature=[REDACTED]');
    expect(serialized).toContain('GoogleAccessId=[REDACTED]');
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('sig-value');
    expect(serialized).not.toContain('1780000000');
  });

  it('does not redact upload URL labels that are not direct read URL secrets', () => {
    const output = redactAuditContext({
      action: 'createSignedUploadUrl',
      method: 'PUT',
    })!;

    expect(output).toMatchObject({
      action: 'createSignedUploadUrl',
      method: 'PUT',
    });
  });

  it('neutralizes prototype-pollution keys while preserving safe fields', () => {
    const input = Object.create(null) as Record<string, unknown>;
    input['__proto__'] = { polluted: true };
    input['constructor'] = { prototype: { injected: true } };
    input.nested = { prototype: { admin: true } };
    input.method = 'POST';

    const output = redactAuditContext(input)! as Record<string, unknown>;
    expect(Object.getPrototypeOf(output)).toBeNull();
    expect(output.__proto__).toBe('[REDACTED]');
    expect(output.constructor).toBe('[REDACTED]');
    expect(output.method).toBe('POST');
    expect((output.nested as Record<string, unknown>).prototype).toBe(
      '[REDACTED]',
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
