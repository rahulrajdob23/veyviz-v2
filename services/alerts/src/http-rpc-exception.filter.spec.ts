import {
  ArgumentsHost,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { HttpRpcExceptionFilter } from './http-rpc-exception.filter';

describe('HttpRpcExceptionFilter', () => {
  const host = {} as ArgumentsHost;

  it('preserves status and message for string HttpException responses', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(
        filter.catch(new NotFoundException('missing alert'), host),
      ),
    ).rejects.toMatchObject({
      status: 404,
      statusCode: 404,
      message: 'missing alert',
      error: 'Not Found',
    });
  });

  it('preserves structured alert ingest validation responses', async () => {
    const filter = new HttpRpcExceptionFilter();

    await expect(
      firstValueFrom(
        filter.catch(
          new BadRequestException({
            statusCode: 400,
            message: 'Camera "cam-03" is not registered',
            error: 'Bad Request',
          }),
          host,
        ),
      ),
    ).rejects.toMatchObject({
      status: 400,
      statusCode: 400,
      message: 'Camera "cam-03" is not registered',
      error: 'Bad Request',
    });
  });
});
