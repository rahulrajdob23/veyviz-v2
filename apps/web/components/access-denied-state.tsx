'use client';

import type { ComponentProps } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

type AccessDeniedStateProps = {
  title: string;
  message: string;
  actionLabel?: string;
  actionHref?: ComponentProps<typeof Link>['href'];
};

export function AccessDeniedState({
  title,
  message,
  actionLabel,
  actionHref = '/',
}: AccessDeniedStateProps) {
  const t = useTranslations('common.accessDenied');
  const resolvedActionLabel = actionLabel ?? t('goToDashboard');

  return (
    <div className="grid min-h-[65vh] place-items-center px-6">
      <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full border border-amber-500/40 bg-amber-500/10">
          <ShieldAlert className="h-6 w-6 text-amber-500" />
        </div>
        <h1 className="mb-2 text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground mb-6 text-sm">{message}</p>
        <Link
          href={actionHref}
          className="inline-flex items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90"
        >
          {resolvedActionLabel}
        </Link>
      </div>
    </div>
  );
}
