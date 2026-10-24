/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { AlertsWorkspace } from './alerts-workspace';
import { useAlertsWorkspace } from './use-alerts-workspace';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { AlertPreferencesPatch, AlertWorkspacePreferences } from '@veyviz/contracts';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('./workspace.module.css', () => ({ __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) }));
jest.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'dark', setTheme: jest.fn() }) }));
let mockLocale = 'en';
jest.mock('next-intl', () => {
  const workspace = require('@/i18n/messages/alerts-workspace').ALERTS_WORKSPACE_MESSAGES;
  const dashboard = require('@/i18n/messages/dashboard').DASHBOARD_MESSAGES;
  const base: Record<string, any> = { en: require('@/i18n/messages/en.json'), ar: require('@/i18n/messages/ar.json') };
  const cache = new Map();
  return { useLocale: () => mockLocale, useTranslations: (namespace: string) => {
    const cacheKey = mockLocale + ':' + namespace;
    if (!cache.has(cacheKey)) {
      const locale = mockLocale;
      cache.set(cacheKey, (key: string, values: Record<string, unknown> = {}) => {
        const dictionary = namespace === 'alertsWorkspace' ? workspace[locale].alertsWorkspace : namespace === 'alerts' ? base[locale].alerts : dashboard[locale].dashboard;
        const template = key.split('.').reduce((value: any, part: string) => value?.[part], dictionary);
        return String(template ?? key).replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ''));
      });
    }
    return cache.get(cacheKey);
  } };
});
const mockAccess = { roles: ['viewer'], permissions: ['alerts.alerts.read'] };
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ loading: false, error: null, access: mockAccess }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { operationsLedger: false } }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant-a:user-a:session-a' }));
jest.mock('@/hooks/use-mock-data', () => ({ useCameras: () => ({ cameras: [], loading: false }) }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const mockStream = { scope: null, rows: [], connected: false, connect: jest.fn(), disconnect: jest.fn() };
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: () => mockStream }));
jest.mock('@/components/live/sd-playback-surface', () => () => null);
jest.mock('@/components/PTZPad', () => () => null);
jest.mock('@/components/alerts/incident-summary-details', () => ({ IncidentSummaryDetails: () => null }));
jest.mock('@/components/alerts/alert-replay-badge', () => ({ AlertReplayBadge: () => null }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
const fetchMock = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body } as Response);
const settle = async () => { for (let index = 0; index < 15; index++) await Promise.resolve(); };
function Harness() {
  const filters = { windowMs: 7_200_000 };
  const data = useAlertsWorkspace(filters, true);
  return <AlertsWorkspace data={data} filters={filters} onFilters={jest.fn()} onReset={jest.fn()} taxonomy={[]}
    taxonomyTrusted onTaxonomyChanged={jest.fn()} topology={[]} selected={null} onSelect={jest.fn()} linked={false} onExitLinked={jest.fn()} />;
}

test('Save Pin retries the same view ID and idempotency key after the first success response is lost', async () => {
  let unique = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-id-${++unique}` });
  let stored: AlertWorkspacePreferences = { revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] };
  const commands: AlertPreferencesPatch[] = [];
  fetchMock.mockImplementation(async (_scope, input, init) => {
    const url = String(input);
    if (url.endsWith('/preferences') && init?.method === 'PATCH') {
      const command = JSON.parse(String(init.body)) as AlertPreferencesPatch; commands.push(command);
      if (commands.length === 1) {
        const operation = command.operations[0]; if (operation.op !== 'saveView') throw new Error('Expected actual Save Pin command');
        stored = { ...stored, revision: 1, savedViews: [operation.view] };
        throw new Error('Network response lost after commit');
      }
      return response(stored);
    }
    if (url.endsWith('/preferences')) return response(stored);
    if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 0, detectionCount: 0, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
    return response({ data: [], meta: { page: 1, limit: 50, total: 0, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
  });
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  await act(async () => { root.render(<Harness />); await settle(); });
  const pinCurrent = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === '+ Pin Current')!;
  await act(async () => { pinCurrent.click(); await settle(); });
  const name = document.getElementById('alert-view-name') as HTMLInputElement;
  await act(async () => { name.value = 'Entrance critical'; Simulate.change(name); });
  const form = name.closest('form')!;
  await act(async () => { Simulate.submit(form); await settle(); });
  expect(commands).toHaveLength(1);
  expect(document.body.textContent).toContain('Network response lost after commit');
  await act(async () => { Simulate.submit(form); await settle(); });
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
  expect(stored.savedViews).toHaveLength(1);
  expect(host.textContent).toContain('Entrance critical');
  await act(async () => { root.unmount(); }); host.remove();
});

test('Define Rule reconciles an ambiguous type create before pinning it and never repeats the saved POST', async () => {
  mockAccess.roles = ['admin']; mockAccess.permissions = ['alerts.alerts.read', 'alerts.types.configure'];
  let unique = 0; Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `type-test-${++unique}` });
  let type: Record<string, unknown> | null = null; let creates = 0;
  let stored: AlertWorkspacePreferences = { revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] };
  fetchMock.mockImplementation(async (_scope, input, init) => {
    const url = String(input);
    if (url.endsWith('/alert-types') && init?.method === 'POST') {
      creates++; type = { ...JSON.parse(String(init.body)), id: 'owned-persisted-type' };
      throw new Error('Create response lost after commit');
    }
    if (url.endsWith('/alert-types')) return response(type ? [type] : []);
    if (url.endsWith('/preferences') && init?.method === 'PATCH') {
      const command = JSON.parse(String(init.body)) as AlertPreferencesPatch;
      const operation = command.operations[0]; if (operation.op !== 'pinType') throw new Error('Expected pin after verified create');
      stored = { ...stored, revision: 1, typePins: [operation.type] }; return response(stored);
    }
    if (url.endsWith('/preferences')) return response(stored);
    if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 0, detectionCount: 0, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
    return response({ data: [], meta: { page: 1, limit: 50, total: 0, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
  });
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host);
  await act(async () => { root.render(<Harness />); await settle(); });
  const open = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === '+ Taxonomy Icon')!;
  await act(async () => { open.click(); await settle(); });
  const key = document.getElementById('taxonomy-key') as HTMLInputElement; const label = document.getElementById('taxonomy-name') as HTMLInputElement;
  await act(async () => { key.value = 'warehouse_intrusion'; Simulate.change(key); label.value = 'Warehouse Intrusion'; Simulate.change(label); });
  const form = key.closest('form')!;
  await act(async () => { Simulate.submit(form); await settle(); });
  expect(document.body.textContent).toContain('Create response lost after commit'); expect(creates).toBe(1); expect(stored.typePins).toEqual([]);
  await act(async () => { Simulate.submit(form); await settle(); });
  expect(creates).toBe(1); expect(stored.typePins).toEqual(['warehouse_intrusion']);
  expect(type).toMatchObject({ key: 'warehouse_intrusion', label: 'Warehouse Intrusion', notifications: { notifyOnSeverities: [] } });
  await act(async () => root.unmount()); host.remove();
});
