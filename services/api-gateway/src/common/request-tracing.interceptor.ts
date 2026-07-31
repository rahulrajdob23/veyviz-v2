import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { catchError, tap, finalize } from 'rxjs/operators';
import { ZodError } from 'zod';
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

// Only errors and slow requests are logged; healthy fast traffic is covered by the
// httpRequestDuration metric, which costs nothing per request to record.
const SLOW_REQUEST_MS = Number(process.env.HTTP_SLOW_REQUEST_MS ?? 1000);

function readNumericStatus(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return null;
}

// ProblemDetailsFilter decides the response status, but it runs *after* this
// interceptor, so the status has to be re-derived here or every failure is
// logged and counted as a 500 — including validation errors (400) and owner
// refusals that arrive over RPC as `{ statusCode }`. Keep this in step with
// ProblemDetailsFilter.mapException.
export function resolveErrorStatus(err: unknown): number {
  if (err instanceof ZodError) return HttpStatus.BAD_REQUEST;
  if (err instanceof HttpException) return err.getStatus();
  if (!err || typeof err !== 'object') return HttpStatus.INTERNAL_SERVER_ERROR;

  const raw = err as Record<string, unknown>;
  if (raw.code === 'IAM_UNAVAILABLE') return HttpStatus.SERVICE_UNAVAILABLE;
  if (raw.name === 'MongoServerError' && raw.code === 11000) {
    return HttpStatus.CONFLICT;
  }
  if (typeof raw.getStatus === 'function') {
    const status = readNumericStatus((raw.getStatus as () => unknown)());
    if (status) return status;
  }

  const nested =
    raw.error && typeof raw.error === 'object'
      ? (raw.error as Record<string, unknown>)
      : raw;
  const candidate =
    readNumericStatus(nested.status) ??
    readNumericStatus(nested.statusCode) ??
    readNumericStatus(raw.status) ??
    readNumericStatus(raw.statusCode);

  return candidate && candidate >= 400 && candidate <= 599
    ? candidate
    : HttpStatus.INTERNAL_SERVER_ERROR;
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
    const route =
      (req as { route?: { path?: string } }).route?.path ||
      req.url ||
      'unknown';
    const requestId = getOrCreateRequestId(req);
    const started = process.hrtime.bigint();

    if (res.setHeader) {
      res.setHeader('x-request-id', requestId);
    }

    let statusCode = res.statusCode;
    let alreadyLogged = false;

    return next.handle().pipe(
      tap(() => {
        statusCode = res.statusCode;
      }),
      catchError((err) => {
        statusCode = resolveErrorStatus(err);
        log(statusCode >= 500 ? 'error' : 'warn', 'http_request_error', {
          requestId,
          method,
          route,
          statusCode,
          message: err?.message ?? 'unknown error',
        });
        alreadyLogged = true;
        throw err;
      }),
      finalize(() => {
        const elapsedNs = Number(process.hrtime.bigint() - started);
        const durationMs = elapsedNs / 1_000_000;
        httpRequestDuration.observe(
          { method, route, status: String(statusCode) },
          durationMs / 1000,
        );
        if (alreadyLogged) {
          return;
        }
        const failed = statusCode >= 400;
        const slow = durationMs >= SLOW_REQUEST_MS;
        if (!failed && !slow) {
          return;
        }
        log(failed ? 'warn' : 'info', 'http_request_complete', {
          requestId,
          method,
          route,
          statusCode,
          durationMs: Number(durationMs.toFixed(3)),
          ...(slow ? { slow: true } : {}),
        });
      }),
    );
  }
}
