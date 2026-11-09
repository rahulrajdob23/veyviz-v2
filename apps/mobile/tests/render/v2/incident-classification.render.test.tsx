import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { useTranslation } from 'react-i18next';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { AlertCard } from '../../../src/redesign-v2/alerts/components/AlertCard';
import { IncidentDetailScreen } from '../../../src/redesign-v2/alerts/IncidentScreens';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { projectIncident } from '../../../src/redesign-v2/alerts/incidentProjection';
import { projectAlert } from '../../../src/redesign-v2/alerts/alertProjection';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';

const names = { camera: new Map([['camera-7', 'North Gate']]), site: new Map([['site-2', 'Warehouse']]), zone: new Map<string, string>() };
const incident = { id: 'event-7', incidentId: 'group-7', type: 'cameras_offline', summary: '  Owner original English summary  ', ruleName: 'Custom outage policy', cameraId: 'camera-7', siteId: 'site-2', severity: 'high', status: 'open', detectionCount: 93, sourceEvents: [{ id: 'event-7' }] };
const services = { sites: [], names, session: {}, onOpenAccount: jest.fn(), api: { getIncident: jest.fn(async (_session: unknown, _incidentId: string, _signal?: AbortSignal) => ({ ok: true, data: incident, meta: {} })) } };
const wrap = (node: React.ReactElement) => render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><ScopeProvider>{node}</ScopeProvider></ServicesProvider></ThemeProvider>);
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });
function IncidentCard({ onPress }: { onPress: jest.Mock }) {
  const { t } = useTranslation('alerts');
  const model = projectIncident(incident, names, t)!;
  return <AlertCard alert={model.alert} incident={model} onPress={onPress} />;
}
it('switches the mounted grouped card classification and labels while retaining exact original strings and group identity', async () => {
  const onPress = jest.fn();
  const view = wrap(<IncidentCard onPress={onPress} />);
  expect(view.getByText('Cameras offline')).toBeTruthy();
  expect(view.getByText(`Original text: ${incident.summary}`, { normalizer: text => text })).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  expect(view.getByText(`النص الأصلي: ${incident.summary}`, { normalizer: text => text })).toBeTruthy();
  expect(view.getByText(`النص الأصلي: ${incident.ruleName}`)).toBeTruthy();
  const card = view.getByRole('button', { name: /الكاميرات غير متصلة/ });
  expect(card.props.accessibilityLabel).toContain(incident.summary);
  expect(card.props.accessibilityLabel).toContain('North Gate');
  fireEvent.press(card);
  expect(onPress.mock.calls[0][0].id).toBe('group-7');
  expect(incident.detectionCount).toBe(93);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText('Cameras offline')).toBeTruthy();
  expect(view.getByText(`Original text: ${incident.summary}`, { normalizer: text => text })).toBeTruthy();
});
it('renders real incident detail counts through EN/AR switches and opens the original constituent event', async () => {
  const onOpen = jest.fn();
  const view = wrap(<IncidentDetailScreen incidentId="group-7" onBack={jest.fn()} onOpenEvent={onOpen} />);
  await view.findByText('Cameras offline');
  expect(view.getByText('93 detections')).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  expect(view.getByText(i18n.getFixedT('ar', 'alerts')('detections', { count: 93 }))).toBeTruthy();
  expect(view.getByText(`النص الأصلي: ${incident.summary}`, { normalizer: text => text })).toBeTruthy();
  fireEvent.press(view.getByText(i18n.getFixedT('ar', 'alerts')('openDetection')));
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
  const view = wrap(<AlertsListScreen state={{ status: 'ready', data: [alert], error: null, truncated: null }} categoryChips={[]} severityChips={[]} criticalCount={null} filterActive={false} onSelectCategory={jest.fn()} onSelectSeverity={jest.fn()} onOpenAlert={jest.fn()} onOpenFilter={jest.fn()} onRetry={jest.fn()} />);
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
  expect(view.getByText(`النص الأصلي: ${row.summary}`, { normalizer: text => text })).toBeTruthy();
  const card = view.getByRole('button', { name: /نشط/ });
  fireEvent.press(card);
  expect(onPress.mock.calls[0][0].id).toBe(row.incidentId);
  expect(onPress.mock.calls[0][0].status).toBe('active');
  expect(row.detectionCount).toBe(93);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText(english)).toBeTruthy();
});
