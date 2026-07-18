import { sanitizeError } from './structured-error';

describe('sanitizeError', () => {
  it('turns object-shaped RPC failures into safe structured fields', () => {
    const sanitized = sanitizeError({
      name: 'RpcException',
      code: 'ECONNREFUSED',
      message:
        'Mongo unavailable at mongodb://runtime-user:runtime-password@mongo/runtime?token=secret-token',
      internalToken: 'must-never-be-logged',
    });

    expect(sanitized).toEqual({
      name: 'RpcException',
      code: 'ECONNREFUSED',
      message: 'Mongo unavailable at mongodb://[REDACTED]@mongo/runtime?token=[REDACTED]',
    });
    expect(JSON.stringify(sanitized)).not.toContain('runtime-password');
    expect(JSON.stringify(sanitized)).not.toContain('must-never-be-logged');
    expect(JSON.stringify(sanitized)).not.toContain('[object Object]');
  });

  it('extracts nested error details and redacts bearer, JWT, and password values', () => {
    expect(
      sanitizeError({
        error: {
          name: 'MongoServerSelectionError',
          statusCode: 503,
          message: 'Bearer abc.def.ghi jwt eyJhbGciOiJIUzI1NiJ9.cGF5bG9hZA.c2ln password=hunter2',
        },
      }),
    ).toEqual({
      name: 'MongoServerSelectionError',
      code: '503',
      message: 'Bearer [REDACTED] jwt [REDACTED] password=[REDACTED]',
    });
  });

  it('uses a safe fallback for non-string object messages', () => {
    expect(sanitizeError({ message: { mongo: 'offline', token: 'secret' } })).toEqual({
      name: 'Error',
      message: 'Runtime registry request failed',
    });
  });
});
