'use client';

import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale } from 'next-intl';
import type { ManualGuestCreateBody, ManualGuestTransitionBody } from '@veyviz/contracts/dist/manual-guest-v1';
import type { GuestIdentityCreateV2 } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import type { GuestArrivalV2Schema } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import type { z } from 'zod';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { createGuest, createGuestV2, arriveGuestV2, guestIdentitiesV2, guestAreas, guestFollowUpChoices, guestFollowUpLabel, guestVisits, ManualGuestError, transitionGuest } from '@/lib/manual-guest';

export function ManualGuestDesk() {
  const scope = useAuthenticatedScope(), { data: session, status } = useSession(), site = useGlobalSiteScope();
  const { access, loading, error } = useEffectiveAccess(), locale = useLocale();
  const read = !loading && !error && hasAccess(access, { any: ['operations.ledger_visits.read'] });
  const write = read && hasAccess(access, { any: ['operations.ledger_visits.write'] });
  const tenant = status === 'authenticated' ? session?.tenant?.trim() : '';
  if (!scope || !tenant || !read) return null;
  if (!site.ready || !site.requestSiteId) return <p role="status">{locale.startsWith('ar') ? 'اختر موقعاً لعرض مكتب الزوار.' : 'Select a site to use the guest desk.'}</p>;
  return <GuestDesk key={JSON.stringify([scope, tenant, site.requestSiteId, write, access])} scope={scope} tenant={tenant}
    siteId={site.requestSiteId} write={write} rtl={locale.startsWith('ar')} />;
}

