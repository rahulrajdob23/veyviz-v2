'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { BrowserReportStatus } from '@/lib/report-browser-summary';

export function ReportBrowserControl(props: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  status: BrowserReportStatus;
  onSkip: () => void;
}) {
  const t = useTranslations('reports.browser');
  const busy = props.status === 'loading' || props.status === 'selecting';
  return <div className="space-y-2 text-sm" data-testid="report-browser-control">
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={props.enabled} disabled={busy}
        onChange={event => props.onChange(event.target.checked)} />
      {t('enable')}
    </label>
    <p className="text-muted-foreground">{t('description')}</p>
    <p role="status" aria-live="polite">{t(props.status)}</p>
    {busy ? <Button type="button" variant="outline" onClick={props.onSkip}>{t('skip')}</Button> : null}
  </div>;
}
