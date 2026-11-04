'use client';

import { useLocale } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { ManualIncidentEntry } from '@/components/alerts/workspace/manual-incident-entry';
import { LiveGrid } from '@/components/live/live-grid';
import { useCameras } from '@/hooks/use-mock-data';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { LIVE_NAV_ACCESS, hasAccess } from '@/lib/access-control';

export function SupervisionLive({ cameraIds, siteId }: { cameraIds: readonly string[]; siteId: string }) {
  const ar = useLocale().startsWith('ar');
  const scope = useAuthenticatedScope();
  const router = useRouter();
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  const allowed = !accessLoading && !accessError && hasAccess(access, LIVE_NAV_ACCESS);
  const { cameras, loading, error } = useCameras({ enabled: allowed });
  if (!allowed || loading || error) return <p role="status">{ar ? 'العرض المباشر غير متاح.' : 'Live view is unavailable.'}</p>;
  const requested = new Set(cameraIds);
  const current = cameras.filter(camera => requested.has(camera.id) && ((camera as typeof camera & { siteId?: string }).siteId ?? camera.site) === siteId);
  return <section aria-label={ar ? 'مراقبة الكاميرات' : 'Camera supervision'}>
    <h3>{ar ? 'مراقبة الكاميرات' : 'Camera supervision'}</h3>
    <p>{ar ? 'التغطية والمناطق العمياء وآخر تأكيد بشري غير متاحة.' : 'Coverage, blind areas and last human confirmation are unavailable.'}</p>
    {current.length !== requested.size && <p role="status">{ar ? 'بعض الكاميرات المحددة غير متاحة.' : 'Some configured cameras are unavailable.'}</p>}
    <ul>{current.map(camera => {
      const value = (camera as typeof camera & { lastFrameAt?: unknown }).lastFrameAt;
      const time = typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(ar ? 'ar' : 'en') : null;
      return <li key={camera.id}>{camera.name?.trim() || (ar ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable')} · {camera.zoneLabel?.trim() || (ar ? 'المنطقة غير متاحة' : 'Zone unavailable')} · {ar ? 'آخر إطار' : 'Last frame'}: {time ?? (ar ? 'غير متاح' : 'unavailable')}
        {scope && camera.name?.trim() && hasAccess(access, { any: ['alerts.alerts.write'] }) && <ManualIncidentEntry
          key={JSON.stringify([scope, siteId, camera.id])} owner={scope} cameraId={camera.id} cameraName={camera.name}
          onCreated={(incidentId, eventId) => { const query = new URLSearchParams({ alertId: eventId, incidentId }); router.push(`/alerts?${query}`); }} />}
      </li>;
    })}</ul>
    <LiveGrid key={JSON.stringify([siteId, current.map(camera => camera.id).sort()])} allowedCameraIds={current.map(camera => camera.id)} requiredSiteId={siteId} />
    {hasAccess(access, { any: ['alerts.alerts.read'] }) && <p><Link href="/alerts">{ar ? 'مراجعة الحوادث الحالية' : 'Review existing incidents'}</Link></p>}
    <p>{ar ? 'حالة التشغيل الآلي غير متاحة في هذا العرض.' : 'Automation status is unavailable in this view.'}</p>
  </section>;
}