type Visit = Awaited<ReturnType<typeof guestVisits>>[number];
type Attempt = { kind: 'create'; body: ManualGuestCreateBody } | { kind: 'create-v2'; body: GuestIdentityCreateV2 } | { kind: 'arrive-v2'; body: z.infer<typeof GuestArrivalV2Schema> } | { kind: 'transition'; body: ManualGuestTransitionBody };
function GuestDesk({ scope, tenant, siteId, write, rtl }: { scope: string; tenant: string; siteId: string; write: boolean; rtl: boolean }) {
  const t = (en: string, ar: string) => rtl ? ar : en;
  const [areas, setAreas] = useState<Awaited<ReturnType<typeof guestAreas>> | null>(null), [areaId, setAreaId] = useState('');
  const [visits, setVisits] = useState<Visit[] | null>(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(''), [until, setUntil] = useState(''), [refresh, setRefresh] = useState(0);
  const [guestName, setGuestName] = useState(''), [guestPhone, setGuestPhone] = useState('');
  const [identities, setIdentities] = useState<Awaited<ReturnType<typeof guestIdentitiesV2>> | null>(null);
  const [identitiesUnavailable, setIdentitiesUnavailable] = useState(false);
  const [pageCursors, setPageCursors] = useState<string[]>([]);
  const afterId = pageCursors.at(-1);
  const [arrivalDeadline,setArrivalDeadline]=useState(''), [followArrival,setFollowArrival]=useState(false);
  const [sourceLabels,setSourceLabels]=useState<Record<string,string>>({});
  const [sourceChoice,setSourceChoice]=useState(''),[sourceResult,setSourceResult]=useState<{key:string;data:Awaited<ReturnType<typeof guestFollowUpChoices>>}|null>(null),[sourceError,setSourceError]=useState(false);
  const [cameraId,setCameraId]=useState(''),[cameraChanges,setCameraChanges]=useState<Record<string,string>>({});
  const [denied, setDenied] = useState(false);
  const active = useRef(0), pending = useRef<Attempt | null>(null), mutation = useRef<AbortController | null>(null), sourceRead=useRef<AbortController|null>(null);
  useEffect(() => {
    const controller = new AbortController(), generation = ++active.current;
    setAreas(null); setAreaId(''); setCameraId(''); setCameraChanges({}); setSourceLabels({}); setVisits(null); setIdentities(null); setGuestName(''); setGuestPhone(''); setPageCursors([]); setDenied(false); setMessage(''); pending.current = null;
    void guestAreas(scope, siteId, controller.signal).then(value => { if (!controller.signal.aborted && generation === active.current) setAreas(value); })
      .catch(error => { if (!controller.signal.aborted && generation === active.current) {
        if (error instanceof ManualGuestError && [401, 403].includes(error.status)) setDenied(true);
        setMessage(t('Guest desk is unavailable.', 'مكتب الزوار غير متاح.'));
      } });
    return () => { controller.abort(); mutation.current?.abort(); sourceRead.current?.abort(); active.current++; };
  }, [scope, siteId]);
  useEffect(() => {
    const controller = new AbortController(), generation = active.current;
    setVisits(null);
    if (!areaId || denied) return () => controller.abort();
    void guestVisits(scope, tenant, siteId, areaId, controller.signal, afterId).then(value => { if (!controller.signal.aborted && generation === active.current) setVisits(value); })
      .catch(error => { if (!controller.signal.aborted && generation === active.current) {
        if (error instanceof ManualGuestError && [401, 403].includes(error.status)) { setDenied(true); setAreas(null); }
        setMessage(t('Guest visits are unavailable for this area.', 'زيارات الضيوف غير متاحة لهذه المنطقة.'));
      } });
    return () => controller.abort();
  }, [scope, tenant, siteId, areaId, refresh, denied, afterId]);
  useEffect(() => {
    const controller = new AbortController(), generation = active.current;
    setIdentities(null); setIdentitiesUnavailable(false);
    if (areaId && !denied) void guestIdentitiesV2(scope, siteId, areaId, controller.signal, afterId)
      .then(value => { if (!controller.signal.aborted && generation === active.current) setIdentities(value); })
      .catch(error => { if (!controller.signal.aborted && generation === active.current) {
        setIdentities(null);
        if (error instanceof ManualGuestError && [401, 403].includes(error.status)) {
          mutation.current?.abort(); sourceRead.current?.abort(); pending.current = null; setBusy(false);
          setDenied(true); setAreas(null); setAreaId(''); setVisits(null); setSourceLabels({});
          setMessage(t('Guest desk access is unavailable.', 'الوصول إلى مكتب الزوار غير متاح.'));
        } else setIdentitiesUnavailable(true);
      } });
    return () => controller.abort();
  }, [scope, siteId, areaId, refresh, denied, afterId]);
  const sourceKey=JSON.stringify([scope,siteId,cameraId,followArrival]);
  const sourceData=sourceResult?.key===sourceKey?sourceResult.data:null;
  useEffect(()=>{
    const controller=new AbortController();setSourceResult(null);setSourceChoice('');setSourceError(false);
    if(followArrival&&cameraId)void guestFollowUpChoices(scope,siteId,cameraId,controller.signal).then(data=>{if(!controller.signal.aborted)setSourceResult({key:sourceKey,data});}).catch(()=>{if(!controller.signal.aborted)setSourceError(true);});
    return()=>controller.abort();
  },[scope,siteId,cameraId,followArrival,sourceKey]);
  const send = async (attempt: Attempt) => {
    if (!write || busy || denied || !areaId) return;
    if (pending.current && JSON.stringify(pending.current) !== JSON.stringify(attempt)) { setMessage(t('Retry or cancel the pending action first.', 'أعد المحاولة أو ألغِ الإجراء المعلق أولاً.')); return; }
    pending.current = attempt; const controller = new AbortController(), generation = active.current; mutation.current = controller;
    setBusy(true); setMessage('');
    try {
      const result = attempt.kind === 'create' ? await createGuest(scope, attempt.body, controller.signal)
        : attempt.kind === 'create-v2' ? await createGuestV2(scope, attempt.body, controller.signal)
        : attempt.kind === 'arrive-v2' ? await arriveGuestV2(scope, attempt.body, controller.signal)
        : await transitionGuest(scope, attempt.body, controller.signal);
      if (generation !== active.current || controller.signal.aborted) return;
      pending.current = null; setPageCursors([]); setRefresh(value => value + 1);
      if (attempt.kind === 'create-v2') { setGuestName(''); setGuestPhone(''); }
      setMessage(t(`Staff action recorded. Desk reference: ${result.id}`, `تم تسجيل إجراء الموظف. مرجع المكتب: ${result.id}`));
    } catch (error) {
      if (controller.signal.aborted || generation !== active.current) return;
      if (error instanceof ManualGuestError && [401, 403].includes(error.status)) { setDenied(true); setAreas(null); setVisits(null); pending.current = null; }
      else if (error instanceof ManualGuestError && error.status === 409) { pending.current = null; setRefresh(value => value + 1); }
      setMessage(error instanceof ManualGuestError && error.status === 409
        ? t('The visit changed or this reference already exists. Refresh and review.', 'تغيرت الزيارة أو المرجع مستخدم. حدّث وراجع.')
        : error instanceof ManualGuestError && [401, 403].includes(error.status)
          ? t('Guest desk access is unavailable.', 'الوصول إلى مكتب الزوار غير متاح.')
          : error instanceof ManualGuestError && error.status === 503
            ? t('Guest desk is unavailable. Retry or cancel the pending action.', 'مكتب الزوار غير متاح. أعد المحاولة أو ألغِ الإجراء المعلق.')
            : t('Could not confirm the action. Retry safely or cancel.', 'تعذر تأكيد الإجراء. أعد المحاولة أو ألغِه.'));
    } finally { if (generation === active.current) { mutation.current = null; setBusy(false); } }
  };
  const showSource=async(visit:Visit)=>{
    sourceRead.current?.abort();setSourceLabels(previous=>{const next={...previous};delete next[visit.id];return next;});const controller=new AbortController(),generation=active.current;sourceRead.current=controller;
    try{const result=await guestFollowUpLabel(scope,siteId,areaId,visit.id,controller.signal);if(!controller.signal.aborted&&generation===active.current)setSourceLabels(previous=>({...previous,[visit.id]:result.label}));}
    catch{if(!controller.signal.aborted&&generation===active.current)setSourceLabels(previous=>({...previous,[visit.id]:t('Response source unavailable','مصدر الاستجابة غير متاح')}));}
  };
  const start = () => {
    const startMs = Date.parse(from), endMs = Date.parse(until);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs - startMs > 366 * 86400000) {
      setMessage(t('Choose a valid expected time window.', 'اختر فترة متوقعة صحيحة.')); return;
    }
    const deadlineMs = Date.parse(arrivalDeadline);
    if (followArrival && (!areas?.arrivalFollowUpAvailable || !cameraId || !Number.isFinite(deadlineMs) || deadlineMs <= Date.now())) { setMessage(t('Choose a camera and a future arrival deadline.', 'اختر كاميرا وموعد وصول مستقبلياً.')); return; }
    const selectedSource=sourceData?.items.find(item=>JSON.stringify(item.binding)===sourceChoice);
    if(followArrival&&sourceChoice&&!selectedSource){setMessage(t('Choose a current response source.', 'اختر مصدر استجابة حالياً.'));return;}
    const body: ManualGuestCreateBody = { siteId, areaId, expectedVersion: 0, commandId: crypto.randomUUID(),
      visitRef: `v_${crypto.randomUUID().replace(/-/g, '')}`, hostRef: null, expectedFrom: new Date(startMs).toISOString(), expectedUntil: new Date(endMs).toISOString(), ...(cameraId?{cameraRegistryId:cameraId}:{}), ...(followArrival?{arrivalFollowUp:{deadlineAt:new Date(deadlineMs).toISOString(),...(selectedSource?{binding:selectedSource.binding}:{})}}:{}) };
    void send({ kind: 'create', body });
  };
  const action = (visit: Visit, operation: ManualGuestTransitionBody['action']) => void send({ kind: 'transition', body: {
    siteId, areaId, visitId: visit.id, expectedVersion: visit.version, action: operation, commandId: crypto.randomUUID() } });
  const area=areas?.choices.find(item=>item.areaId===areaId),cameras=area?.cameras??[];
  const startNamed = () => {
    const startMs = Date.parse(from), endMs = Date.parse(until);
    if (!guestName.trim() || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs - startMs > 366 * 86400000) {
      setMessage(t('Enter a guest name and valid expected time window.', 'أدخل اسم الضيف وفترة متوقعة صحيحة.')); return;
    }
    void send({ kind: 'create-v2', body: { siteId, areaId, commandId: crypto.randomUUID(), visitRef: `v_${crypto.randomUUID().replace(/-/g, '')}`,
      expectedFrom: new Date(startMs).toISOString(), expectedUntil: new Date(endMs).toISOString(), hostMode: 'current_staff',
      particulars: { displayName: guestName.trim(), ...(guestPhone.trim() ? { phone: guestPhone.trim() } : {}) } } });
  };
  return <section aria-label={t('Guest desk', 'مكتب الزوار')}>
    <h2>{t('Guest desk', 'مكتب الزوار')}</h2><p>{t('Manual staff-confirmed visits. New visits have no assigned host.', 'زيارات يثبتها الموظف يدوياً. الزيارات الجديدة بلا مضيف محدد.')}</p>
    {message && <p role="status">{message}</p>}
    {identitiesUnavailable && <p role="status">{t('Guest identity details are unavailable or require policy configuration.', 'تفاصيل هوية الضيف غير متاحة أو تتطلب إعداد السياسة.')} <button type="button" disabled={busy || Boolean(pending.current)} onClick={() => setRefresh(value => value + 1)}>{t('Retry guest details', 'إعادة محاولة تفاصيل الضيف')}</button></p>}
    {areas?.hasMore && <p>{t('More areas exist. Select a narrower site; this list is incomplete.', 'توجد مناطق أخرى. اختر موقعاً أضيق؛ القائمة غير مكتملة.')}</p>}
    {areas && <label>{t('Area', 'المنطقة')} <select value={areaId} disabled={busy || Boolean(pending.current)} onChange={event => {
      mutation.current?.abort(); pending.current = null; setVisits(null); setMessage(''); setCameraId('');setCameraChanges({});sourceRead.current?.abort();setSourceLabels({}); setPageCursors([]); setAreaId(event.target.value);
    }}><option value="">{t('Select area', 'اختر منطقة')}</option>{areas.choices.map(item => <option key={item.areaId} value={item.areaId}>{item.label}</option>)}</select></label>}
    {areaId && write && <fieldset disabled={busy || Boolean(pending.current)}><legend>{t('Expected guest', 'ضيف متوقع')}</legend>
      <p>{t('Host not assigned. Times use this device’s time zone.', 'لم يُحدد مضيف. الأوقات حسب المنطقة الزمنية للجهاز.')}</p>
      {areas?.cameraChoicesAvailable&&areas.cameraBindingAvailable?<label>{t('Camera (optional)', 'الكاميرا (اختياري)')} <select value={cameraId} onChange={event=>setCameraId(event.target.value)}><option value="">{t('No camera selected','لم تُحدد كاميرا')}</option>{cameras.map(camera=><option key={camera.registryId} value={camera.registryId} disabled={!camera.writable}>{camera.label}</option>)}</select></label>:<p>{t('Camera binding is unavailable.','ربط الكاميرا غير متاح.')}</p>}
      {areas?.arrivalFollowUpAvailable && <><label><input type="checkbox" checked={followArrival} onChange={event=>setFollowArrival(event.target.checked)} /> {t('Follow up if arrival is missed', 'متابعة عدم الوصول')}</label>{followArrival && <><label>{t('Arrival deadline', 'موعد الوصول')} <input type="datetime-local" value={arrivalDeadline} onChange={event=>setArrivalDeadline(event.target.value)} /></label>
        {cameraId && <><label>{t('Response source (optional)', 'مصدر الاستجابة (اختياري)')} <select value={sourceChoice} disabled={!sourceData?.available} onChange={event=>setSourceChoice(event.target.value)}><option value="">{t('Staff follow-up only','متابعة الموظف فقط')}</option>{sourceData?.items.map(item=><option key={JSON.stringify(item.binding)} value={JSON.stringify(item.binding)}>{item.label}</option>)}</select></label>
        {(sourceError||sourceData&&!sourceData.available) && <p>{t('Response source choices are unavailable; staff follow-up remains available.','مصادر الاستجابة غير متاحة؛ تبقى متابعة الموظف متاحة.')}</p>}
        {sourceData?.limited && <p>{t('More response sources exist; narrow the configuration.','توجد مصادر استجابة أخرى.')}</p>}</>}</>}</>}
      <label>{t('Expected from', 'متوقع من')} <input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label>{t('Expected until', 'متوقع حتى')} <input type="datetime-local" value={until} onChange={event => setUntil(event.target.value)} /></label>
      <button type="button" onClick={start}>{t('Record expected guest', 'تسجيل ضيف متوقع')}</button></fieldset>}
    {areaId && write && <fieldset disabled={busy || Boolean(pending.current)}><legend>{t('Guest with staff host', 'ضيف مع مضيف من الموظفين')}</legend>
      <p>{t('You are the host. Guest details require the configured guest identity policy. Retention changes apply to new visits; existing details retain their original expiry.', 'أنت المضيف. تتطلب بيانات الضيف إعداد سياسة الهوية. تنطبق تغييرات الاحتفاظ على الزيارات الجديدة وتبقى مدة الزيارات السابقة كما هي.')}</p>
      <label>{t('Guest name', 'اسم الضيف')} <input maxLength={120} value={guestName} onChange={event => setGuestName(event.target.value)} /></label>
      <label>{t('Phone (if permitted)', 'الهاتف (إذا كان مسموحاً)')} <input maxLength={40} value={guestPhone} onChange={event => setGuestPhone(event.target.value)} /></label>
      <button type="button" onClick={startNamed}>{t('Record guest with staff host', 'تسجيل ضيف مع مضيف')}</button></fieldset>}
    {pending.current && !busy && <div><button type="button" onClick={() => { if (pending.current) void send(pending.current); }}>{t('Retry pending action', 'إعادة محاولة الإجراء')}</button>
      <button type="button" onClick={() => { pending.current = null; setFrom(''); setUntil(''); setGuestName(''); setGuestPhone(''); setRefresh(value => value + 1);
        setMessage(t('The action may have been recorded. Check the refreshed list before trying again.', 'ربما تم تسجيل الإجراء. تحقق من القائمة المحدّثة قبل المحاولة مجدداً.')); }}>{t('Cancel retry', 'إلغاء إعادة المحاولة')}</button></div>}
    {visits && <><p>{t('Current view; changes may appear after refresh.', 'العرض الحالي؛ قد تظهر التغييرات بعد التحديث.')}</p>
      {pageCursors.length > 0 && <button type="button" disabled={busy || Boolean(pending.current)} onClick={() => setPageCursors(previous => previous.slice(0, -1))}>{t('Previous page', 'الصفحة السابقة')}</button>}
      {visits.length === 100 && <button type="button" disabled={busy || Boolean(pending.current)} onClick={() => setPageCursors(previous => [...previous, visits[visits.length - 1].id])}>{t('Next page', 'الصفحة التالية')}</button>}
      {visits.length === 0 && <p>{t('No visits in this area.', 'لا توجد زيارات في هذه المنطقة.')}</p>}
      <ul>{visits.map(visit => <li key={visit.id}><strong>{t('Desk reference', 'مرجع المكتب')}: {visit.id}</strong>
        {identities?.filter(item => item.visitId === visit.id).map(item => <span key={item.visitId}> {' · '}{item.particulars ? [item.particulars.displayName, item.particulars.phone].filter(Boolean).join(' · ') : t('Identity details unavailable under the current policy or retention.', 'تفاصيل الهوية غير متاحة بموجب السياسة أو مدة الاحتفاظ الحالية.')}{item.hostLabel ? ` · ${t('Host', 'المضيف')}: ${item.hostLabel}` : ''}
          {item.retentionUntil && <> {' · '}{t('Original identity expiry', 'انتهاء مدة الهوية الأصلية')}: {new Date(item.retentionUntil).toLocaleString()}</>}
          {item.packagePresentAtArrival !== undefined && <> {' · '}{item.packagePresentAtArrival ? t('Package present on arrival', 'كان يحمل طرداً عند الوصول') : t('No package recorded on arrival', 'لم يحمل طرداً عند الوصول')}</>}
          {' · '}{t('Staff-confirmed history', 'سجل مؤكد من الموظفين')}: {item.timeline.map(entry => `${entry.action} ${new Date(entry.at).toLocaleString()}`).join(', ')}
          {Date.parse(item.expectedUntil) < Date.now() && (item.state === 'expected' || item.state === 'arrived') && <span> · {t('Expected window ended.', 'انتهت الفترة المتوقعة.')}</span>}
          {Date.parse(item.expectedUntil) < Date.now() && item.state === 'admitted' && <span> · {t('Expected window ended; departure has not been recorded.', 'انتهت الفترة المتوقعة ولم تُسجل المغادرة.')}</span>}</span>)}
        {' · '}{t(({ expected: 'Expected', arrived: 'Arrived', admitted: 'Admitted', denied: 'Denied', departed: 'Departed' })[visit.state],
          ({ expected: 'متوقع', arrived: 'وصل', admitted: 'تم السماح', denied: 'مرفوض', departed: 'غادر' })[visit.state])}
        {visit.cameraRegistryId&&<> {' · '}{t('Camera','الكاميرا')}: {cameras.find(camera=>camera.registryId===visit.cameraRegistryId)?.label??t('Unavailable','غير متاح')}</>}
        {' · '}{new Date(visit.expectedFrom).toLocaleString()} – {new Date(visit.expectedUntil).toLocaleString()}
        {visit.arrivalFollowUp && <> {' · '}{t('Arrival follow-up', 'متابعة الوصول')}: {t(({pending:'Pending',fulfilled:'Fulfilled',missed:'Missed'})[visit.arrivalFollowUp.status],({pending:'معلق',fulfilled:'مكتمل',missed:'فائت'})[visit.arrivalFollowUp.status])} ({new Date(visit.arrivalFollowUp.deadlineAt).toLocaleString()})</>}
        {visit.arrivalFollowUp?.responseSourceConfigured && <> {' · '}{t('Response source configured','تم إعداد مصدر الاستجابة')}{write && <button type="button" onClick={()=>void showSource(visit)}>{t('Show response source','عرض مصدر الاستجابة')}</button>}{sourceLabels[visit.id]&&<span> {sourceLabels[visit.id]}</span>}</>}
        {write&&visit.state==='expected'&&!visit.arrivalFollowUp&&areas?.cameraChoicesAvailable&&areas.cameraBindingAvailable&&<span> <label>{t('Change camera','تغيير الكاميرا')} <select value={cameraChanges[visit.id]??''} disabled={busy||Boolean(pending.current)} onChange={event=>setCameraChanges(previous=>({...previous,[visit.id]:event.target.value}))}><option value="">{t('Select camera','اختر كاميرا')}</option>{cameras.map(camera=><option key={camera.registryId} value={camera.registryId} disabled={!camera.writable}>{camera.label}</option>)}</select></label>
          <button type="button" disabled={busy||Boolean(pending.current)||!cameraChanges[visit.id]} onClick={()=>void send({kind:'transition',body:{siteId,areaId,visitId:visit.id,expectedVersion:visit.version,action:'bind_camera',cameraRegistryId:cameraChanges[visit.id],commandId:crypto.randomUUID()}})}>{t('Save camera','حفظ الكاميرا')}</button></span>}
        {write && visit.state === 'expected' && identities?.some(item => item.visitId === visit.id) && [true,false].map(packagePresent =>
          <button key={String(packagePresent)} type="button" disabled={busy || Boolean(pending.current)} onClick={() => void send({kind:'arrive-v2',body:{siteId,areaId,visitId:visit.id,expectedVersion:visit.version,commandId:crypto.randomUUID(),packagePresent}})}>{packagePresent ? t('Record arrival with package','تسجيل الوصول مع طرد') : t('Record arrival without package','تسجيل الوصول بدون طرد')}</button>)}
        {write && <span>{(visit.state === 'expected' ? identities && !identities.some(item => item.visitId === visit.id) ? ['arrive'] : [] : visit.state === 'arrived' ? ['admit', 'deny'] : visit.state === 'admitted' ? ['depart'] : []).map(operation =>
          <button key={operation} type="button" disabled={busy || Boolean(pending.current)} onClick={() => action(visit, operation as ManualGuestTransitionBody['action'])}>
            {({ arrive: t('Record arrival', 'تسجيل الوصول'), admit: t('Admit', 'السماح'), deny: t('Deny', 'رفض'), depart: t('Record departure', 'تسجيل المغادرة') } as Record<string, string>)[operation]}</button>)}</span>}</li>)}</ul></>}
  </section>;
}
