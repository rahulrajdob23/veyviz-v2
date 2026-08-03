import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { I18nContext, I18nService } from 'nestjs-i18n';
import type { ValidationError } from '@nestjs/common';
import type { ZodIssue } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  DEFAULT_LOCALE,
  resolveLocale,
  type AppLocale,
} from '@veyviz/shared/dist/i18n';

type TranslationValues = Record<
  string,
  string | number | boolean | null | undefined
>;

const MESSAGE_KEY_BY_TEXT: Record<string, string> = {
  'query token parameters are not allowed':
    'errors.queryTokenParametersNotAllowed',
  'tenantId is required': 'errors.tenantRequired',
  'Authentication service unavailable':
    'errors.authenticationServiceUnavailable',
  'missing authorization token': 'errors.missingAuthorizationToken',
  'invalid authorization token': 'errors.invalidAuthorizationToken',
  'OIDC environment is not configured': 'errors.oidcEnvironmentNotConfigured',
  'tenantId claim is required': 'errors.tenantClaimRequired',
  'session revoked': 'errors.sessionRevoked',
  'revocation check failed': 'errors.revocationCheckFailed',
  'tenantId does not match host tenant': 'errors.tenantHostMismatch',
  'browser must use /web-api/* for protected operations':
    'errors.browserMustUseBff',
  'missing dashboard ticket': 'errors.missingDashboardTicket',
  'invalid dashboard ticket': 'errors.invalidDashboardTicket',
  'verified mTLS tenant and device headers are required':
    'errors.verifiedMtlsHeadersRequired',
  'INTERNAL_SERVICE_TOKEN is required for internal service calls.':
    'errors.internalServiceTokenRequired',
  'pdfBase64 is required': 'errors.pdfBase64Required',
  'Missing path': 'errors.missingPath',
  '`from` must be less than or equal to `to`': 'validation.timeRangeOrder',
  'csr must be a PEM certificate request': 'validation.csrPem',
  'agentId and cameraId must be provided together':
    'validation.pairedAgentCamera',
  'sid or jti is required': 'validation.sidOrJtiRequired',
  'sessionId is required when mode=session': 'validation.sessionIdRequired',
  'Face data URL required': 'validation.faceDataRequired',
  'metrics access denied': 'errors.metricsAccessDenied',
};

// One line per key per process. A missed lookup is a permanent catalogue defect,
// not a per-request event, so repeating it on every request buys nothing.
const reportedMissingTranslations = new Set<string>();

@Injectable()
export class AppI18nService {
  private readonly logger = new Logger(AppI18nService.name);

  constructor(private readonly i18n: I18nService) {}

  currentLocale(): AppLocale {
    const current = I18nContext.current();
    return resolveLocale(current?.lang);
  }

  localeFromRequest(request?: Request): AppLocale {
    const acceptLanguage = request?.headers?.['accept-language'];
    const raw = Array.isArray(acceptLanguage)
      ? acceptLanguage[0]
      : acceptLanguage;

    return resolveLocale(
      raw?.split(',')[0],
      this.currentLocale(),
      DEFAULT_LOCALE,
    );
  }

  t(key: string, lang?: string, args?: TranslationValues): string {
    // `I18nJsonLoader` namespaces every translation file under its own
    // basename, so everything in `<locale>/common.json` is reachable only as
    // `common.<key>`. Call sites pass the bare key; without this prefix every
    // lookup missed and `defaultValue` handed the raw key straight to the
    // customer — production showed `problem.detail.internalServerError` as the
    // error text of a failed save. If a new `<locale>/<name>.json` is ever
    // added, its keys are `<name>.*` and this helper needs to know about it;
    // `app-i18n.service.spec.ts` fails the moment a key stops resolving.
    const resolvedLang = resolveLocale(lang);
    const translated = this.i18n.translate(`common.${key}`, {
      lang: resolvedLang,
      args,
      defaultValue: key,
    });

    if (typeof translated !== 'string' || translated === key) {
      // The raw key still goes out, because there is nothing better to show and
      // an exception here would turn a wording defect into a failed request.
      // What is NOT acceptable is that it goes out in silence: the whole
      // catalogue was mis-namespaced for months and shipped machine labels like
      // `problem.detail.internalServerError` to customers in both languages
      // because nothing anywhere reported a missed lookup.
      this.reportMissingTranslation(key, resolvedLang);
      return key;
    }

    return translated;
  }

