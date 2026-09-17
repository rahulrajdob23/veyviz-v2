'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { LEGAL_ACCEPTANCE_AUDIT_ACCESS, hasAccess } from '@/lib/access-control';
import { fetchLegalAcceptanceAudit, type LegalAcceptanceAuditRow } from '@/lib/legal';

export function LegalAcceptanceAudit() {
  const t = useTranslations('legal.audit');
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canReadAudit = hasAccess(access, LEGAL_ACCEPTANCE_AUDIT_ACCESS);
  const [rows, setRows] = React.useState<LegalAcceptanceAuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    if (!canReadAudit) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await fetchLegalAcceptanceAudit();
      setRows(result.data ?? []);
    } catch {
      setError(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canReadAudit, t]);

  React.useEffect(() => {
    if (!accessLoading) {
      void refresh();
    }
  }, [accessLoading, refresh]);

  if (accessLoading) {
    return null;
  }

  if (!canReadAudit) {
    return (
      <AccessDeniedState
        title={t('accessDeniedTitle')}
        message={t('accessDeniedMessage')}
        actionLabel={t('accessDeniedAction')}
        actionHref="/"
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-6">
      <header className="border-border/70 bg-background/90 dark:bg-background/60 sticky top-0 z-10 -ml-4 -mr-4 border-b px-4 py-4 backdrop-blur sm:-ml-6 sm:-mr-6 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-muted-foreground text-xs font-medium">{t('description')}</p>
          </div>
          <Button type="button" variant="outline" onClick={() => void refresh()}>
            {t('refresh')}
          </Button>
        </div>
      </header>

      {loading ? <p className="text-muted-foreground text-sm">{t('loading')}</p> : null}
      {error ? (
        <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm">
          {error}
        </div>
      ) : null}
      {!loading && !error && rows.length === 0 ? (
        <div className="border-border/70 bg-card text-muted-foreground rounded-lg border p-6 text-sm">
          {t('empty')}
        </div>
      ) : null}
      {rows.length ? (
        <div className="border-border/70 bg-card overflow-x-auto rounded-lg border">
          <table className="divide-border/70 min-w-full divide-y text-sm">
            <thead className="bg-muted/50 text-muted-foreground text-left text-xs uppercase tracking-wide">
              <tr>
                <th className="px-4 py-3">{t('columns.user')}</th>
                <th className="px-4 py-3">{t('columns.document')}</th>
                <th className="px-4 py-3">{t('columns.acceptedAt')}</th>
                <th className="px-4 py-3">{t('columns.evidence')}</th>
              </tr>
            </thead>
            <tbody className="divide-border/60 divide-y">
              {rows.map((row, index) => (
                <tr key={`${row.principalId}:${row.documentType}:${row.documentVersion}:${index}`}>
                  <td className="max-w-[18rem] px-4 py-3 align-top">
                    <div className="break-all font-medium">{row.email || t('unnamedAccount')}</div>
                    <div className="text-muted-foreground text-xs">
                      {t(`principalTypes.${row.principalType}`)}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <Badge variant="secondary">{t(`documents.${row.documentType}`)}</Badge>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {t('versionLabel', { version: row.documentVersion })}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top">
                    {new Date(row.acceptedAt).toLocaleString()}
                  </td>
                  <td className="text-muted-foreground max-w-[20rem] px-4 py-3 align-top text-xs">
                    {row.ipAddress || t('notRecorded')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
