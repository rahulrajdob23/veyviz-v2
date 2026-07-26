import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppI18nService } from '../i18n/app-i18n.service';
import { sanitizeLogText } from './log-sanitization';

type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  traceId?: string;
  errors?: unknown;
  code?: string;
};

type MongoLikeError = Error & {
  code?: number;
};

const TRANSPORT_ERROR_CODES = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
];

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(private readonly appI18n: AppI18nService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const { problem, status } = this.mapException(exception, request);

    if (
      this.isIamUnavailable(exception) ||
      this.isDownstreamUnreachable(exception)
    ) {
      response.setHeader('Retry-After', '1');
    }
    response.status(status).type('application/problem+json').json(problem);
  }

  private mapException(
    exception: unknown,
    request: Request,
  ): { problem: ProblemDetails; status: number } {
    const instance = request.url;
    const lang = this.appI18n.localeFromRequest(request);

    if (exception instanceof ZodError) {
      const zodError = exception as ZodError;
      return {
        status: HttpStatus.BAD_REQUEST,
        problem: {
          type: 'https://zalando.github.io/problem/constraint-violation',
          title: this.appI18n.t('problem.title.invalidRequestPayload', lang),
          status: HttpStatus.BAD_REQUEST,
          detail: this.appI18n.t('problem.detail.validationFailed', lang),
          instance,
          errors: this.appI18n.formatZodIssues(zodError.errors, lang),
        },
      };
    }

    if (this.isIamUnavailable(exception)) {
      this.logServerError(exception, request, HttpStatus.SERVICE_UNAVAILABLE);
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        problem: {
          type: 'urn:veyviz:problem:iam-unavailable',
          title: this.titleForStatus(HttpStatus.SERVICE_UNAVAILABLE, lang),
          status: HttpStatus.SERVICE_UNAVAILABLE,
          detail: this.appI18n.t('problem.detail.internalServerError', lang),
          instance,
          code: 'IAM_UNAVAILABLE',
        },
      };
    }

    if (this.isDownstreamUnreachable(exception)) {
      this.logServerError(exception, request, HttpStatus.SERVICE_UNAVAILABLE);
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        problem: {
          type: 'urn:veyviz:problem:service-unavailable',
          title: this.titleForStatus(HttpStatus.SERVICE_UNAVAILABLE, lang),
          status: HttpStatus.SERVICE_UNAVAILABLE,
          detail: this.appI18n.t('problem.detail.internalServerError', lang),
          instance,
          code: 'SERVICE_UNAVAILABLE',
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const isServerError = status >= 500;
      if (isServerError) {
        this.logServerError(exception, request, status);
      }

      return {
        status,
        problem: {
          type: `https://httpstatuses.com/${status}`,
          title: this.titleForStatus(status, lang),
          status,
          detail: isServerError
            ? this.appI18n.t('problem.detail.internalServerError', lang)
            : this.translateExceptionResponse(response, lang),
          instance,
          errors: this.readErrors(response, lang),
        },
      };
    }

    if (this.isMongoServerError(exception)) {
      const mongoError = exception as MongoLikeError;
      const isDuplicate = mongoError.code === 11000;
      const status = isDuplicate
        ? HttpStatus.CONFLICT
        : HttpStatus.INTERNAL_SERVER_ERROR;
      if (!isDuplicate) {
        this.logServerError(exception, request, status);
      }
      return {
        status,
        problem: {
          type: isDuplicate
            ? 'https://zalando.github.io/problem/duplicate'
            : 'https://zalando.github.io/problem/internal-server-error',
          title: isDuplicate
            ? this.appI18n.t('problem.title.duplicateResource', lang)
            : this.appI18n.t('problem.title.databaseError', lang),
          status,
          detail: isDuplicate
            ? this.appI18n.t('problem.detail.duplicateResource', lang)
            : this.appI18n.t('problem.detail.internalServerError', lang),
          instance,
        },
      };
    }

    // RPC/microservice errors often arrive as plain objects instead of HttpException.
    // Preserve their status/message instead of collapsing everything to generic 500.
    const rpcMapped = this.tryMapRpcLikeException(exception, instance);
    if (rpcMapped) {
      if (rpcMapped.status >= 500) {
        this.logServerError(exception, request, rpcMapped.status);
        rpcMapped.problem.title = this.titleForStatus(rpcMapped.status, lang);
        rpcMapped.problem.detail = this.appI18n.t(
          'problem.detail.internalServerError',
          lang,
        );
        // A 5xx here can be an unwrapped transport/driver error (e.g. a raw
        // Node ECONNREFUSED from the internal RPC client). Its `.code` is not
        // an owner-stated reason, so it gets the same scrub as title/detail.
        delete rpcMapped.problem.code;
      } else {
        rpcMapped.problem.title = this.titleForStatus(rpcMapped.status, lang);
        rpcMapped.problem.detail =
          this.appI18n.translateMessage(rpcMapped.problem.detail, lang) ??
          (rpcMapped.problem.detail === 'Unexpected error occurred.'
            ? this.appI18n.t('problem.detail.unexpectedError', lang)
            : undefined) ??
          rpcMapped.problem.detail;
      }
      return rpcMapped;
    }

    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    this.logServerError(exception, request, status);
    return {
      status,
      problem: {
        type: 'https://zalando.github.io/problem/internal-server-error',
        title: this.appI18n.t('problem.title.internalServerError', lang),
        status,
        detail: this.appI18n.t('problem.detail.internalServerError', lang),
        instance,
      },
    };
  }

  private tryMapRpcLikeException(
    exception: unknown,
    instance: string,
  ): { problem: ProblemDetails; status: number } | null {
    if (!exception || typeof exception !== 'object') {
      return null;
    }

    const raw = exception as Record<string, unknown>;
    const nested =
      raw.error && typeof raw.error === 'object'
        ? (raw.error as Record<string, unknown>)
        : raw;

    const statusCandidate =
      this.readNumericStatus(nested.status) ??
      this.readNumericStatus(nested.statusCode) ??
      this.readNumericStatus(raw.status) ??
      this.readNumericStatus(raw.statusCode);

    const message =
      this.readMessage(nested.message) ??
      this.readMessage(raw.message) ??
      this.readMessage(nested.error) ??
      this.readMessage(raw.error);

    if (!statusCandidate && !message) {
      return null;
    }

    const status =
      statusCandidate && statusCandidate >= 400 && statusCandidate <= 599
        ? statusCandidate
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const code =
      this.readCode(nested.code) ?? this.readCode(raw.code) ?? undefined;

    return {
      status,
      problem: {
        type: `https://httpstatuses.com/${status}`,
        title: this.titleForStatus(status),
        status,
        detail: message ?? 'Unexpected error occurred.',
        instance,
        ...(code ? { code } : {}),
      },
    };
  }

  private readNumericStatus(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.trunc(value);
    }
    if (typeof value === 'string') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return Math.trunc(parsed);
      }
    }
    return null;
  }

  private readMessage(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed || undefined;
    }
    if (Array.isArray(value)) {
      const list = value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (list.length) return list.join('; ');
    }
    return undefined;
  }

  // Owner services state a machine-readable reason on their RpcException. It is
  // the only thing the client can trust about *why* a request failed, so it must
  // survive the hop. A non-string `code` is a Mongo driver artifact, never a
  // reason — dropping it keeps a numeric error code out of the response body.
  private readCode(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(trimmed) ? trimmed : undefined;
  }

  private titleForStatus(status: number, lang?: string): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return this.appI18n.t('problem.title.badRequest', lang);
      case HttpStatus.UNAUTHORIZED:
        return this.appI18n.t('problem.title.unauthorized', lang);
      case HttpStatus.FORBIDDEN:
        return this.appI18n.t('problem.title.forbidden', lang);
      case HttpStatus.NOT_FOUND:
        return this.appI18n.t('problem.title.notFound', lang);
      case HttpStatus.CONFLICT:
        return this.appI18n.t('problem.title.conflict', lang);
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return this.appI18n.t('problem.title.unprocessableEntity', lang);
      default:
        return this.appI18n.t('problem.title.error', lang);
    }
  }

  private translateExceptionResponse(
    response: string | object,
    lang: string,
  ): string {
    if (typeof response === 'string') {
      return this.appI18n.translateMessage(response, lang) ?? response;
    }

    const message = this.readMessage(
      (response as Record<string, unknown>)?.['message'],
    );
    return (
      this.appI18n.translateMessage(message, lang) ??
      message ??
      this.appI18n.t('problem.detail.unexpectedError', lang)
    );
  }

  private readErrors(response: string | object, lang: string): unknown {
    if (!response || typeof response !== 'object') {
      return undefined;
    }

    const rawErrors = (response as Record<string, unknown>)['errors'];
    if (!Array.isArray(rawErrors)) {
      return undefined;
    }

    return rawErrors.map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return entry;
      }

      const message = this.readMessage(
        (entry as Record<string, unknown>)['message'],
      );
      return {
        ...(entry as Record<string, unknown>),
        message:
          this.appI18n.translateMessage(message, lang) ??
          message ??
          this.appI18n.t('validation.invalid', lang),
      };
    });
  }

  private isMongoServerError(exception: unknown): exception is MongoLikeError {
    if (!exception || typeof exception !== 'object') {
      return false;
    }
    const candidate = exception as Record<string, unknown>;
    return (
      candidate['name'] === 'MongoServerError' &&
      typeof candidate['message'] === 'string'
    );
  }

  private isIamUnavailable(exception: unknown) {
    return (
      exception instanceof Error &&
      (exception as Error & { code?: unknown }).code === 'IAM_UNAVAILABLE'
    );
  }

  // A service that is not deployed has no Endpoints, so the internal RPC client
  // rejects with a raw Node socket error. It carries no HTTP status, so without
  // this it reached tryMapRpcLikeException and became an opaque 500 — a lie: the
  // gateway is healthy, the owner is simply absent. 503 is the honest answer and
  // is retryable, which 500 is not. The name/message are never surfaced.
  private isDownstreamUnreachable(exception: unknown) {
    if (!exception || typeof exception !== 'object') return false;
    const raw = exception as Record<string, unknown>;
    // Only an unwrapped socket error qualifies. Once anything states a status,
    // that owner's answer wins and this must not overrule it.
    if (
      this.readNumericStatus(raw.status) !== null ||
      this.readNumericStatus(raw.statusCode) !== null
    ) {
      return false;
    }
    const code = raw.code;
    if (typeof code === 'string' && TRANSPORT_ERROR_CODES.includes(code)) {
      return true;
    }
    // One hop further out the code is gone: Nest's BaseRpcExceptionFilter
    // re-emits an unrecognised owner-side error as `{ status: 'error', message }`
    // and keeps nothing else. The Node syscall code survives inside the message
    // ("connect ECONNREFUSED 10.0.0.1:7013"), which is the only thing left to
    // read. Matching it here beats copying this predicate into every service.
    const message = this.readMessage(raw.message);
    return Boolean(
      message && TRANSPORT_ERROR_CODES.some((entry) => message.includes(entry)),
    );
  }

  private logServerError(exception: unknown, request: Request, status: number) {
    const method = request.method ?? 'UNKNOWN';
    const url = request.url ?? 'unknown';
    let message = 'unknown server error';
    if (exception instanceof Error) {
      message = exception.stack || exception.message;
    } else {
      try {
        message = JSON.stringify(exception);
      } catch {
        message = String(exception);
      }
    }
    this.logger.error(
      JSON.stringify({
        status,
        method: sanitizeLogText(method),
        url: sanitizeLogText(url),
        message: sanitizeLogText(message),
      }),
    );
  }
}
