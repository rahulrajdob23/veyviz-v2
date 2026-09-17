import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseRpcExceptionFilter } from '@nestjs/microservices';
import { throwError } from 'rxjs';

function readStatus(value: unknown): number | null {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 400 && parsed <= 599 ? Math.trunc(parsed) : null;
}

/**
 * Byte-identical to `services/tenancy/src/http-rpc-exception.filter.ts` (itself topology's).
 * Duplicated rather than shared because the shipped image copies only `libs/contracts`,
 * `libs/shared` and this service — a cross-service import would not exist at runtime.
 */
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

    // An error relayed from a downstream service arrives as a plain object, not an
    // HttpException, because the RPC client rejects with whatever the owner sent. Nest's
    // default filter would flatten it back to a generic 500 and discard a status the owner
    // already stated.
    if (exception && typeof exception === 'object') {
      const raw = exception as Record<string, unknown>;
      const status = readStatus(raw.status) ?? readStatus(raw.statusCode);
      if (status) {
        const message = typeof raw.message === 'string' ? { message: raw.message } : {};
        return throwError(() => ({
          ...raw,
          ...message,
          status,
          statusCode: status,
        }));
      }
    }

    return super.catch(exception, host);
  }
}
