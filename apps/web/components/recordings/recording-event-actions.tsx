'use client';

import { useMemo } from 'react';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { useAlertsWorkspace } from '@/components/alerts/workspace/use-alerts-workspace';
import { resolveLinkedIncident } from '@/components/alerts/workspace/linked-incident';
import { Button } from '@/components/ui/button';

// The event and its incident are independently read from Alerts before an action is offered.
export function RecordingEventActions({ eventId, incidentId, cameraId, siteId, locale, onClose, resolutionUnavailable = false }: {
  eventId: string; incidentId: string; cameraId: string; siteId?: string; locale: string; onClose: () => void;
  resolutionUnavailable?: boolean;
}) {
  const ar = locale.startsWith('ar');
  const filters = useMemo(() => ({ alertId: eventId, incidentId, cameraId, siteId, windowMs: 7_200_000 }), [eventId, incidentId, cameraId, siteId]);
  const data = useAlertsWorkspace(filters, true, incidentId);
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  const canWrite = !accessLoading && !accessError && hasAccess(access, { any: ['alerts.alerts.write'] });
  const row = !data.loading && !data.previousFilters && !data.error && !data.detailLoading && !data.detailError
    ? resolveLinkedIncident(data.rows, data.detail, eventId, incidentId, siteId ?? 'all') : null;
  const linked = row?.cameraId === cameraId ? row : null;
  const status = data.detail?.triageStatus ?? linked?.triageStatus;
  return <aside role="dialog" aria-label={ar ? 'تفاصيل التنبيه' : 'Alert details'} className="border-border bg-card space-y-3 rounded-lg border p-3">
    <div className="flex items-center justify-between gap-2"><h4 className="font-semibold">{ar ? 'تفاصيل التنبيه' : 'Alert details'}</h4><Button type="button" variant="ghost" onClick={onClose}>{ar ? 'إغلاق' : 'Close'}</Button></div>
    {data.loading || data.detailLoading ? <p role="status">{ar ? 'جارٍ التحقق من التنبيه…' : 'Checking alert…'}</p> : null}
    {data.error || data.detailError || data.forbidden || (!data.loading && !data.detailLoading && !linked) ? <p role="status">{ar ? 'تعذر تأكيد هذا التنبيه وإجراءاته.' : 'This alert and its actions could not be confirmed.'}</p> : null}
    {linked ? <>
      <p className="text-sm">{ar ? 'الحالة' : 'Status'}: {status ?? (ar ? 'غير معروفة' : 'Unknown')}</p>
      {data.detail?.summary ? <p className="text-sm">{data.detail.summary}</p> : null}
      {canWrite ? <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={Boolean(data.mutation) || status === 'acknowledged' || status === 'resolved'} onClick={() => void data.triage(linked, 'acknowledged')}>{ar ? 'إقرار' : 'Acknowledge'}</Button>
        {!resolutionUnavailable && <Button type="button" size="sm" variant="outline" disabled={Boolean(data.mutation) || status === 'resolved'} onClick={() => void data.triage(linked, 'resolved')}>{ar ? 'حل' : 'Resolve'}</Button>}
      </div> : null}
      {resolutionUnavailable && <p role="status">{ar ? 'إجراءات التذكرة غير متاحة لهذا التنبيه.' : 'Ticket actions are unavailable for this alert.'}</p>}
      {data.mutation ? <p role="status">{ar ? 'جارٍ الحفظ…' : 'Saving…'}</p> : null}
      {data.mutationError ? <p role="alert">{data.mutationError}</p> : null}
    </> : null}
  </aside>;
}
