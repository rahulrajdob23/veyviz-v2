import {
  BadRequestException,
  ConflictException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import {
  extractRpcErrorCode,
  extractRpcConflictState,
  extractRpcErrorMessage,
  extractRpcStatusCode,
  throwRpcHttpException,
} from './rpc-http-error';

describe('rpc http error translation', () => {
  it('keeps only bounded conflict state through nested owner envelopes', () => {
    expect(extractRpcConflictState({ error: { response: { currentVersion: 2, currentRevision: 4,
      currentStatus: 'resolved', tenantId: 'private', actorId: 'private', raw: 'private' } } })).toEqual({
      currentVersion: 2, currentRevision: 4, currentStatus: 'resolved',
    });
    expect(extractRpcConflictState({ currentVersion: -1, currentRevision: '4', currentStatus: '<script>' })).toEqual({});
  });
  it('preserves owner evidence unavailable status', () => {
    expect(() => throwRpcHttpException({statusCode:410,message:'Evidence unavailable'})).toThrow(GoneException);
  });
  it('maps direct bad request envelopes', () => {
    expect(() =>
      throwRpcHttpException({
        statusCode: 400,
        message: 'Camera "cam-03" is not registered',
      }),
    ).toThrow(BadRequestException);
  });

  it('maps nested not found envelopes', () => {
    expect(() =>
      throwRpcHttpException({
        error: { statusCode: 404, message: 'recording not found' },
      }),
    ).toThrow(NotFoundException);
  });

  it('reads string status values', () => {
    expect(extractRpcStatusCode({ status: '409' })).toBe(409);
  });

  it('joins array messages', () => {
    expect(extractRpcErrorMessage({ message: ['cameraId is required'] })).toBe(
      'cameraId is required',
    );
  });

  it('reads detail and error_description messages', () => {
    expect(extractRpcErrorMessage({ detail: 'bad snapshot' })).toBe(
      'bad snapshot',
    );
    expect(
      extractRpcErrorMessage({ error_description: 'tenant mismatch' }),
    ).toBe('tenant mismatch');
  });

  it('maps conflict envelopes', () => {
    expect(() =>
      throwRpcHttpException({ statusCode: 409, message: 'duplicate alert' }),
    ).toThrow(ConflictException);
  });

  it('maps serialized nested bad request envelopes with the owner message', () => {
    const message =
      'floor.id is required when recording upload uses a short camera.id';

    expect(() =>
      throwRpcHttpException({
        status: 'error',
        message: JSON.stringify({ statusCode: 400, message }),
      }),
    ).toThrow(
      expect.objectContaining({
        status: 400,
        response: expect.objectContaining({ message }),
      }),
    );
  });

  it('uses regex fallback for legacy validation errors without status codes', () => {
    expect(() =>
      throwRpcHttpException(new Error('Agent "floor-a" is not registered'), {
        badRequestMessagePattern: /is not registered/i,
      }),
    ).toThrow(BadRequestException);
  });

  it('rethrows unrecognized errors unchanged', () => {
    const error = new Error('tcp connection failed');

    expect(() => throwRpcHttpException(error)).toThrow(error);
  });
});

/**
 * THE OWNER'S MACHINE-READABLE REASON, and it was measured absent before this was written.
 *
 * `throwRpcHttpException` builds its Nest exception from the MESSAGE alone, so a tenancy
 * `BadRequestException({ code: 'tenancy_deletion_confirmation_required', ... })` reached the browser as
 * `{ message, error: 'Bad Request', statusCode: 400 }` — the code gone, twelve distinct refusals on the
 * platform surface indistinguishable, and the operator console unable to tell "type the customer's name
 * back" from "your reason is too long". The gateway's own `deleteTenant` docblock asserted the opposite.
 */
describe('extractRpcErrorCode', () => {
  it('finds the code an owner stated on a nested microservice rejection', () => {
    // The shape a Nest microservice sends for `new BadRequestException({ code, message, ... })`.
    expect(
      extractRpcErrorCode({
        status: 400,
        message: {
          code: 'tenancy_deletion_confirmation_required',
          message: 'requires confirmSlug to echo the tenant’s own slug',
          lifecycleState: 'VERIFYING',
          statusCode: 400,
        },
      }),
    ).toBe('tenancy_deletion_confirmation_required');
  });

  it('finds it through a serialized envelope, like the transport actually sends', () => {
    expect(
      extractRpcErrorCode({
        status: 'error',
        message: JSON.stringify({
          statusCode: 409,
          code: 'tenancy_operation_not_retryable',
          message: 'a retry is only legal for a failed operation',
        }),
      }),
    ).toBe('tenancy_operation_not_retryable');
  });

  it('NEVER returns a numeric code, because `code` is also where a status hides', () => {
    // `extractRpcStatusCode` reads `code` looking for an HTTP status, and legacy owners put one there. A
    // relayed `'400'` would reach a browser dressed as an owner-stated reason.
    expect(extractRpcErrorCode({ code: 400, message: 'bad' })).toBeUndefined();
    expect(
      extractRpcErrorCode({ code: '404', message: 'gone' }),
    ).toBeUndefined();
    expect(extractRpcStatusCode({ code: 404 })).toBe(404);
  });

  it('refuses anything that is not a bounded machine token', () => {
    // The grammar is `ProblemDetailsFilter.readCode`'s. Refusing yields no code, which degrades to the
    // status-level sentence — never an unbounded upstream string leaving this service.
    for (const code of [
      '',
      '   ',
      'has spaces',
      'trailing-hyphen-is-not-in-the-grammar',
      `${'x'.repeat(65)}`,
      '1leadingdigit',
      42,
      null,
      { nested: 'object' },
    ]) {
      expect(`${JSON.stringify(code)}=${extractRpcErrorCode({ code })}`).toBe(
        `${JSON.stringify(code)}=undefined`,
      );
    }
  });

  it('answers nothing when the owner stated no code at all', () => {
    expect(
      extractRpcErrorCode({ status: 404, message: 'not found' }),
    ).toBeUndefined();
    expect(
      extractRpcErrorCode(new Error('tcp connection failed')),
    ).toBeUndefined();
    expect(extractRpcErrorCode(undefined)).toBeUndefined();
  });
});
