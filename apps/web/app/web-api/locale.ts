import type { NextRequest } from 'next/server';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  NEXT_INTL_LOCALE_HEADER,
  isLocale,
  parseAcceptLanguage,
} from '@/lib/i18n';

export function resolveRequestLocale(req: NextRequest) {
  const explicitHeader = req.headers.get(LOCALE_HEADER) ?? req.headers.get(NEXT_INTL_LOCALE_HEADER);
  if (isLocale(explicitHeader)) {
    return explicitHeader;
  }

  const cookieLocale = req.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(cookieLocale)) {
    return cookieLocale;
  }

  return parseAcceptLanguage(req.headers.get('accept-language')) ?? DEFAULT_LOCALE;
}

export function withLocaleHeaders(req: NextRequest, init?: HeadersInit) {
  const headers = new Headers(init);
  const locale = resolveRequestLocale(req);

  headers.set('Accept-Language', locale);
  headers.set(LOCALE_HEADER, locale);

  return headers;
}