  private reportMissingTranslation(key: string, lang: string) {
    const marker = `${lang}:${key}`;
    if (reportedMissingTranslations.has(marker)) {
      return;
    }
    reportedMissingTranslations.add(marker);
    this.logger.error(
      JSON.stringify({
        event: 'i18n_translation_missing',
        key,
        lang,
        detail: 'the raw key was shown to the caller',
      }),
    );
  }

  messageKeyFromText(message: unknown): string | undefined {
    if (typeof message !== 'string') {
      return undefined;
    }

    return MESSAGE_KEY_BY_TEXT[message.trim()];
  }

  translateMessage(message: unknown, lang?: string): string | undefined {
    if (typeof message === 'string') {
      const trimmed = message.trim();
      if (trimmed.startsWith('Unknown permission combination:')) {
        return this.t('validation.invalidPermissionCombination', lang);
      }
    }

    const translationKey = this.messageKeyFromText(message);
    if (!translationKey) {
      return typeof message === 'string' ? message : undefined;
    }

    return this.t(translationKey, lang);
  }

  formatValidationErrors(errors: ValidationError[], lang?: string) {
    return errors.flatMap((error) => {
      const path = error.property ? [error.property] : [];
      const constraints = Object.values(error.constraints ?? {}).map(
        (message) =>
          this.translateMessage(message, lang) ??
          this.t('validation.invalid', lang),
      );

      return constraints.map((message) => ({
        path,
        message,
      }));
    });
  }

  formatZodIssues(issues: ZodIssue[], lang?: string) {
    return issues.map((issue) => ({
      path: issue.path.map((segment) => String(segment)),
      code: issue.code,
      message: this.translateZodIssue(issue, lang),
    }));
  }

  private translateZodIssue(issue: ZodIssue, lang?: string): string {
    switch (issue.code) {
      case 'invalid_type':
        return issue.received === 'undefined'
          ? this.t('validation.required', lang)
          : this.t('validation.invalid', lang);
      case 'invalid_string':
        switch (issue.validation) {
          case 'email':
            return this.t('validation.invalidEmail', lang);
          case 'url':
            return this.t('validation.invalidUrl', lang);
          case 'datetime':
            return this.t('validation.invalidDateTime', lang);
          default:
            return this.t('validation.invalid', lang);
        }
      case 'invalid_enum_value':
        return this.t('validation.invalidEnum', lang);
      case 'too_small':
        if (issue.type === 'string') {
          return this.t('validation.tooSmall.string', lang, {
            minimum: this.formatIssueBoundary(issue.minimum),
          });
        }
        if (issue.type === 'number') {
          return this.t('validation.tooSmall.number', lang, {
            minimum: this.formatIssueBoundary(issue.minimum),
          });
        }
        if (issue.type === 'array') {
          return this.t('validation.tooSmall.array', lang, {
            minimum: this.formatIssueBoundary(issue.minimum),
          });
        }
        return this.t('validation.invalid', lang);
      case 'too_big':
        if (issue.type === 'string') {
          return this.t('validation.tooBig.string', lang, {
            maximum: this.formatIssueBoundary(issue.maximum),
          });
        }
        if (issue.type === 'number') {
          return this.t('validation.tooBig.number', lang, {
            maximum: this.formatIssueBoundary(issue.maximum),
          });
        }
        if (issue.type === 'array') {
          return this.t('validation.tooBig.array', lang, {
            maximum: this.formatIssueBoundary(issue.maximum),
          });
        }
        return this.t('validation.invalid', lang);
      case 'invalid_literal':
        return this.t('validation.invalidLiteral', lang);
      case 'invalid_union':
      case 'invalid_union_discriminator':
        return this.t('validation.invalidUnion', lang);
      case 'invalid_date':
        return this.t('validation.invalidDate', lang);
      case 'unrecognized_keys':
        return this.t('validation.unrecognizedKeys', lang);
      case 'custom':
        return (
          this.translateMessage(issue.message, lang) ??
          this.t('validation.custom', lang)
        );
      default:
        return (
          this.translateMessage(issue.message, lang) ??
          this.t('validation.invalid', lang)
        );
    }
  }

  private formatIssueBoundary(value: number | bigint): string | number {
    return typeof value === 'bigint' ? value.toString() : value;
  }
}
