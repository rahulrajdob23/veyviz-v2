import { Injectable, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { I18nResolver } from 'nestjs-i18n';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizeLocale, type AppLocale } from '@veyviz/shared/dist/i18n';

function extractHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }

  return typeof value === 'string' ? value : '';
}

function parseAcceptLanguage(header: string): AppLocale | undefined {
  const candidates = header
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [languagePart, ...params] = entry
        .split(';')
        .map((item) => item.trim());
      const q = params.find((item) => item.startsWith('q='));
      const weight = q ? Number.parseFloat(q.slice(2)) : 1;
      return {
        locale: normalizeLocale(languagePart),
        weight: Number.isFinite(weight) ? weight : 0,
      };
    })
    .filter((entry): entry is { locale: AppLocale; weight: number } =>
      Boolean(entry.locale),
    )
    .sort((left, right) => right.weight - left.weight);

  return candidates[0]?.locale;
}

@Injectable()
export class RequestLanguageResolver implements I18nResolver {
  resolve(context: ExecutionContext): string | Promise<string> {
    const request = context.switchToHttp().getRequest<Request>();
    const acceptLanguage = extractHeaderValue(
      request.headers['accept-language'],
    );
    return parseAcceptLanguage(acceptLanguage) ?? 'en';
  }
}
