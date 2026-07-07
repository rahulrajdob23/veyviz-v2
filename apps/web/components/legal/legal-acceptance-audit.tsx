'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { LEGAL_ACCEPTANCE_AUDIT_ACCESS, hasAccess } from '@/lib/access-control';
import {
  fetchLegalAcceptanceAudit,
  type LegalAcceptanceAuditRow,
} from '@/lib/legal';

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
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : t('loadFailed'));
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
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      {!loading && !error && rows.length === 0 ? (
        <div className="rounded-lg border border-border/70 bg-card p-6 text-sm text-muted-foreground">
          {t('empty')}
        </div>
      ) : null}
      {rows.length ? (
        <div className="overflow-x-auto rounded-lg border border-border/70 bg-card">
          <table className="min-w-full divide-y divide-border/70 text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.user')}</th>
                <th className="px-4 py-3">{t('columns.document')}</th>
                <th className="px-4 py-3">{t('columns.acceptedAt')}</th>
                <th className="px-4 py-3">{t('columns.evidence')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((row, index) => (
                <tr key={`${row.principalId}:${row.documentType}:${row.documentVersion}:${index}`}>
                  <td className="max-w-[18rem] px-4 py-3 align-top">
                    <div className="font-medium">{row.email || row.principalId}</div>
                    <div className="text-muted-foreground break-all text-xs">
                      {row.principalType}:{row.principalId}
                    </div>
                    <div className="text-muted-foreground text-xs">{row.tenantId}</div>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <Badge variant="secondary">{row.documentType}</Badge>
                    <div className="mt-1 text-xs">v{row.documentVersion}</div>
                    <div className="text-muted-foreground mt-1 max-w-[18rem] break-all font-mono text-[11px]">
                      {row.documentHash}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top">
                    {new Date(row.acceptedAt).toLocaleString()}
                  </td>
                  <td className="max-w-[20rem] px-4 py-3 align-top text-xs text-muted-foreground">
                    <div>{row.ipAddress || '-'}</div>
                    <div className="truncate">{row.userAgent || '-'}</div>
                    <div className="break-all">req={row.requestId || '-'}</div>
                    <div className="break-all">sid={row.sessionId || '-'}</div>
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
