import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { catchError, tap, finalize } from 'rxjs/operators';
import { httpRequestDuration } from './metrics';
import { getOrCreateRequestId } from './request-audit';

type Level = 'info' | 'warn' | 'error';

function log(level: Level, event: string, details: Record<string, unknown>) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'api-gateway',
    level,
    event,
    ...details,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

@Injectable()
export class RequestTracingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<{
      statusCode: number;
      setHeader?: (name: string, value: string) => void;
    }>();

    if (!req || !res) {
      return next.handle();
    }

    const method = req.method;
    const route = (req as any).route?.path || req.url || 'unknown';
    const requestId = getOrCreateRequestId(req);
    const started = process.hrtime.bigint();

    if (res.setHeader) {
      res.setHeader('x-request-id', requestId);
    }

    let statusCode = res.statusCode;

    return next.handle().pipe(
      tap(() => {
        statusCode = res.statusCode;
      }),
      catchError((err) => {
        statusCode =
          typeof err?.status === 'number'
            ? err.status
            : typeof err?.getStatus === 'function'
              ? err.getStatus()
              : 500;
        log('error', 'http_request_error', {
          requestId,
          method,
          route,
          statusCode,
          message: err?.message ?? 'unknown error',
        });
        throw err;
      }),
      finalize(() => {
        const elapsedNs = Number(process.hrtime.bigint() - started);
        const durationMs = elapsedNs / 1_000_000;
        httpRequestDuration.observe(
          { method, route, status: String(statusCode) },
          durationMs / 1000,
        );
        log('info', 'http_request_complete', {
          requestId,
          method,
          route,
          statusCode,
          durationMs: Number(durationMs.toFixed(3)),
        });
      }),
    );
  }
}
