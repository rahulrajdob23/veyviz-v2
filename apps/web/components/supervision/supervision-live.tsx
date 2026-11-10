'use client';

import { useLocale } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { ManualIncidentEntry } from '@/components/alerts/workspace/manual-incident-entry';
import { LiveGrid } from '@/components/live/live-grid';
import { SupervisionIncidents } from './supervision-incidents';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { LIVE_NAV_ACCESS, hasAccess } from '@/lib/access-control';

export function SupervisionLive({ cameraIds, siteId }: { cameraIds: readonly string[]; siteId: string }) {
  const ar = useLocale().startsWith('ar');
  const scope = useAuthenticatedScope();
  const router = useRouter();
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  const allowed = !accessLoading && !accessError && hasAccess(access, LIVE_NAV_ACCESS);
  if (!allowed) return <p role="status">{ar ? 'العرض المباشر غير متاح.' : 'Live view is unavailable.'}</p>;
  return <section aria-label={ar ? 'مراقبة الكاميرات' : 'Camera supervision'}>
    <h3>{ar ? 'مراقبة الكاميرات' : 'Camera supervision'}</h3>
    <p>{ar ? 'التغطية والمناطق العمياء وآخر تأكيد بشري غير متاحة.' : 'Coverage, blind areas and last human confirmation are unavailable.'}</p>
    <LiveGrid allowedCameraIds={cameraIds} requiredSiteId={siteId} renderCurrentPage={(current) => <>
      <p role="status">{ar ? 'تظهر كاميرات هذه الصفحة فقط.' : 'Only cameras on this page are shown.'}</p>
      <ul>{current.map(camera => {
        const value = (camera as typeof camera & { lastFrameAt?: unknown }).lastFrameAt;
        const time = typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(ar ? 'ar' : 'en') : null;
        return <li key={camera.id}>{camera.name?.trim() || (ar ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable')} · {camera.zoneLabel?.trim() || (ar ? 'المنطقة غير متاحة' : 'Zone unavailable')} · {ar ? 'آخر إطار وفقًا للمصدر' : 'Source-reported last frame'}: {time ?? (ar ? 'غير متاح' : 'unavailable')}
          {hasAccess(access, { any: ['alerts.alerts.read'] }) && <>
            <Link href={`/alerts?${new URLSearchParams({ siteId, cameraId: camera.id })}`}>{ar ? 'حوادث هذه الكاميرا' : 'Incidents for this camera'}</Link>
            <SupervisionIncidents key={JSON.stringify([scope, siteId, camera.id])} cameraId={camera.id} siteId={siteId} />
          </>}
          {scope && camera.name?.trim() && hasAccess(access, { any: ['alerts.alerts.write'] }) && <ManualIncidentEntry
            key={JSON.stringify([scope, siteId, camera.id])} owner={scope} cameraId={camera.id} cameraName={camera.name}
            onCreated={(incidentId, eventId) => { const query = new URLSearchParams({ alertId: eventId, incidentId }); router.push(`/alerts?${query}`); }} />}
        </li>;
      })}</ul>
    </>} />
    {hasAccess(access, { any: ['alerts.alerts.read'] }) && <p><Link href="/alerts">{ar ? 'مراجعة الحوادث الحالية' : 'Review existing incidents'}</Link></p>}
    <p>{ar ? 'حالة التشغيل الآلي غير متاحة في هذا العرض.' : 'Automation status is unavailable in this view.'}</p>
  </section>;
}