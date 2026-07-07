'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { getBrowserLocale, isRtlLocale } from '@/lib/i18n';

function setDocumentLocale(locale: string) {
  document.documentElement.lang = locale;
  document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
}

function patchFetch(locale: string) {
  if (typeof window === 'undefined') return () => undefined;

  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (!headers.has('accept-language')) {
      headers.set('accept-language', locale);
    }

    const nextInit: RequestInit = {
      ...init,
      headers,
    };

    return originalFetch(input, nextInit);
  }) as typeof window.fetch;

  return () => {
    window.fetch = originalFetch;
  };
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const locale = useLocale();

  React.useEffect(() => {
    const activeLocale = locale || getBrowserLocale();
    setDocumentLocale(activeLocale);

    const restoreFetch = patchFetch(activeLocale);
    return () => restoreFetch();
  }, [locale]);

  React.useEffect(() => {
    const activeLocale = locale || getBrowserLocale();
    setDocumentLocale(activeLocale);
  }, [locale]);

  return children;
}
