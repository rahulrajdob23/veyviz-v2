'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { getBrowserLocale, isRtlLocale } from '@/lib/i18n';

function setDocumentLocale(locale: string) {
  document.documentElement.lang = locale;
  document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const locale = useLocale();

  React.useEffect(() => {
    const activeLocale = locale || getBrowserLocale();
    setDocumentLocale(activeLocale);

  }, [locale]);

  return children;
}
