import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { useTranslation } from 'react-i18next';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ScopeProvider, useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { AppState, Pressable, Text } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { AlertCard } from '../../../src/redesign-v2/alerts/components/AlertCard';
import { IncidentDetailScreen } from '../../../src/redesign-v2/alerts/IncidentScreens';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { projectIncident } from '../../../src/redesign-v2/alerts/incidentProjection';
import { projectAlert } from '../../../src/redesign-v2/alerts/alertProjection';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';

const names = { camera: new Map([['camera-7', 'North Gate']]), site: new Map([['site-2', 'Warehouse']]), zone: new Map<string, string>() };
const incident = { id: 'event-7', incidentId: 'group-7', type: 'cameras_offline', summary: '  Owner original English summary  ', ruleName: 'Custom outage policy', cameraId: 'camera-7', siteId: 'site-2', severity: 'high', status: 'open', detectionCount: 93, sourceEvents: [{ id: 'event-7' }] };
const services = { sites: [], names, session: {}, onOpenAccount: jest.fn(), api: { getIncident: jest.fn(async (_session: unknown, _incidentId: string, _signal?: AbortSignal) => ({ ok: true, data: incident, meta: {} })) } };
const staffMe = () => Promise.resolve({ok:true,meta:{},data:{principalType:'user',principalIds:['user-a'],accessRevision:'a'.repeat(64),permissions:[],scopedPermissions:['alerts.alerts.read','operations.ledger.read','operations.events.review'],permissionCameraIds:{'alerts.alerts.read':['camera-7'],'operations.ledger.read':['camera-7'],'operations.events.review':['camera-7']}}});
const wrap = (node: React.ReactElement) => render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><ScopeProvider>{node}</ScopeProvider></ServicesProvider></ThemeProvider>);
it('clears a pending staff response on navigation blur and ignores its late result', async () => {
  const callbacks: Record<string, () => void> = {};
  const navigation = { isFocused: () => true, addListener: (event: string, callback: () => void) => { callbacks[event] = callback; return () => { delete callbacks[event]; }; } };
  let finish!: (value: unknown) => void;
  const staff = jest.fn((_session: unknown, _input: unknown, _signal: AbortSignal) => new Promise(resolve => { finish = resolve; }));
  const current = { ...services, activeWorkspaceId: 'tenant-a', session: { accessToken: 'test-token', tenantId: 'tenant-a', principalId: 'user-a', sessionId: 'session-a' },
    access: { accessRevision: 'a'.repeat(64), granted: [], canAcknowledge: false, canTriage: false, can: () => true }, api: { ...services.api, me: staffMe, getIncidentStaffResponse: staff } };
  const view = render(<NavigationContext.Provider value={navigation as never}><ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider></NavigationContext.Provider>);
  await act(async () => { fireEvent.press(await view.findByText('Show staff response status')); });
  expect(staff).toHaveBeenCalledTimes(1); const signal = staff.mock.calls[0][2] as AbortSignal;
  act(() => callbacks.blur()); expect(signal.aborted).toBe(true);
  await act(async () => { finish({ ok: true, meta: {}, data: { available: true, state: 'accepted', actions: [] } }); });
  act(() => callbacks.focus()); expect(view.queryByText('Task state: Accepted')).toBeNull();
  view.unmount();
});
it('clears a displayed staff snapshot on background and rechecks IAM on the next explicit read', async () => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener as (state: string) => void);
    return { remove: () => listeners.delete(listener as (state: string) => void) };
  });
  try {
    const good = await staffMe();
    const me = jest.fn().mockResolvedValueOnce(good).mockResolvedValueOnce(good).mockResolvedValue({ ok: false });
    const staff = jest.fn(async () => ({ ok: true, meta: {}, data: { available: true, state: 'accepted', actions: [] } }));
    const current = { ...services, activeWorkspaceId: 'tenant-a', session: { accessToken: 'test-token', tenantId: 'tenant-a', principalId: 'user-a', sessionId: 'session-a' },
      access: { accessRevision: 'a'.repeat(64), granted: [], canAcknowledge: false, canTriage: false, can: () => true }, api: { ...services.api, me, getIncidentStaffResponse: staff } };
    const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
    fireEvent.press(await view.findByText('Show staff response status'));
    await view.findByText('Task state: Accepted'); expect(view.getByText(/Status as of/)).toBeTruthy();
    act(() => { listeners.forEach(listener => listener('background')); });
    expect(view.queryByText('Task state: Accepted')).toBeNull();
    act(() => { listeners.forEach(listener => listener('active')); });
    expect(view.queryByText('Task state: Accepted')).toBeNull();
    fireEvent.press(view.getByText('Show staff response status'));
    await view.findByText('Staff response is unavailable.'); expect(staff).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally { subscription.mockRestore(); }
});
it('reads staff status only on explicit request and hides a late result after camera permission revocation', async () => {
  let allowed = true; let finish!: (value: unknown) => void;
  const staff = jest.fn((_session: unknown, _input: unknown, _signal: AbortSignal) => new Promise(resolve => { finish = resolve; }));
  const current = { ...services, activeWorkspaceId:'tenant-a', session: { accessToken:'test-token', tenantId:'tenant-a', principalId:'user-a', sessionId:'session-a' },
    access: { accessRevision:'a'.repeat(64), granted: [], canAcknowledge:false, canTriage:false, can: () => allowed }, api: { ...services.api, me:staffMe, getIncidentStaffResponse: staff } };
  const screen = () => <ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>;
  const view=render(screen()); await view.findByText('Cameras offline');
  expect(staff).not.toHaveBeenCalled(); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));});
  expect(staff).toHaveBeenCalledTimes(1); const signal=staff.mock.calls[0][2] as AbortSignal;
  allowed=false; view.rerender(screen()); expect(view.queryByText('Show staff response status')).toBeNull(); expect(signal.aborted).toBe(true);
  await act(async () => { finish({ok:true,meta:{},data:{available:true,state:'accepted',actions:[],assignee:'Old person'}}); });
  expect(view.queryByText(/Old person/)).toBeNull();
});
it('shows only the owner-validated staff status after the explicit read', async () => {
  const staff = jest.fn(async () => ({ok:true,meta:{},data:{available:true,state:'accepted',actions:['attend'],assignee:'Alice'}}));
  const current = { ...services, activeWorkspaceId:'tenant-a', session: { accessToken:'test-token', tenantId:'tenant-a', principalId:'user-a', sessionId:'session-a' },
    access: { accessRevision:'a'.repeat(64), granted: [], canAcknowledge:false, canTriage:false, can: () => true }, api: { ...services.api, me:staffMe, getIncidentStaffResponse: staff } };
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); expect(staff).not.toHaveBeenCalled(); fireEvent.press(await view.findByText('Show staff response status'));
  await view.findByText('Task state: Accepted'); expect(view.queryByText(/Alice/)).toBeNull();
  await act(async () => { await changeAppLanguage('ar','ar-SA'); }); expect(view.getByText('حالة المهمة: مقبولة')).toBeTruthy();
});
it('does not show a status when fresh IAM revision changes during the owner read', async () => {
  const good=await staffMe(); const me=jest.fn().mockResolvedValueOnce(good).mockResolvedValueOnce({...good,data:{...good.data,accessRevision:'b'.repeat(64)}});
  const staff=jest.fn(async()=>({ok:true,meta:{},data:{available:true,state:'accepted',actions:[]}}));
  const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me,getIncidentStaffResponse:staff}};
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); fireEvent.press(await view.findByText('Show staff response status'));
  await view.findByText('Staff response is unavailable.'); expect(view.queryByText('Task state: Accepted')).toBeNull(); expect(me).toHaveBeenCalledTimes(2);
});
it('does not offer staff response without every current camera-scoped grant', async () => {
  const staff=jest.fn(), can=jest.fn((permission:string)=>permission!=='operations.events.review'); const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can},api:{...services.api,me:staffMe,getIncidentStaffResponse:staff}};
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); await act(async()=>{}); expect(view.queryByText('Show staff response status')).toBeNull(); expect(staff).not.toHaveBeenCalled(); expect(can).toHaveBeenCalledWith('operations.events.review','camera-7');
});
it('does not query task status if fresh IAM belongs to a different actor', async () => {
  const good=await staffMe(), staff=jest.fn(), me=jest.fn(async()=>({...good,data:{...good.data,principalIds:['user-other']}}));
  const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me,getIncidentStaffResponse:staff}};
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); fireEvent.press(await view.findByText('Show staff response status')); await view.findByText('Staff response is unavailable.'); expect(staff).not.toHaveBeenCalled();
});
it('aborts a pending current-IAM read before any task request when access is revoked', async () => {
  let allowed=true, finish!: (value:unknown)=>void; const staff=jest.fn();
  const me=jest.fn((_session:unknown,_signal:AbortSignal)=>new Promise(resolve=>{finish=resolve;}));
  const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>allowed},api:{...services.api,me,getIncidentStaffResponse:staff}};
  const screen=()=> <ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>;
  const view=render(screen()); await view.findByText('Cameras offline'); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));});
  const signal=me.mock.calls[0][1]; allowed=false; view.rerender(screen()); expect(signal.aborted).toBe(true);
  await act(async()=>{finish(await staffMe());}); expect(staff).not.toHaveBeenCalled();
});
it('aborts the staff read and conceals the result when the selected site changes', async () => {
  let finish!: (value: unknown) => void;
  const staff=jest.fn((_session:unknown,_input:unknown,_signal:AbortSignal)=>new Promise(resolve => { finish=resolve; }));
  const current={...services,activeWorkspaceId:'tenant-a',sites:[{id:'different-site',name:'Other'}],session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me:staffMe,getIncidentStaffResponse:staff}};
  function ChangeSite() { const {setScope}=useScope(); return <Pressable onPress={()=>setScope({kind:'site',siteId:'different-site',siteName:'Other'})}><Text>Switch site</Text></Pressable>; }
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><ChangeSite /><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));});
  const signal=staff.mock.calls[0][2]; fireEvent.press(view.getByText('Switch site')); expect(signal.aborted).toBe(true);
  await act(async () => { finish({ok:true,meta:{},data:{available:true,state:'accepted',actions:[],assignee:'Old person'}}); });
  expect(view.queryByText(/Old person/)).toBeNull(); expect(view.queryByText('Show staff response status')).toBeNull();
});
it('does not expose a previous actor response after the session identity changes', async () => {
  let finish!: (value: unknown) => void;
  const staff=jest.fn((_session:unknown,_input:unknown,_signal:AbortSignal)=>new Promise(resolve => {finish=resolve;}));
  const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me:staffMe,getIncidentStaffResponse:staff}};
  const screen=()=> <ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>;
  const view=render(screen()); await view.findByText('Cameras offline'); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));});
  const signal=staff.mock.calls[0][2]; current.session.principalId='user-b'; current.session.sessionId='session-b'; view.rerender(screen()); expect(signal.aborted).toBe(true);
  await act(async()=>{finish({ok:true,meta:{},data:{available:true,state:'accepted',actions:[],assignee:'Prior actor'}});}); expect(view.queryByText(/Prior actor/)).toBeNull();
});
it('discards a late response across a same-session IAM revision change even if the old revision returns', async () => {
  let finish!: (value: unknown) => void;
  const staff=jest.fn((_session:unknown,_input:unknown,_signal:AbortSignal)=>new Promise(resolve => {finish=resolve;}));
  const current={...services,activeWorkspaceId:'tenant-a',session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me:staffMe,getIncidentStaffResponse:staff}};
  const screen=()=> <ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>;
  const view=render(screen()); await view.findByText('Cameras offline'); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));});
  const signal=staff.mock.calls[0][2]; current.access.accessRevision='b'.repeat(64); view.rerender(screen()); expect(signal.aborted).toBe(true);
  current.access.accessRevision='a'.repeat(64); view.rerender(screen());
  await act(async()=>{finish({ok:true,meta:{},data:{available:true,state:'accepted',actions:[],assignee:'Old revision'}});}); expect(view.queryByText(/Old revision/)).toBeNull();
});
it('discards a late response when scope changes away and back in one update', async () => {
  let finish!: (value: unknown) => void;
  const staff=jest.fn((_session:unknown,_input:unknown,_signal:AbortSignal)=>new Promise(resolve => {finish=resolve;}));
  const current={...services,activeWorkspaceId:'tenant-a',sites:[{id:'different-site',name:'Other'}],session:{accessToken:'test-token',tenantId:'tenant-a',principalId:'user-a',sessionId:'session-a'},
    access:{accessRevision:'a'.repeat(64),granted:[],canAcknowledge:false,canTriage:false,can:()=>true},api:{...services.api,me:staffMe,getIncidentStaffResponse:staff}};
  function ChangeTwice() {const {setScope}=useScope();return <Pressable onPress={()=>{setScope({kind:'site',siteId:'different-site',siteName:'Other'});setScope({kind:'all-sites'});}}><Text>Change scope twice</Text></Pressable>;}
  const view=render(<ThemeProvider scheme="dark"><ServicesProvider value={current as never}><ScopeProvider><ChangeTwice /><IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} /></ScopeProvider></ServicesProvider></ThemeProvider>);
  await view.findByText('Cameras offline'); await act(async()=>{fireEvent.press(await view.findByText('Show staff response status'));}); const signal=staff.mock.calls[0][2];
  fireEvent.press(view.getByText('Change scope twice')); expect(signal.aborted).toBe(true);
  await act(async()=>{finish({ok:true,meta:{},data:{available:true,state:'accepted',actions:[],assignee:'Old scope'}});}); expect(view.queryByText(/Old scope/)).toBeNull();
});
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });
function IncidentCard({ onPress }: { onPress: jest.Mock }) {
  const { t } = useTranslation('alerts');
  const model = projectIncident(incident, names, t)!;
  return <AlertCard alert={model.alert} incident={model} onPress={onPress} />;
}
it('switches the mounted grouped card classification while keeping original descriptions in the details', async () => {
  const onPress = jest.fn();
  const view = wrap(<IncidentCard onPress={onPress} />);
  expect(view.getByText('Cameras offline')).toBeTruthy();
  expect(view.queryByText(`Original text: ${incident.summary}`, { normalizer: text => text })).toBeNull();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  expect(view.queryByText(`النص الأصلي: ${incident.summary}`, { normalizer: text => text })).toBeNull();
  expect(view.queryByText(`النص الأصلي: ${incident.ruleName}`)).toBeNull();
  const card = view.getByRole('button', { name: /الكاميرات غير متصلة/ });
  expect(card.props.accessibilityLabel).not.toContain(incident.summary);
  expect(card.props.accessibilityLabel).toContain('North Gate');
  fireEvent.press(card);
  expect(onPress.mock.calls[0][0].id).toBe('group-7');
  expect(incident.detectionCount).toBe(93);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText('Cameras offline')).toBeTruthy();
  expect(view.queryByText(`Original text: ${incident.summary}`, { normalizer: text => text })).toBeNull();
});
it('renders real incident detail counts through EN/AR switches and opens the original constituent event', async () => {
  const onOpen = jest.fn();
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={onOpen} />);
  await view.findByText('Cameras offline', {}, { timeout: 8000 });
  expect(view.getByText('93 detections')).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  expect(view.getByText(i18n.getFixedT('ar', 'alerts')('detections', { count: 93 }))).toBeTruthy();
  expect(view.getByText(`النص الأصلي: ${incident.summary}`, { normalizer: text => text })).toBeTruthy();
  fireEvent.press(view.getByRole('button', {
    name: [
      i18n.getFixedT('ar', 'alerts')('detectionNumber', { number: new Intl.NumberFormat('ar-SA').format(1) }),
      i18n.getFixedT('ar', 'alerts')('timeUnknown'),
    ].join('. '),
  }));
  expect(onOpen).toHaveBeenCalledWith('event-7');
  expect(services.api.getIncident.mock.calls[0][1]).toBe('group-7');
  expect(incident.detectionCount).toBe(93);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText('93 detections')).toBeTruthy();
});
it('shows owner decision time and source assurance on the actual incident detail in English and Arabic', async () => {
  services.api.getIncident.mockResolvedValueOnce({ ok: true, meta: {}, data: { ...incident, id: 'group-7', policyResponses: [{
    version: 1, decisionId: 'decision-a', policyName: 'Custom pair', occurredAt: 2000, occurredAtAuthority: 'owner_decision',
    incidentIds: ['group-7'], facts: [
      { id: 'fact-a', incidentId: 'group-7', eventName: 'Custom A', sourceAt: 1000, sourceTimeAssurance: 'producer_reported_unverified' },
      { id: 'fact-b', incidentId: 'group-7', eventName: 'Custom B', sourceAt: 1100, sourceTimeAssurance: 'producer_reported_bounded' },
    ],
  }] } as typeof incident });
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} />);
  await view.findByText('Response policy: Custom pair');
  expect(view.getByText('Physical event order may be unknown.')).toBeTruthy();
  expect(view.queryByText(/^First seen:/)).toBeNull();
  expect(view.getByText(/^Decision time:/)).toBeTruthy();
  expect(view.getByText(/^Custom A · source-reported time:/)).toBeTruthy();
  expect(view.getByText('Source time accuracy is not verified; event order may be unknown.')).toBeTruthy();
  expect(view.getByText('Source time was accepted under a bounded timing contract; event order may still be unknown.')).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('سياسة الاستجابة: Custom pair')).toBeTruthy();
  expect(view.getByText('دقة وقت المصدر غير مؤكدة؛ قد يكون ترتيب الأحداث غير معروف.')).toBeTruthy();
});
it('shows owner response severity, source severity and notification outcome as separate facts', async () => {
  services.api.getIncident.mockResolvedValueOnce({ ok: true, meta: {}, data: { ...incident, policyResponse: {
    version: 1, decisionId: 'decision-severity', policyName: 'Custom response', occurredAt: 2000,
    incidentIds: ['group-7'], severity: 'medium', notification: { occasion: 'escalation', status: 'sent' },
    facts: [{ id: 'fact-a', incidentId: 'group-7', eventName: 'Custom A', sourceAt: 1000, originalSeverity: 'high' }],
  } } as typeof incident });
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} />);
  await view.findByText('Response policy: Custom response');
  expect(view.getByText('Response severity: Medium')).toBeTruthy();
  expect(view.getByText('Original source severity: High')).toBeTruthy();
  expect(view.getByText('Escalation notification: Sent')).toBeTruthy();
});
it('preserves a legacy response without asserting decision authority or time assurance', async () => {
  services.api.getIncident.mockResolvedValueOnce({ ok: true, meta: {}, data: { ...incident, id: 'group-7', policyResponse: {
    version: 1, decisionId: 'decision-old', policyName: 'Legacy', occurredAt: 2000,
    incidentIds: ['group-7'], facts: [{ id: 'fact-old', incidentId: 'group-7', eventName: 'Legacy event', sourceAt: 1000 }],
  } } as typeof incident });
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} />);
  await view.findByText('Response policy: Legacy');
  expect(view.getByText(/^Response time:/)).toBeTruthy();
  expect(view.getByText('Source time assurance was not provided; event order may be unknown.')).toBeTruthy();
  expect(view.queryByText(/^Decision time:/)).toBeNull();
});
it('keeps an incident usable while hiding a response with unknown timing assurance', async () => {
  services.api.getIncident.mockResolvedValueOnce({ ok: true, meta: {}, data: { ...incident, id: 'group-7', policyResponses: [{
    version: 1, decisionId: 'decision-bad', policyName: 'Do not show', occurredAt: 2000,
    incidentIds: ['group-7'], facts: [{ id: 'fact-bad', incidentId: 'group-7', eventName: 'Unknown', sourceAt: 1000, sourceTimeAssurance: 'unexpected' }],
  }] } as typeof incident });
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={jest.fn()} />);
  await view.findByText('Response details are unavailable.');
  expect(view.getByText('93 detections')).toBeTruthy();
  expect(view.queryByText('Response policy: Do not show')).toBeNull();
});
it('matches the current localized standard title in the local search path, and keeps human title/name matches without matching raw codes', async () => {
  const alert = projectAlert({ id: 'event-7', title: 'cameras_offline', typeKey: 'cameras_offline', cameraId: 'camera-7', siteId: 'site-2', severity: 'high', status: 'open' }, names)!;
  const view = wrap(<AlertsListScreen state={{ status: 'ready', data: [alert], error: null, truncated: null }} categoryChips={[]} criticalCount={null} filterActive={false} onOpenAlert={jest.fn()} onOpenFilter={jest.fn()} onRetry={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('Search alerts'), 'Cameras offline');
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  const input = view.getByLabelText(i18n.getFixedT('ar', 'alerts')('searchAlerts'));
  for (const query of ['الكاميرات غير متصلة', 'Cameras offline', 'North Gate', 'Warehouse']) {
    fireEvent.changeText(input, query);
    expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  }
  fireEvent.changeText(input, 'cameras_offline');
  expect(view.queryByText('الكاميرات غير متصلة')).toBeNull();
});

it.each([true, false])('localizes the actual active grouped footer with representative still=%s while preserving its original content and target', async (hasStill) => {
  const onPress = jest.fn();
  const row = { ...incident, incidentId: 'group-active-lpr-7', type: 'lnpr_detection', incidentStatus: 'active', status: 'new', snapshotUrl: hasStill ? '/web-api/media/alerts/event-7/preview' : undefined };
  function ActiveCard() {
    const { t } = useTranslation('alerts');
    const model = projectIncident(row, names, t)!;
    return <AlertCard alert={model.alert} incident={model} onPress={onPress} />;
  }
  const view = wrap(<ActiveCard />);
  const english = hasStill ? 'Active · still image' : 'Active · Open an event to view available evidence';
  const arabic = hasStill ? 'نشط · صورة ثابتة' : 'نشط · افتح حدثاً لعرض الأدلة المتاحة';
  expect(view.getByText(english)).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText(arabic)).toBeTruthy();
  expect(view.queryByText(/Active ·/)).toBeNull();
  expect(view.queryByText(`النص الأصلي: ${row.summary}`, { normalizer: text => text })).toBeNull();
  const card = view.getByRole('button', { name: /نشط/ });
  fireEvent.press(card);
  expect(onPress.mock.calls[0][0].id).toBe(row.incidentId);
  expect(onPress.mock.calls[0][0].status).toBe('active');
  expect(row.detectionCount).toBe(93);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText(english)).toBeTruthy();
});
