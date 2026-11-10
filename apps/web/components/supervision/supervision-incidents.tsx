'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import { useAlertsWorkspace } from '@/components/alerts/workspace/use-alerts-workspace';
import { IncidentTaskEntry } from '@/components/alerts/workspace/incident-task-entry';

export function SupervisionIncidents({ cameraId, siteId }: { cameraId: string; siteId: string }) {
  const ar = useLocale().startsWith('ar');
  const [selected, setSelected] = useState<string>();
  const data = useAlertsWorkspace({ cameraId, siteId, windowMs: 7_200_000 }, true, selected);
  const available = Boolean(data.owner && data.meta && !data.loading && !data.error && !data.forbidden && !data.previousFilters);
  const rows = available ? data.rows.filter(row => row.incidentId) : [];
  const active = rows.find(row => row.incidentId === selected);
  const confirmed = active && data.detail && !data.detailLoading && !data.detailError && data.detail.id === selected && data.detail.siteId === siteId && data.detail.cameraId === cameraId;
  return <section aria-label={ar ? 'حوادث الكاميرا' : 'Camera incidents'}>
    <h4>{ar ? 'الحوادث الحالية' : 'Recent incidents'}</h4>
    {!available ? <p role="status">{ar ? 'الحوادث غير متاحة.' : 'Incidents are unavailable.'}</p> :
      rows.length === 0 ? <p>{ar ? 'لا توجد حوادث في الفترة المحددة.' : 'No incidents in the selected period.'}</p> :
      <ul>{rows.map(row => <li key={row.incidentId}><button type="button" onClick={() => setSelected(row.incidentId)}>
        {row.incidentSummary?.trim() || (ar ? 'حادث' : 'Incident')}
      </button></li>)}</ul>}
    {active && data.detailLoading && <p role="status">{ar ? 'جارٍ تحميل الحادث.' : 'Loading incident.'}</p>}
    {active && data.detailError && <p role="alert">{ar ? 'تفاصيل الحادث غير متاحة.' : 'Incident detail is unavailable.'}</p>}
    {confirmed && <IncidentTaskEntry key={JSON.stringify([data.owner, selected])} owner={data.owner} incidentId={selected!} incidentSiteId={siteId} verifiedSiteId={data.detail!.siteId} verifiedCameraId={data.detail!.cameraId} />}
    {available && <button type="button" onClick={data.refresh}>{ar ? 'تحديث الحوادث' : 'Refresh incidents'}</button>}
  </section>;
}
