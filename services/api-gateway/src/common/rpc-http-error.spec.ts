import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  extractRpcErrorMessage,
  extractRpcStatusCode,
  throwRpcHttpException,
} from './rpc-http-error';

describe('rpc http error translation', () => {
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
