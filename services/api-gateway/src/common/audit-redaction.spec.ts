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
    expect(output.message).toBe('[REDACTED]');
    expect(output.trace).toBe('[REDACTED]');
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('private-bucket');
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('sig-value');
    expect(serialized).not.toContain('1780000000');
  });

  it('redacts mobile LNPR plate aliases and embedded plate fields', () => {
    const output = redactAuditContext({
      body: {
        plateText: 'KA01AB1234',
        licensePlate: 'TN09XY9876',
        plateNumber: 'MH12CD3456',
        vehiclePlate: 'DL05EF7890',
      },
      message:
        'lookup plateText=KA01AB1234 payload {"licensePlate":"TN09XY9876"}',
    })!;
    const serialized = JSON.stringify(output);

    expect(serialized).not.toContain('KA01AB1234');
    expect(serialized).not.toContain('TN09XY9876');
    expect(serialized).not.toContain('MH12CD3456');
    expect(serialized).not.toContain('DL05EF7890');
    expect(output).toMatchObject({
      body: {
        plateText: '[REDACTED]',
        licensePlate: '[REDACTED]',
        plateNumber: '[REDACTED]',
        vehiclePlate: '[REDACTED]',
      },
    });
  });

  it('redacts embedded private stream and media transport strings', () => {
    const output = redactAuditContext({
      message:
        'stream failed rtsp://camera.internal/live and mediamtx route tenants/tenant-a/cam',
      detail: 'fallback rtmp://internal/live',
    })!;
    const serialized = JSON.stringify(output);

    expect(serialized).not.toContain('rtsp://camera.internal/live');
    expect(serialized).not.toContain('rtmp://internal/live');
    expect(serialized).not.toContain('mediamtx route');
    expect(output.message).toBe('[REDACTED]');
    expect(output.detail).toBe('[REDACTED]');
  });

  it('redacts storage references and mobile media handoff key aliases', () => {
    const output = redactAuditContext({
      body: {
        debugStorageRef: 'gs://tenant-a/recordings/recording-1.mp4',
        storageObjectRef: 'tenants/tenant-a/recordings/recording-1.mp4',
        objectKey: 'tenants/tenant-a/exports/export-1.mp4',
        bucket: 'private-recordings-bucket',
        playbackUrl: '/api/media/recordings/recording-1/clip',
      },
      message: 'object read failed gs://tenant-a/recordings/recording-1.mp4',
    })!;
    const serialized = JSON.stringify(output);

    expect(serialized).not.toContain('gs://tenant-a');
    expect(serialized).not.toContain('tenants/tenant-a/recordings');
    expect(serialized).not.toContain('private-recordings-bucket');
    expect(serialized).not.toContain('/api/media/recordings');
    expect(output).toMatchObject({
      body: {
        debugStorageRef: '[REDACTED]',
        storageObjectRef: '[REDACTED]',
        objectKey: '[REDACTED]',
        bucket: '[REDACTED]',
        playbackUrl: '[REDACTED]',
      },
      message: '[REDACTED]',
    });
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
