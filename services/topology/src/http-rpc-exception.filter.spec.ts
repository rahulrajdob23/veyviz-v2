import { ArgumentsHost, BadRequestException, NotFoundException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

describe('HttpRpcExceptionFilter', () => {
  const host = {} as ArgumentsHost;

  it('preserves status and message for string HttpException responses', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(filter.catch(new NotFoundException('missing device'), host)),
    ).rejects.toMatchObject({
      status: 404,
      statusCode: 404,
      message: 'missing device',
      error: 'Not Found',
    });
  });

  it('preserves structured HttpException responses', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(
        filter.catch(
          new BadRequestException({
            statusCode: 400,
            message: 'camera ownership conflict',
            error: 'Bad Request',
            detail: 'cam-01 -> rpi-studio',
          }),
          host,
        ),
      ),
    ).rejects.toMatchObject({
      status: 400,
      statusCode: 400,
      message: 'camera ownership conflict',
      error: 'Bad Request',
      detail: 'cam-01 -> rpi-studio',
    });
  });

  it('relays a downstream owner status instead of flattening it to 500', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(
        filter.catch(
          {
            status: 400,
            statusCode: 400,
            message: 'camera not found',
            error: 'BadRequestException',
          },
          host,
        ),
      ),
    ).rejects.toMatchObject({
      status: 400,
      statusCode: 400,
      message: 'camera not found',
    });
  });

  it('leaves an untyped failure to the default handler', async () => {
    const filter = new HttpRpcExceptionFilter();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(firstValueFrom(filter.catch(new Error('boom'), host))).rejects.toMatchObject({
      status: 'error',
    });

    jest.restoreAllMocks();
  });
});
