import { ArgumentsHost, NotFoundException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

describe('HttpRpcExceptionFilter', () => {
  const host = {} as ArgumentsHost;

  it('preserves a scoped visit not-found response across the TCP owner boundary', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(
        filter.catch(
          new NotFoundException(
            'LPR visit session "visit-outside-actor-scope" not found',
          ),
          host,
        ),
      ),
    ).rejects.toMatchObject({
      status: 404,
      statusCode: 404,
      message: 'LPR visit session "visit-outside-actor-scope" not found',
      error: 'Not Found',
    });
  });

  it('keeps an untyped internal failure as an error', async () => {
    const filter = new HttpRpcExceptionFilter();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      firstValueFrom(filter.catch(new Error('database unavailable'), host)),
    ).rejects.toMatchObject({ status: 'error' });

    jest.restoreAllMocks();
  });
});
