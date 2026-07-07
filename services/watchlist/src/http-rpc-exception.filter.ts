import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseRpcExceptionFilter } from '@nestjs/microservices';
import { throwError } from 'rxjs';

@Catch()
export class HttpRpcExceptionFilter extends BaseRpcExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost) {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const payload =
        typeof response === 'string'
          ? {
              status,
              statusCode: status,
              message: response,
              error: exception.name,
            }
          : {
              status,
              statusCode: status,
              ...(response as Record<string, unknown>),
            };
      return throwError(() => payload);
    }
    return super.catch(exception, host);
  }
}
