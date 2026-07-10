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
import { getRequestAuditMetadata } from './request-audit';
import { sanitizeLogText } from './log-sanitization';

type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  traceId?: string;
  errors?: unknown;
};

type MongoLikeError = Error & {
  code?: number;
};

type MobileErrorEnvelope = {
  error: {
    code: string;
    message: string;
    requestId: string;
    retryable: boolean;
  };
};

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(private readonly appI18n: AppI18nService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const mobileError = this.tryMapMobileException(exception, request);
    if (mobileError) {
      response.status(mobileError.status).type('application/json').json(
        mobileError.body,
      );
      return;
    }

    const { problem, status } = this.mapException(exception, request);

    response.status(status).type('application/problem+json').json(problem);
  }

  private tryMapMobileException(
    exception: unknown,
    request: Request,
  ): { body: MobileErrorEnvelope; status: number } | null {
    const path = request.url?.split('?')[0]?.toLowerCase() ?? '';
    if (!path.startsWith('/api/mobile/v1')) {
      return null;
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) {
      this.logServerError(exception, request, status);
    }

    const response =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    const existing = this.readMobileError(response);
    const requestId =
      existing?.requestId ?? getRequestAuditMetadata(request).requestId;

    return {
      status,
      body: {
        error: {
          code: existing?.code ?? this.mobileCodeForStatus(status),
          message:
            existing?.message ?? this.mobileMessageForStatus(status),
          requestId,
          retryable:
            typeof existing?.retryable === 'boolean'
              ? existing.retryable
              : status === HttpStatus.TOO_MANY_REQUESTS || status >= 500,
        },
      },
    };
  }

  private readMobileError(response: unknown) {
    if (!response || typeof response !== 'object') {
      return undefined;
    }
    const error = (response as Record<string, unknown>).error;
    if (!error || typeof error !== 'object') {
      return undefined;
    }
    const candidate = error as Record<string, unknown>;
    return {
      code: typeof candidate.code === 'string' ? candidate.code : undefined,
      message:
        typeof candidate.message === 'string' ? candidate.message : undefined,
      requestId:
        typeof candidate.requestId === 'string'
          ? candidate.requestId
          : undefined,
      retryable:
        typeof candidate.retryable === 'boolean'
          ? candidate.retryable
          : undefined,
    };
  }

  private mobileCodeForStatus(status: number): string {
    switch (status) {
      case HttpStatus.UNAUTHORIZED:
        return 'MOBILE_UNAUTHENTICATED';
      case HttpStatus.FORBIDDEN:
        return 'MOBILE_PERMISSION_DENIED';
      case HttpStatus.NOT_FOUND:
        return 'MOBILE_NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'MOBILE_CONFLICT';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'MOBILE_RATE_LIMITED';
      case HttpStatus.BAD_REQUEST:
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'MOBILE_VALIDATION_FAILED';
      default:
        return 'MOBILE_UPSTREAM_UNAVAILABLE';
    }
  }

  private mobileMessageForStatus(status: number): string {
    switch (status) {
      case HttpStatus.UNAUTHORIZED:
        return 'Authentication is required.';
      case HttpStatus.FORBIDDEN:
        return 'You do not have access to this resource.';
      case HttpStatus.NOT_FOUND:
        return 'The requested mobile resource was not found.';
      case HttpStatus.CONFLICT:
        return 'The mobile request conflicts with current state.';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'Too many mobile requests. Try again later.';
      case HttpStatus.BAD_REQUEST:
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'The mobile request is invalid.';
      default:
        return 'Mobile service is temporarily unavailable.';
    }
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

    return {
      status,
      problem: {
        type: `https://httpstatuses.com/${status}`,
        title: this.titleForStatus(status),
        status,
        detail: message ?? 'Unexpected error occurred.',
        instance,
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
      return (
        this.appI18n.translateMessage(response, lang) ??
        response
      );
    }

    const message = this.readMessage((response as Record<string, unknown>)?.['message']);
    return (
      this.appI18n.translateMessage(message, lang) ??
      message ??
      this.appI18n.t('problem.detail.unexpectedError', lang)
    );
  }

  private readErrors(
    response: string | object,
    lang: string,
  ): unknown {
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

      const message = this.readMessage((entry as Record<string, unknown>)['message']);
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
