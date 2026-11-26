'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { useSession } from 'next-auth/react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess } from '@/lib/access-control';
import { listPolicies, listPolicyCameras, readPolicy, readPolicyCatalog, type ResponsePolicyCatalog } from '@/components/alerts/response-policy/response-policy-client';
import { describeCameraPolicy, describeCameraV2Policy } from '@/components/alerts/response-policy/response-policy-camera-workspace';
import { SupervisionLive } from './supervision-live';
import { listConfigurations, readConfiguration, listRoles, listWorkflows, saveConfiguration, saveWorkflow, type Configuration, type SupervisionPage, type WorkflowPage, type WorkflowSave } from './supervision-client';

type Cameras = Awaited<ReturnType<typeof listPolicyCameras>>['data'];
type Policies = Awaited<ReturnType<typeof listPolicies>>['data'];
type Roles = Awaited<ReturnType<typeof listRoles>>['data'];
function describePolicy(catalog: ResponsePolicyCatalog, policy: Policies['policies'][number]) {
  return policy.schemaVersion === 'responsePolicyV2' ? describeCameraV2Policy(catalog, policy) : describeCameraPolicy(catalog, policy);
}
const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'] as const;
const supervisorActions = new Set(['assign', 'verify', 'reopen']);
export function SupervisionWorkspace() {
  const scope = useAuthenticatedScope(); const { data: session, status } = useSession(); const tenantId = status === 'authenticated' ? session?.tenant?.trim() : undefined; const { access, loading, error } = useEffectiveAccess(); const site = useGlobalSiteScope(); const ar = useLocale().startsWith('ar');
  const allowed = Boolean(scope && tenantId && !loading && !error && site.ready && hasAccess(access, { all: ['topology.supervision.read'] }));
  const editor = allowed && hasAccess(access, { all: ['alerts.response_policies.read', 'operations.rules.write'] }) && access?.roles?.includes('admin');
  const configure = editor && hasAccess(access, { all: ['topology.supervision.configure'] });
  if (!scope || !tenantId || !allowed) return <p role="status">{ar ? 'إعدادات الإشراف غير متاحة لصلاحياتك الحالية.' : 'Supervision configuration is unavailable for your current access.'}</p>;
  const key = JSON.stringify([scope, tenantId, site.siteId, access, loading, Boolean(error)]);
  return editor ? <Workspace key={key} scope={scope} tenantId={tenantId} siteId={site.siteId} configure={Boolean(configure)} ar={ar} /> : <StaffWorkspace key={key} scope={scope} siteId={site.siteId} ar={ar} />;
}
function StaffWorkspace({ scope, siteId, ar }: { scope: string; siteId: string; ar: boolean }) {
  const [cursor, setCursor] = useState<string>(); const [page, setPage] = useState<SupervisionPage>();
  const [opened, setOpened] = useState<SupervisionPage['items'][number]>(); const [error, setError] = useState(false);
  const request = useRef<AbortController>();
  useEffect(() => { const controller = new AbortController(); setPage(undefined); setOpened(undefined); setError(false);
    listConfigurations(scope, cursor, controller.signal).then(value => { if (!controller.signal.aborted) setPage(value); }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); request.current?.abort(); };
  }, [scope, cursor]);
  async function open(item: SupervisionPage['items'][number]) {
    request.current?.abort(); const controller = new AbortController(); request.current = controller; setOpened(undefined); setError(false);
    try { const value = await readConfiguration(scope, item.configuration.configId, controller.signal);
      if (!controller.signal.aborted && value.configuration.configId === item.configuration.configId && value.configuration.siteId === item.configuration.siteId && (siteId === 'all' || value.configuration.siteId === siteId)) setOpened(value);
      else if (!controller.signal.aborted) setError(true);
    } catch { if (!controller.signal.aborted) setError(true); }
  }
  return <section aria-label={ar ? 'الإشراف' : 'Supervision'}><h2>{ar ? 'الإشراف' : 'Supervision'}</h2>
    <p>{ar ? 'المراجع والتفعيل غير متحقق منهما.' : 'Configuration references and activation are unverified.'}</p>
    {error && <p role="alert">{ar ? 'الإشراف غير متاح.' : 'Supervision is unavailable.'}</p>}
    {!page && !error && <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading supervision…'}</p>}
    <ul>{page?.items.filter(item => siteId === 'all' || item.configuration.siteId === siteId).map((item, i) => <li key={item.configuration.configId}>{item.configuration.name} ({i + 1}) <button onClick={() => void open(item)}>{ar ? 'فتح' : 'Open'}</button></li>)}</ul>
    {page?.nextCursor && <button onClick={() => setCursor(page.nextCursor ?? undefined)}>{ar ? 'المزيد من الإعدادات' : 'More configurations'}</button>}
    {opened && <SupervisionLive key={JSON.stringify([scope, siteId, opened.configuration.configId, opened.revision])} cameraIds={opened.configuration.cameras.map(camera => camera.registryId)} siteId={opened.configuration.siteId} />}
  </section>;
}
function Workspace({ scope, tenantId, siteId, configure, ar }: { scope: string; tenantId: string; siteId: string; configure: boolean; ar: boolean }) {
  const [cameraCursor, setCameraCursor] = useState<string>(); const [workflowCursor, setWorkflowCursor] = useState<string>(); const [configCursor, setConfigCursor] = useState<string>();
  const [cameras, setCameras] = useState<Cameras>(); const [workflows, setWorkflows] = useState<WorkflowPage>(); const [configs, setConfigs] = useState<SupervisionPage>(); const [policies, setPolicies] = useState<Policies>(); const [roles, setRoles] = useState<Roles>();
  const [cameraId, setCameraId] = useState(''); const [catalog, setCatalog] = useState<ResponsePolicyCatalog>(); const [drawing, setDrawing] = useState(''); const [policyId, setPolicyId] = useState(''); const [workflowId, setWorkflowId] = useState('');
  const [opened, setOpened] = useState<SupervisionPage['items'][number]>(); const [opening, setOpening] = useState(false);
  const [name, setName] = useState(''); const [workflowName, setWorkflowName] = useState(''); const [roleId, setRoleId] = useState(''); const [supervisorRoleId, setSupervisorRoleId] = useState(''); const [minutes, setMinutes] = useState('5');
  const [acceptanceMinutes, setAcceptanceMinutes] = useState(''); const [reminderMinutes, setReminderMinutes] = useState('');
  const ticketingTrial = tenantId === 'rameez-supermarket';
  const [closureMode, setClosureMode] = useState<'legacy' | 'resolve' | 'verify'>('legacy');
  const ticketingClosure = ticketingTrial && closureMode !== 'legacy' ? { verificationRequired: closureMode === 'verify' } : undefined;
  const missingClaimDeadline = Boolean(ticketingClosure && !acceptanceMinutes.trim());
  const activeRoles = roles?.filter(role => role.status === 'active') ?? [];
  const staffRole = activeRoles.find(role => role.id === roleId);
  const supervisorRole = ticketingClosure ? activeRoles.find(role => role.id === supervisorRoleId && role.id !== roleId) : staffRole;
  const missingTicketingRoles = Boolean(ticketingClosure && (!staffRole || !supervisorRole));
  const [refresh, setRefresh] = useState(0); const [error, setError] = useState(false); const [busy, setBusy] = useState(false); const [loadingPolicies, setLoadingPolicies] = useState(false);
  const pending = useRef<{ kind: 'workflow'; body: WorkflowSave } | { kind: 'configuration'; body: { configuration: Configuration; expectedRevision: number; commandId: string } }>();
  const live = useRef(true); const request = useRef<AbortController>(); const policyRequest = useRef<AbortController>(); const openRequest = useRef<AbortController>();
  useEffect(() => { live.current = true; return () => { live.current = false; request.current?.abort(); policyRequest.current?.abort(); openRequest.current?.abort(); }; }, []);
  useEffect(() => {
    const controller = new AbortController(); policyRequest.current?.abort(); setLoadingPolicies(false); setError(false); setCameras(undefined); setWorkflows(undefined); setConfigs(undefined); setPolicies(undefined); setRoles(undefined);
    Promise.all([listPolicyCameras(scope, cameraCursor ?? null, controller.signal, siteId), listWorkflows(scope, workflowCursor, controller.signal), listConfigurations(scope, configCursor, controller.signal), listPolicies(scope, controller.signal), listRoles(scope, controller.signal)])
      .then(([c, w, s, p, r]) => { if (!controller.signal.aborted) { setCameras(c.data); setWorkflows(w); setConfigs(s); setPolicies(p.data); setRoles(r.data); } })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [scope, siteId, cameraCursor, workflowCursor, configCursor, refresh]);
  async function morePolicies() {
    if (!policies?.nextCursor || busy || loadingPolicies || pending.current) return;
    const cursor = policies.nextCursor; const controller = new AbortController(); policyRequest.current = controller; setLoadingPolicies(true); setError(false);
    try {
      const page = await listPolicies(scope, controller.signal, cursor);
      if (!live.current || controller.signal.aborted) return;
      setPolicies(previous => {
        if (!previous || previous.nextCursor !== cursor) return previous;
        const ids = new Set(previous.policies.map(policy => policy.policyId));
        return { policies: [...previous.policies, ...page.data.policies.filter(policy => !ids.has(policy.policyId))], nextCursor: page.data.nextCursor };
      });
    } catch { if (live.current && !controller.signal.aborted) setError(true); }
    finally { if (live.current && !controller.signal.aborted) setLoadingPolicies(false); }
  }
  const eligible = cameras?.items.filter(item => siteId === 'all' || item.siteId === siteId) ?? [];
  const selectedCamera = eligible.find(item => item.registryId === cameraId);
  useEffect(() => {
    const controller = new AbortController(); setCatalog(undefined); setDrawing(''); setPolicyId(''); setWorkflowId('');
    if (selectedCamera) readPolicyCatalog(scope, selectedCamera.registryId, controller.signal).then(value => {
      if (!controller.signal.aborted && value.data.camera.registryId === selectedCamera.registryId && value.data.camera.siteId === selectedCamera.siteId) setCatalog(value.data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [scope, selectedCamera?.registryId, selectedCamera?.siteId]);
  const matchingDrawings = catalog?.drawings.filter(item => item.geometryRevisionId === drawing) ?? [];
  const chosenDrawing = matchingDrawings.length === 1 ? matchingDrawings[0] : undefined;
  const choices = catalog && chosenDrawing ? (policies?.policies ?? []).flatMap(policy => {
    const description = describePolicy(catalog, policy);
    return policy.tenantId === tenantId && description && policy.location.kind === 'drawing' && policy.location.revision === chosenDrawing.geometryRevisionId ? [{ id: policy.policyId, label: description.label }] : [];
  }) : [];
  const eligibleWorkflows = workflows?.items.filter(item => selectedCamera && item.cameraIds.includes(selectedCamera.registryId)) ?? [];
  const viewingMulti = Boolean(opened && opened.configuration.cameras.length > 1);
  const canSave = Boolean(!opening && !viewingMulti && configure && selectedCamera && chosenDrawing && choices.some(item => item.id === policyId) && eligibleWorkflows.some(item => item.workflowId === workflowId) && name.trim());
  async function openConfiguration(item: SupervisionPage['items'][number]) {
    openRequest.current?.abort(); const controller = new AbortController(); openRequest.current = controller; setOpened(undefined); setOpening(true); setError(false);
    try {
      const value = await readConfiguration(scope, item.configuration.configId, controller.signal);
      if (!live.current || controller.signal.aborted) return;
      if (value.configuration.configId !== item.configuration.configId || value.configuration.siteId !== item.configuration.siteId || (siteId !== 'all' && value.configuration.siteId !== siteId)) { setError(true); return; }
      setOpened(value); setCameraId(value.configuration.cameras.length === 1 ? value.configuration.cameras[0].registryId : '');
    } catch { if (live.current && !controller.signal.aborted) setError(true); }
    finally { if (live.current && !controller.signal.aborted) setOpening(false); }
  }
  useEffect(() => {
    if (!opened || !catalog || !selectedCamera || !workflows || !policies) return;
    const value = opened.configuration;
    const drawings = catalog.drawings.filter(item => item.geometryRevisionId === value.cameras[0]?.geometryRevisionId);
    const policy = policies.policies.find(item => item.policyId === value.policyId);
    if (value.cameras.length !== 1 || value.siteId !== selectedCamera.siteId || value.cameras[0].registryId !== selectedCamera.registryId || drawings.length !== 1 || !policy || policy.tenantId !== tenantId || !describePolicy(catalog, policy) || policy.location.kind !== 'drawing' || policy.location.revision !== drawings[0].geometryRevisionId || !workflows.items.some(item => item.workflowId === value.workflowId && item.cameraIds.includes(selectedCamera.registryId))) return;
    setDrawing(drawings[0].geometryRevisionId); setPolicyId(value.policyId); setWorkflowId(value.workflowId); setName(value.name);
  }, [opened, catalog, selectedCamera, workflows, policies]);
  async function send(attempt: NonNullable<typeof pending.current>) {
    if (busy || !configure || !selectedCamera || ((opening || viewingMulti) && attempt.kind === 'configuration') || (pending.current && JSON.stringify(pending.current) !== JSON.stringify(attempt))) return;
    pending.current = attempt; setBusy(true); setError(false); const controller = new AbortController(); request.current = controller;
    try {
      const freshCameras = await listPolicyCameras(scope, cameraCursor ?? null, controller.signal, siteId);
      if (!live.current || controller.signal.aborted || !freshCameras.data.items.some(
        item => item.registryId === selectedCamera.registryId && item.siteId === selectedCamera.siteId,
      )) throw new Error('Selection unavailable');
      if (attempt.kind === 'configuration') {
        const body = attempt.body;
        const [freshCatalog, freshWorkflows, freshPolicy] = await Promise.all([
          readPolicyCatalog(scope, selectedCamera.registryId, controller.signal),
          listWorkflows(scope, workflowCursor, controller.signal),
          readPolicy(scope, body.configuration.policyId, undefined, controller.signal),
        ]);
        if (freshCatalog.data.camera.registryId !== selectedCamera.registryId ||
          freshCatalog.data.camera.siteId !== selectedCamera.siteId) throw new Error('Selection unavailable');
        const matches = freshCatalog.data.drawings.filter(item => item.geometryRevisionId === body.configuration.cameras[0].geometryRevisionId);
        const policy = freshPolicy.data;
        if (!live.current || controller.signal.aborted || matches.length !== 1 || !policy || policy.policyId !== body.configuration.policyId || policy.tenantId !== tenantId || !describePolicy(freshCatalog.data, policy) || policy.location.kind !== 'drawing' || policy.location.revision !== matches[0].geometryRevisionId || !freshWorkflows.items.some(item => item.workflowId === body.configuration.workflowId && item.cameraIds.includes(selectedCamera.registryId))) throw new Error('Selection unavailable');
        const result = await saveConfiguration(scope, body, controller.signal);
        if (JSON.stringify(result.configuration) !== JSON.stringify(body.configuration) || result.revision !== body.expectedRevision + 1) throw new Error('Result unavailable');
      } else {
        const freshRoles = await listRoles(scope, controller.signal);
        const { escalationRoleId, transitionRoles } = attempt.body.policy;
        const roleIds = new Set([escalationRoleId, ...Object.values(transitionRoles).flat()]);
        if (!live.current || controller.signal.aborted || [...roleIds].some(id => !freshRoles.data.some(role => role.id === id && role.status === 'active'))) throw new Error('Selection unavailable');
        await saveWorkflow(scope, attempt.body, controller.signal);
      }
      if (live.current && !controller.signal.aborted) { pending.current = undefined; setRefresh(value => value + 1); }
    } catch { if (live.current && !controller.signal.aborted) setError(true); } finally { if (live.current && !controller.signal.aborted) setBusy(false); }
  }
  function createWorkflow() {
    if (pending.current?.kind === 'workflow') { void send(pending.current); return; }
    const duration = Number(minutes) * 60000;
    const acceptanceDueMs = acceptanceMinutes.trim() ? Number(acceptanceMinutes) * 60000 : undefined, reminderMs = reminderMinutes.trim() ? Number(reminderMinutes) * 60000 : undefined;
    if (!selectedCamera || !staffRole || !supervisorRole || !workflowName.trim() || missingClaimDeadline || !Number.isSafeInteger(duration) || duration < 60000 || duration > 31536000000 ||
      [acceptanceDueMs, reminderMs].some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 60000 || value > 86400000)) || reminderMs !== undefined && acceptanceDueMs === undefined) return;
    const body = { workflowId: crypto.randomUUID(), name: workflowName.trim(), cameraIds: [selectedCamera.registryId], commandId: crypto.randomUUID(), expectedRevision: null,
      ...(ticketingClosure ? { ticketingClosure } : {}),
      policy: { revision: crypto.randomUUID(), attendanceDueMs: duration, ...(acceptanceDueMs === undefined ? {} : { acceptanceDueMs }), ...(reminderMs === undefined ? {} : { reminderMs }), escalationRoleId: supervisorRole.id, transitionRoles: Object.fromEntries(actions.map(action => [action, [supervisorActions.has(action) ? supervisorRole.id : staffRole.id]])), evidenceKinds: Object.fromEntries(actions.map(action => [action, action === 'resolve' || action === 'verify' ? ['recordingId'] : []])) } };
    void send({ kind: 'workflow', body: body as WorkflowSave });
  }
  function createConfig() {
    if (!canSave || !selectedCamera || !chosenDrawing) return;
    const configuration: Configuration = { configId: crypto.randomUUID(), name: name.trim(), siteId: selectedCamera.siteId, cameras: [{ registryId: selectedCamera.registryId, geometryRevisionId: chosenDrawing.geometryRevisionId }], policyId, workflowId };
    const body = pending.current?.kind === 'configuration' ? pending.current.body : { configuration, expectedRevision: 0, commandId: crypto.randomUUID() };
    void send({ kind: 'configuration', body });
  }
  return <section aria-label={ar ? 'إعدادات الإشراف' : 'Supervision configurations'}><h2>{ar ? 'إعدادات الإشراف' : 'Supervision configurations'}</h2>
    <p>{ar ? 'مسودة فقط؛ التنفيذ والتحقق من المراجع غير متاحين.' : 'Draft configuration only. Activation and referenced policy and workflow verification are unavailable.'}</p>
    {error && <p role="alert">{ar ? 'البيانات غير متاحة. أعد المحاولة بنفس الطلب.' : 'Data unavailable. Retry the same pending request.'}</p>}
    {!cameras || !workflows || !configs || !policies || !roles ? <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading authorized choices…'}</p> : <>
      <ul>{configs.items.filter(item => siteId === 'all' || item.configuration.siteId === siteId).map((item, i) => <li key={item.configuration.configId}>{item.configuration.name} ({i + 1}) — {item.cameras.some(camera => camera.geometry === 'unavailable') ? (ar ? 'الرسم غير متاح' : 'Drawing unavailable') : (ar ? 'تمت ملاحظة الرسم عند آخر قراءة' : 'Drawing observed at last read')} <button disabled={busy || Boolean(pending.current)} onClick={() => void openConfiguration(item)}>{ar ? 'فتح' : 'Open'}</button></li>)}</ul>
      {opened && opened.configuration.cameras.length > 1 && <SupervisionLive key={JSON.stringify([scope, tenantId, siteId, opened.configuration.configId, opened.revision])} cameraIds={opened.configuration.cameras.map(camera => camera.registryId)} siteId={opened.configuration.siteId} />}
      {viewingMulti && <p role="status">{ar ? 'عرض الإعداد متعدد الكاميرات للقراءة فقط.' : 'This multi-camera configuration is read-only.'}</p>}
      {opened && (!selectedCamera || !catalog || drawing !== opened.configuration.cameras[0]?.geometryRevisionId || policyId !== opened.configuration.policyId || workflowId !== opened.configuration.workflowId) && <p role="status">{ar ? 'المراجع الحالية لهذا الإعداد غير متاحة.' : 'Current references for this configuration are unavailable.'}</p>}
      {opened && opened.configuration.cameras.length === 1 && selectedCamera && catalog && drawing === opened.configuration.cameras[0]?.geometryRevisionId && policyId === opened.configuration.policyId && workflowId === opened.configuration.workflowId && <SupervisionLive key={JSON.stringify([scope, tenantId, siteId, opened.configuration.configId, selectedCamera.registryId])} cameraIds={[selectedCamera.registryId]} siteId={opened.configuration.siteId} />}
      {configs.nextCursor && <button disabled={busy || Boolean(pending.current)} onClick={() => setConfigCursor(configs.nextCursor ?? undefined)}>{ar ? 'المزيد من الإعدادات' : 'More configurations'}</button>}
      <label>{ar ? 'الكاميرا' : 'Camera'} <select value={selectedCamera?.registryId ?? ''} disabled={busy || Boolean(pending.current)} onChange={event => setCameraId(event.target.value)}><option value="">{ar ? 'اختر كاميرا' : 'Select camera'}</option>{eligible.map((item, i) => <option key={item.registryId} value={item.registryId}>{item.name} ({i + 1})</option>)}</select></label>
      {cameras.nextCursor && <button disabled={busy || Boolean(pending.current)} onClick={() => { setCameraId(''); setCameraCursor(cameras.nextCursor ?? undefined); }}>{ar ? 'المزيد من الكاميرات' : 'More cameras'}</button>}
      {selectedCamera && catalog && <fieldset disabled={busy || !configure || Boolean(pending.current)}><legend>{ar ? 'اختر الإعداد الحالي' : 'Choose current configuration'}</legend>
        <label>{ar ? 'الرسم' : 'Drawing'} <select value={drawing} onChange={event => { setDrawing(event.target.value); setPolicyId(''); }}><option value="">{ar ? 'اختر الرسم' : 'Select drawing'}</option>{catalog.drawings.map((item, i) => <option key={item.geometryRevisionId} value={item.geometryRevisionId}>{item.name} ({i + 1})</option>)}</select></label>
        <label>{ar ? 'سياسة الاستجابة' : 'Response policy'} <select value={policyId} onChange={event => setPolicyId(event.target.value)}><option value="">{ar ? 'اختر السياسة' : 'Select policy'}</option>{choices.map((item, i) => <option key={item.id} value={item.id}>{item.label} ({i + 1})</option>)}</select></label>
        <label>{ar ? 'سير العمل' : 'Workflow'} <select value={workflowId} onChange={event => setWorkflowId(event.target.value)}><option value="">{ar ? 'اختر سير العمل' : 'Select workflow'}</option>{eligibleWorkflows.map((item, i) => <option key={item.workflowId} value={item.workflowId}>{item.name} ({i + 1})</option>)}</select></label>
        <label>{ar ? 'اسم الإعداد' : 'Configuration name'} <input value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
      </fieldset>}
      {workflows.nextCursor && <button disabled={busy || Boolean(pending.current)} onClick={() => { setWorkflowId(''); setWorkflowCursor(workflows.nextCursor ?? undefined); }}>{ar ? 'المزيد من مسارات العمل' : 'More workflows'}</button>}
      {policies.nextCursor && <button disabled={busy || loadingPolicies || Boolean(pending.current)} onClick={morePolicies}>{ar ? 'المزيد من سياسات الاستجابة' : 'More response policies'}</button>}
      {selectedCamera && <fieldset disabled={busy || !configure || Boolean(pending.current)}><legend>{ar ? 'إنشاء سير عمل مسمى' : 'Create named workflow'}</legend>
        <label>{ar ? 'الاسم' : 'Name'} <input value={workflowName} maxLength={100} onChange={event => setWorkflowName(event.target.value)} /></label>
        <label>{ar ? 'دور الموظف' : 'Staff role'} <select value={roleId} onChange={event => {
          const next = event.target.value;
          setRoleId(next);
          if (next === supervisorRoleId) setSupervisorRoleId('');
        }}><option value="">{ar ? 'اختر الدور' : 'Select role'}</option>{activeRoles.map((role, i) => <option key={role.id} value={role.id}>{role.name} ({i + 1})</option>)}</select></label>
        <label>{ar ? 'موعد الحضور (دقائق)' : 'Attendance due (minutes)'} <input type="number" min="1" value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
        <label>{ar ? 'موعد القبول (دقائق، اختياري)' : 'Acceptance due (minutes, optional)'} <input type="number" min="1" max="1440" value={acceptanceMinutes} onChange={event => setAcceptanceMinutes(event.target.value)} /></label>
        <label>{ar ? 'فترة تذكير القبول (دقائق، اختياري)' : 'Acceptance reminder interval (minutes, optional)'} <input type="number" min="1" max="1440" value={reminderMinutes} onChange={event => setReminderMinutes(event.target.value)} /></label>
        {ticketingTrial && <label>{ar ? 'إغلاق التذكرة' : 'Ticket closure'}
          <select value={closureMode} onChange={event => {
            const value = event.target.value;
            if (value === 'legacy' || value === 'resolve' || value === 'verify') setClosureMode(value);
          }}>
            <option value="legacy">{ar ? 'سير العمل فقط' : 'Workflow only'}</option>
            <option value="resolve">{ar ? 'الإغلاق عند الحل' : 'Close when resolved'}</option>
            <option value="verify">{ar ? 'يتحقق شخص آخر من الحل' : 'Another person verifies resolution'}</option>
          </select>
        </label>}
        {ticketingClosure && <label>{ar ? 'دور المشرف' : 'Supervisor role'} <select value={supervisorRole?.id ?? ''} onChange={event => setSupervisorRoleId(event.target.value)}>
          <option value="">{ar ? 'اختر الدور' : 'Select role'}</option>{activeRoles.filter(role => role.id !== roleId).map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
        </select></label>}
        <p>{ticketingClosure ? (ar ? 'يقبل الموظف التذكرة ويحضرها ويحلها. يعيّن المشرف التذكرة ويتحقق من الحل ويعيد فتحها ويتولى التصعيد. يتطلب الحل والتحقق تسجيلاً.' : 'Staff accept, attend and resolve. Supervisors assign, verify, reopen and handle escalation. Resolve and verify require a recording.') :
          (ar ? 'يستخدم سير العمل الدور المحدد لجميع إجراءات المهام والتصعيد؛ يتطلب الحل والتحقق تسجيلاً.' : 'This workflow uses the selected role for every task action and escalation; resolve and verify require a recording.')}</p>
        {missingClaimDeadline && <p role="status">{ar ? 'حدد موعد القبول لاستخدام سير العمل في التذاكر.' : 'Set an acceptance deadline to use this workflow for Ticketing.'}</p>}
        {missingTicketingRoles && <p role="status">{ar ? 'اختر دورين نشطين مختلفين للموظف والمشرف.' : 'Select two distinct active roles for staff and supervision.'}</p>}
      </fieldset>}
      <button disabled={!configure || !selectedCamera || busy || (pending.current ? pending.current.kind !== 'workflow' : missingClaimDeadline || missingTicketingRoles)} onClick={createWorkflow}>{ar ? (pending.current?.kind === 'workflow' ? 'إعادة حفظ سير العمل' : 'إنشاء سير عمل') : (pending.current?.kind === 'workflow' ? 'Retry workflow save' : 'Create workflow')}</button>
      <button disabled={!canSave || busy || Boolean(pending.current && pending.current.kind !== 'configuration')} onClick={createConfig}>{ar ? (pending.current?.kind === 'configuration' ? 'إعادة حفظ الإعداد' : 'حفظ إعداد جديد') : (pending.current?.kind === 'configuration' ? 'Retry configuration save' : 'Save new configuration')}</button>
    </>}
  </section>;
}
