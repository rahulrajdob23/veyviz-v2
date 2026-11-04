'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { Link } from '@/i18n/navigation';
import { listPolicyCameras } from './response-policy-client';
import { ResponsePolicyCameraWorkspace } from './response-policy-camera-workspace';

type CameraPage = Awaited<ReturnType<typeof listPolicyCameras>>['data'];

export function ResponsePolicyCameraPage() {
  const locale = useLocale();
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const allowed = Boolean(scope && (site.ready || site.siteId === 'all') && !loading && !error && access?.roles?.some((role) => role === 'admin' || role === 'viewer') &&
    hasAccess(access, { any: ['alerts.response_policies.read'] }));
  if (!scope) return <p role="alert">{locale.startsWith('ar') ? 'سياسات الاستجابة غير متاحة.' : 'Response policies are unavailable.'}</p>;
  return <CameraPicker key={JSON.stringify([scope, site.siteId])} locale={locale} scope={scope} siteId={site.siteId} allowed={allowed}
    authority={JSON.stringify([access, loading, Boolean(error), site.ready])} />;
}

function CameraPicker({ locale, scope, siteId, allowed, authority }: { locale: string; scope: string; siteId: string; allowed: boolean; authority: string }) {
  const ar = locale.startsWith('ar');
  const [selected, setSelected] = useState('');
  const [cursors, setCursors] = useState<Array<string | null>>([null]);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ version: string; cursor: string | null; data: CameraPage } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const current = useRef({ authority, epoch: 0 });
  if (current.current.authority !== authority) current.current = { authority, epoch: current.current.epoch + 1 };
  const version = JSON.stringify([authority, current.current.epoch]);
  const paginationVersion = useRef(version);
  const currentPage = paginationVersion.current === version ? page : 0;
  const cursor = paginationVersion.current === version ? cursors[page] : null;
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false); setResult(null);
    if (paginationVersion.current !== version) { paginationVersion.current = version; setCursors([null]); setPage(0); }
    if (!allowed) return () => controller.abort();
    void listPolicyCameras(scope, cursor, controller.signal).then((response) => {
      if (controller.signal.aborted) return;
      if (response.data.nextCursor && (response.data.nextCursor === cursor || cursors.slice(0, currentPage).includes(response.data.nextCursor))) { setFailed(true); return; }
      setResult({ version, cursor, data: response.data });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [scope, allowed, version, cursor, currentPage, retry]);
  const visible = allowed && !failed && result?.version === version && result.cursor === cursor ? result.data : null;
  const eligible = visible?.items.filter((camera) => siteId === 'all' || camera.siteId === siteId) ?? [];
  const selectedAvailable = eligible.some((camera) => camera.registryId === selected);
  return <main className="space-y-4 p-4">
    <Link href="/alerts">{ar ? 'العودة إلى التنبيهات' : 'Back to alerts'}</Link>
    <h1>{ar ? 'سياسات الاستجابة' : 'Response policies'}</h1>
    {allowed && siteId === 'all' && <p>{ar ? 'جميع الكاميرات التي يمكنك الوصول إليها' : 'All cameras you can access'}</p>}
    {!allowed ? <p role="alert">{ar ? 'سياسات الاستجابة غير متاحة لصلاحياتك الحالية.' : 'Response policies are unavailable for your current access.'}</p> : failed ?
      <div role="alert">{ar ? 'قائمة الكاميرات غير متاحة.' : 'The authorized camera list is unavailable.'} <button type="button" onClick={() => { setCursors([null]); setPage(0); setRetry((value) => value + 1); }}>{ar ? 'إعادة المحاولة' : 'Retry'}</button></div> :
      !visible ? <p role="status">{ar ? 'جارٍ تحميل الكاميرات المصرح بها…' : 'Loading authorized cameras…'}</p> : <>
        <label>{ar ? 'الكاميرا' : 'Camera'} <select value={selectedAvailable ? selected : ''} onChange={(event) => setSelected(event.target.value)}>
          <option value="">{ar ? 'اختر كاميرا' : 'Select a camera'}</option>
          {eligible.map((camera) => {
            const peers = eligible.filter((item) => item.name.toLocaleLowerCase() === camera.name.toLocaleLowerCase()).map((item) => item.registryId).sort();
            const label = peers.length > 1 ? `${camera.name} (${peers.indexOf(camera.registryId) + 1})` : camera.name;
            return <option key={camera.registryId} value={camera.registryId}>{label}</option>;
          })}
        </select></label>
        {eligible.length === 0 && <p>{ar ? 'لا توجد كاميرات لهذا الموقع في الصفحة الحالية.' : 'No cameras for this site on the current page.'}</p>}
        <div><button type="button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>{ar ? 'السابق' : 'Previous'}</button>{' '}
          <button type="button" disabled={!visible.nextCursor} onClick={() => { if (visible.nextCursor) { setCursors((values) => [...values.slice(0, page + 1), visible.nextCursor!]); setPage((value) => value + 1); } }}>{ar ? 'التالي' : 'Next'}</button></div>
        {visible.nextCursor && <p>{ar ? 'تتوفر كاميرات إضافية في الصفحة التالية.' : 'More cameras are available on the next page.'}</p>}
      </>}
    {selected && <ResponsePolicyCameraWorkspace registryId={selected} available={selectedAvailable} />}
  </main>;
}
