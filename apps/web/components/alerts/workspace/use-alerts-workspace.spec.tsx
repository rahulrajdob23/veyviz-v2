/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAlertsWorkspace } from './use-alerts-workspace';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { WorkspaceAlert, WorkspaceFilters } from './workspace-state';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope = 'owner-a';
const mockAccess = { roles: ['admin'], permissions: ['alerts.alerts.read', 'alerts.alerts.write'] };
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
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: mockAccess, loading: false, error: null }) }));
const mockStream = { scope: null as string|null, connectionRevision:0,responseRevision:0, rows: [], connected: false, connect: jest.fn(), disconnect: jest.fn() };
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: () => mockStream }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = authenticatedFetch as jest.MockedFunction<typeof authenticatedFetch>;
const row = (owner: string): WorkspaceAlert => ({ id: `event-${owner}`, incidentId: `incident-${owner}`, cameraId: `camera-${owner}`,
  cameraName: 'Entrance', ts: 100, severity: 'critical', type: 'intrusion', payloadShort: 'Entry', payload: {}, triageVersion: 0, triageStatus: 'new' });
const preferences = { revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] };
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body } as Response);
const receipt = (owner: string) => ({ incidentId: `incident-${owner}`, triageStatus: 'acknowledged', triageVersion: 1,
  transitionId: `transition-${owner}`, updatedAt: 200, updatedBy: owner, generation: 1, projectionStatus: 'pending' });
let current: ReturnType<typeof useAlertsWorkspace>;
let mockFilters: WorkspaceFilters = { windowMs: 7_200_000 };
let mockSelected: string | undefined;
function Probe() { current = useAlertsWorkspace(mockFilters, true, mockSelected ?? `incident-${mockScope}`); return null; }
const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

describe('Alerts workspace ownership while mutations are pending', () => {
  it('reauthorizes the incident when opening an exact member even if the selected incident stays the same', async () => {
    mockScope = 'owner-a'; mockSelected = 'incident-owner-a'; mockFilters = { windowMs: 7_200_000 };
    let detailReads = 0;
    fetchMock.mockImplementation(async (_scope, input) => {
      const url = String(input);
      if (url.endsWith('/preferences')) return response(preferences);
      if (url.includes('/incidents/')) { detailReads += 1; return response(row('owner-a')); }
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    expect(detailReads).toBe(1);
    mockFilters = { windowMs: 7_200_000, alertId: 'event-owner-a', incidentId: 'incident-owner-a' };
    await act(async () => { root.render(<Probe />); await settle(); });
    expect(detailReads).toBe(2);
    await act(async () => root.unmount()); mockFilters = { windowMs: 7_200_000 }; mockSelected = undefined;
  });
  it.each(['late-read', 'late-write'] as const)('keeps the newest saved pin revision after a %s response', async (order) => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000 };
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let reads = 0; let release!: (value: Response) => void;
    const held = new Promise<Response>((resolve) => { release = resolve; });
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input);
      if (url.endsWith('/preferences')) {
        if (init?.method === 'PATCH') return order === 'late-write' ? held : response({ ...preferences, revision: 2, typePins: ['saved-pin'] });
        reads += 1;
        if (reads > 1) return order === 'late-read' ? held : response({ ...preferences, revision: 3, typePins: ['saved-pin', 'newer-pin'] });
        return response({ ...preferences, revision: 1 });
      }
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response(row('owner-a'));
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    if (order === 'late-read') {
      await act(async () => { current.reloadPreferences(); await settle(); });
      await act(async () => { await current.savePreferences([{ op: 'pinType', type: 'saved-pin' }]); });
      expect(current.preferences.revision).toBe(2);
      await act(async () => { release(response({ ...preferences, revision: 1 })); await settle(); });
      expect(current.preferences.revision).toBe(2); expect(current.preferences.typePins).toEqual(['saved-pin']);
    } else {
      await act(async () => { void current.savePreferences([{ op: 'pinType', type: 'saved-pin' }]); await settle(); });
      await act(async () => { current.reloadPreferences(); await settle(); });
      expect(current.preferences.revision).toBe(3);
      await act(async () => { release(response({ ...preferences, revision: 2, typePins: ['saved-pin'] })); await settle(); });
      expect(current.preferences.revision).toBe(3); expect(current.preferences.typePins).toEqual(['saved-pin', 'newer-pin']);
    }
    const revision = current.detailRevision;
    await act(async () => { current.refresh(); await settle(); });
    expect(current.detailRevision).toBeGreaterThan(revision);
    await act(async () => root.unmount());
  });
  it.each(['before', 'during'] as const)('keeps a failed save visible when a read started %s the write finishes later', async (readOrder) => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000 };
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let reads = 0; let release!: (value: Response) => void;
    const held = new Promise<Response>((resolve) => { release = resolve; });
    let releaseWrite!: (value: Response) => void; const heldWrite = new Promise<Response>((resolve) => { releaseWrite = resolve; });
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input);
      if (url.endsWith('/preferences')) {
        if (init?.method === 'PATCH') return heldWrite;
        return ++reads === 2 ? held : response(preferences);
      }
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response(row('owner-a'));
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    let save!: Promise<boolean>;
    if (readOrder === 'before') await act(async () => { current.reloadPreferences(); await settle(); });
    await act(async () => { save = current.savePreferences([{ op: 'pinType', type: 'saved-pin' }]); await settle(); });
    if (readOrder === 'during') await act(async () => { current.reloadPreferences(); await settle(); });
    await act(async () => { releaseWrite({ ok: false, status: 503 } as Response); expect(await save).toBe(false); await settle(); });
    expect(current.preferencesError).toContain('503');
    await act(async () => { release(response(preferences)); await settle(); });
    expect(current.preferencesError).toContain('503');
    await act(async () => { current.reloadPreferences(); await settle(); });
    expect(current.preferencesError).toBeNull();
    await act(async () => root.unmount());
  });
  it('serializes same-tick pin saves and reuses the exact command after an unavailable response', async () => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000 };
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    const commands: unknown[] = []; let release!: (value: Response) => void;
    const held = new Promise<Response>((resolve) => { release = resolve; });
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input);
      if (url.endsWith('/preferences')) {
        if (init?.method === 'PATCH') { commands.push(JSON.parse(String(init.body))); return commands.length === 1 ? held : response({ ...preferences, revision: 1, typePins: ['saved-pin'] }); }
        return response(preferences);
      }
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response(row('owner-a'));
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    let first!: Promise<boolean>; let second!: Promise<boolean>;
    await act(async () => { first = current.savePreferences([{ op: 'pinType', type: 'saved-pin' }]); second = current.savePreferences([{ op: 'pinType', type: 'saved-pin' }]); await settle(); });
    expect(commands).toHaveLength(1); expect(await second).toBe(false);
    await act(async () => { release({ ok: false, status: 503 } as Response); await first; await settle(); });
    expect(current.preferencesError).toContain('503');
    await act(async () => { expect(await current.savePreferences([{ op: 'pinType', type: 'saved-pin' }])).toBe(true); });
    expect(commands).toHaveLength(2); expect(commands[1]).toEqual(commands[0]);
    expect(current.preferences.typePins).toEqual(['saved-pin']);
    await act(async () => root.unmount());
  });

  it.each(['refresh', 'triage', 'preferences'] as const)('revokes loaded workspace data and stale actions after purge during %s', async (source) => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000 };
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let purged = false; const calls: string[] = [];
    let releaseOldPreference!: (value: Response) => void;
    const heldOldPreference = new Promise<Response>((resolve) => { releaseOldPreference = resolve; });
    const gone = () => ({ ok: false, status: 410, json: async () => ({ code: 'ALERTS_WORKSPACE_PURGED' }) } as Response);
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input); calls.push(url);
      if (purged && ((source === 'refresh' && url.startsWith('/web-api/alerts?')) || init?.method === 'PATCH')) return gone();
      if (source === 'refresh' && init?.method === 'PATCH') return heldOldPreference;
      if (url.endsWith('/preferences')) return response({ ...preferences, typePins: ['protected-type'] });
      if (url.includes('/facets?')) return response({ window: { from: 123, to: 456 }, generatedAt: 456, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response({ ...row('owner-a'), summary: 'Protected incident detail' });
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, total: 1, window: { from: 123, to: 456 }, generatedAt: 456, nextCursor: 'next-page', hasMore: true } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    expect(current.rows).toHaveLength(1); expect(current.detail?.summary).toBe('Protected incident detail');
    expect(current.preferences.typePins).toEqual(['protected-type']); expect(current.owner).not.toBe('');
    const stale = { triage: current.triage, save: current.savePreferences, more: current.loadMore };
    if (source === 'refresh') await act(async () => { void current.savePreferences([{ op: 'pinType', type: 'pending-type' }]); await settle(); });
    purged = true;
    await act(async () => {
      if (source === 'refresh') current.refresh();
      else if (source === 'triage') await current.triage(row('owner-a'), 'acknowledged');
      else await current.savePreferences([{ op: 'pinType', type: 'another-type' }]);
      await settle();
    });
    expect(current.forbidden).toBe(true); expect(current.owner).toBe('');
    expect(current.rows).toEqual([]); expect(current.facets).toBeUndefined(); expect(current.meta).toBeUndefined();
    expect(current.detail).toBeNull(); expect(current.preferences.typePins).toEqual([]); expect(current.preferencesReady).toBe(false);
    expect(current.mutation).toBeNull(); expect(current.savingPreferences).toBe(false);
    if (source === 'refresh') await act(async () => { releaseOldPreference(response({ ...preferences, revision: 1, typePins: ['late-protected-type'] })); await settle(); });
    expect(current.preferences.typePins).toEqual([]); expect(current.preferencesReady).toBe(false);
    const countAfterPurge = calls.length;
    await act(async () => {
      await stale.triage(row('owner-a'), 'resolved'); await stale.save([{ op: 'pinType', type: 'stale-type' }]); await stale.more();
      current.refresh(); current.retryDetail(); current.reloadPreferences(); await settle();
    });
    expect(calls).toHaveLength(countAfterPurge); expect(current.rows).toEqual([]); expect(current.detail).toBeNull();
    await act(async () => root.unmount());
  });
  it('reuses server-issued rolling bounds across filters until an explicit refresh', async () => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000 };
    const calls: URL[] = [];
    fetchMock.mockImplementation(async (_scope, input) => {
      const url = new URL(String(input), 'https://staging.veyviz.com'); calls.push(url);
      if (url.pathname.endsWith('/preferences')) return response(preferences);
      if (url.pathname.endsWith('/facets')) return response({ window: { from: 123, to: 456 }, generatedAt: 456, total: 0, detectionCount: 0, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.pathname.includes('/incidents/')) return response({ triageVersion: 0 });
      return response({ data: [], meta: { page: 1, limit: 50, total: 0, window: { from: 123, to: 456 }, generatedAt: 456, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    mockFilters = { windowMs: 7_200_000, query: 'second' };
    await act(async () => { root.render(<Probe />); await settle(); });
    const queues = () => calls.filter((url) => url.pathname === '/web-api/alerts');
    expect(queues()[0].searchParams.has('from')).toBe(false);
    expect(queues()[1].searchParams.get('from')).toBe('123'); expect(queues()[1].searchParams.get('to')).toBe('456');
    expect(calls.filter((url) => url.pathname.endsWith('/facets')).every((url) => url.searchParams.get('from') === '123' && url.searchParams.get('to') === '456')).toBe(true);
    await act(async () => { current.refresh(); await settle(); });
    expect(queues()[2].searchParams.has('from')).toBe(false); expect(queues()[2].searchParams.has('to')).toBe(false);
    await act(async () => root.unmount());
  });
  it('unlocks the next account while ignoring late triage and preference responses from the old account', async () => {
    mockScope = 'owner-a';
    mockFilters = { windowMs: 7_200_000 }; mockSelected = undefined;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let releaseTriage!: (value: Response) => void; let releasePreferences!: (value: Response) => void;
    const heldTriage = new Promise<Response>((resolve) => { releaseTriage = resolve; });
    const heldPreferences = new Promise<Response>((resolve) => { releasePreferences = resolve; });
    fetchMock.mockImplementation(async (scope, input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH' && url.endsWith('/lifecycle')) return scope === 'owner-a' ? heldTriage : response(receipt(scope!));
      if (init?.method === 'PATCH' && url.endsWith('/preferences')) return scope === 'owner-a' ? heldPreferences : response({ ...preferences, revision: 1, typePins: ['intrusion'] });
      if (url.endsWith('/preferences')) return response(preferences);
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, total: 1, detectionCount: 1, olderCriticalCount: 0, generatedAt: 200, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response({ ...row(scope!), id: `incident-${scope}` });
      return response({ data: [row(scope!)], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => { root.render(<Probe />); await settle(); });
    await act(async () => { void current.triage(row('owner-a'), 'acknowledged'); void current.savePreferences([{ op: 'pinType', type: 'intrusion' }]); await settle(); });
    expect(current.mutation?.id).toBe('incident-owner-a'); expect(current.savingPreferences).toBe(true);
    mockScope = 'owner-b';
    await act(async () => { root.render(<Probe />); await settle(); });
    expect(current.mutation).toBeNull(); expect(current.savingPreferences).toBe(false);
    expect(current.rows.map((item) => item.id)).toEqual(['event-owner-b']);
    await act(async () => { await current.triage(row('owner-b'), 'acknowledged'); await current.savePreferences([{ op: 'pinType', type: 'intrusion' }]); await settle(); });
    expect(fetchMock.mock.calls.some(([scope, url, init]) => scope === 'owner-b' && String(url).endsWith('/lifecycle') && init?.method === 'PATCH')).toBe(true);
    expect(current.preferences.typePins).toEqual(['intrusion']);
    await act(async () => { releaseTriage(response(receipt('owner-a'))); releasePreferences(response({ ...preferences, typePins: ['old-account-pin'] })); await settle(); });
    expect(current.preferences.typePins).toEqual(['intrusion']);
    expect(current.rows.every((item) => item.id === 'event-owner-b')).toBe(true);
    await act(async () => { root.unmount(); });
  });
  it('does not restore an old queue or detail when an earlier triage fails after another filter finishes loading', async () => {
    mockScope = 'owner-a'; mockFilters = { windowMs: 7_200_000 }; mockSelected = 'incident-first';
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let fail!: (reason: Error) => void;
    const held = new Promise<Response>((_resolve, reject) => { fail = reject; });
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input); const isSecond = url.includes('query=second');
      if (url.endsWith('/lifecycle') && init?.method === 'PATCH') return held;
      if (url.endsWith('/preferences')) return response(preferences);
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response({ triageVersion: 0, triageStatus: 'new', summary: url.endsWith('incident-second') ? 'Second detail' : 'First detail' });
      return response({ data: [row(isSecond ? 'second' : 'first')], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    await act(async () => { void current.triage(row('first'), 'acknowledged'); await settle(); });
    mockFilters = { windowMs: 7_200_000, query: 'second' }; mockSelected = 'incident-second';
    await act(async () => { root.render(<Probe />); await settle(); });
    expect(current.rows[0].id).toBe('event-second'); expect(current.detail?.summary).toBe('Second detail');
    await act(async () => { fail(new Error('Lost first update')); await settle(); });
    expect(current.rows[0].id).toBe('event-second'); expect(current.detail?.summary).toBe('Second detail');
    await act(async () => root.unmount());
  });
  it.each([
    { triageStatus: 'new' as const },
    { topologyKind: 'zone' as const, topologyId: 'entrance' },
    { olderCritical: true },
  ])('requests the exact established incident window for facets with %j', async (filter) => {
    mockScope = 'owner-a'; mockSelected = undefined; mockFilters = { windowMs: 7_200_000, ...filter };
    const calls: string[] = [];
    fetchMock.mockImplementation(async (_scope, input) => {
      const url = String(input); calls.push(url);
      if (url.endsWith('/preferences')) return response(preferences);
      if (url.includes('/facets?')) return response({ window: { from: 123, to: 456 }, generatedAt: 456, total: 0, detectionCount: 0, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response({ triageVersion: 0 });
      return response({ data: [], meta: { page: 1, limit: 50, total: 0, window: { from: 123, to: 456 }, generatedAt: 456, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    const facets = new URL(calls.find((url) => url.includes('/facets?'))!, 'https://staging.veyviz.com');
    expect(facets.searchParams.get('view')).toBe('incidents'); expect(facets.searchParams.get('from')).toBe('123'); expect(facets.searchParams.get('to')).toBe('456');
    await act(async () => root.unmount());
  });
  it('does not let an A1 write regain authority after A1 to B to A2 with A2 writes still pending', async () => {
    mockScope = 'owner-a'; mockFilters = { windowMs: 7_200_000 }; mockSelected = undefined;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let phase = 'a1'; const releases: Record<string, (value: Response) => void> = {};
    const hold = (name: string) => new Promise<Response>((resolve) => { releases[name] = resolve; });
    const a1Triage = hold('a1-triage'); const a1Preferences = hold('a1-preferences');
    const a2Triage = hold('a2-triage'); const a2Preferences = hold('a2-preferences');
    fetchMock.mockImplementation(async (scope, input, init) => {
      const url = String(input); const version = phase === 'a2' ? 10 : 0;
      if (init?.method === 'PATCH' && url.endsWith('/lifecycle')) return phase === 'a1' ? a1Triage : a2Triage;
      if (init?.method === 'PATCH' && url.endsWith('/preferences')) return phase === 'a1' ? a1Preferences : a2Preferences;
      if (url.endsWith('/preferences')) return response({ ...preferences, revision: version });
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) return response({ ...row(scope!), triageVersion: version });
      return response({ data: [{ ...row(scope!), triageVersion: version }], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    await act(async () => { void current.triage(row('owner-a'), 'acknowledged'); void current.savePreferences([{ op: 'pinType', type: 'first-pin' }]); await settle(); });
    phase = 'b'; mockScope = 'owner-b'; await act(async () => { root.render(<Probe />); await settle(); });
    phase = 'a2'; mockScope = 'owner-a'; await act(async () => { root.render(<Probe />); await settle(); });
    await act(async () => { void current.triage(row('owner-a'), 'acknowledged'); void current.savePreferences([{ op: 'pinType', type: 'new-pin' }]); await settle(); });
    await act(async () => { releases['a1-triage'](response(receipt('owner-a'))); releases['a1-preferences'](response({ ...preferences, revision: 1, typePins: ['old-pin'] })); await settle(); });
    expect(current.preferences.revision).toBe(10); expect(current.savingPreferences).toBe(true);
    expect(current.mutation?.id).toBe('incident-owner-a'); expect(current.rows[0].triageVersion).toBe(10);
    await act(async () => { releases['a2-triage'](response({ ...receipt('owner-a'), triageVersion: 11 })); releases['a2-preferences'](response({ ...preferences, revision: 11, typePins: ['new-pin'] })); await settle(); });
    expect(current.preferences.typePins).toEqual(['new-pin']); expect(current.savingPreferences).toBe(false); expect(current.mutation).toBeNull();
    await act(async () => root.unmount());
  });
  it('uses the saved Acknowledge receipt version for Resolve when the detail refresh fails', async () => {
    mockScope = 'owner-a'; mockFilters = { windowMs: 7_200_000 }; mockSelected = undefined;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `test-${Math.random()}` });
    let acknowledged = false; const commands: Array<{ targetStatus: string; expectedVersion: number }> = [];
    fetchMock.mockImplementation(async (_scope, input, init) => {
      const url = String(input);
      if (url.endsWith('/lifecycle') && init?.method === 'PATCH') {
        const command = JSON.parse(String(init.body)); commands.push(command); acknowledged = true;
        return response({ ...receipt('owner-a'), triageStatus: command.targetStatus, triageVersion: commands.length });
      }
      if (url.endsWith('/preferences')) return response(preferences);
      if (url.includes('/facets?')) return response({ window: { from: 1, to: 200 }, generatedAt: 200, total: 1, detectionCount: 1, olderCriticalCount: 0, dimensions: { severity: [], category: [], type: [], topology: [] } });
      if (url.includes('/incidents/')) { if (acknowledged) throw new Error('Detail refresh failed'); return response({ triageStatus: 'new', triageVersion: 0 }); }
      return response({ data: [row('owner-a')], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: 200 }, generatedAt: 200, nextCursor: null, hasMore: false } });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    await act(async () => { await current.triage(row('owner-a'), 'acknowledged'); await settle(); });
    expect(current.detail?.triageVersion).toBe(1); expect(current.detailError).toBeTruthy();
    await act(async () => { await current.triage(row('owner-a'), 'resolved'); await settle(); });
    expect(commands.map(({ targetStatus, expectedVersion }) => ({ targetStatus, expectedVersion }))).toEqual([
      { targetStatus: 'acknowledged', expectedVersion: 0 }, { targetStatus: 'resolved', expectedVersion: 1 },
    ]);
    await act(async () => root.unmount());
  });
  it.each([false, true])('isolates a notification target from unrelated saved filters, including refusal=%s', async (refuse) => {
    mockScope = 'owner-a'; mockSelected = undefined;
    mockFilters = { windowMs: 7_200_000, alertId: 'notification-target', siteId: 'foreign-site', severity: 'high',
      topologyKind: 'zone', topologyId: 'foreign-zone', triageStatus: 'resolved', from: 123, to: 456 };
    const queueRequests: URL[] = [];
    fetchMock.mockImplementation(async (_scope, input) => {
      const url = new URL(String(input), 'https://staging.veyviz.com');
      if (url.pathname === '/web-api/alerts') {
        queueRequests.push(url);
        if (refuse) return { ok: false, status: 403 } as Response;
        return response({ data: [{ ...row('owner-a'), id: 'notification-target' }], meta: { page: 1, limit: 1, total: 1 } });
      }
      return response(url.pathname.endsWith('/preferences') ? preferences : { triageVersion: 0 });
    });
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe />); await settle(); });
    expect([...queueRequests[0].searchParams.entries()].sort()).toEqual([['alertId', 'notification-target'], ['limit', '1'], ['page', '1'], ['view', 'events']]);
    expect(current.rows.map((item) => item.id)).toEqual(refuse ? [] : ['notification-target']);
    expect(current.forbidden).toBe(refuse);
    await act(async () => root.unmount());
  });

  it.each([409, 401, 403])('handles pagination status %s without reusing a stale cursor or authority', async (status) => {
    mockScope='owner-a';mockSelected='incident-owner-a';mockFilters={windowMs:7_200_000};
    const requests:URL[]=[];
    fetchMock.mockImplementation(async (_scope,input)=>{
      const url=new URL(String(input),'https://staging.veyviz.com');
      if(url.pathname.endsWith('/preferences'))return response(preferences);
      if(url.pathname.includes('/incidents/'))return response(row('owner-a'));
      if(url.pathname.endsWith('/facets'))return response({window:{from:1,to:200},generatedAt:200,total:1,detectionCount:1,olderCriticalCount:0,dimensions:{severity:[],category:[],type:[],topology:[]}});
      requests.push(url);
      if(url.searchParams.has('cursor'))return {ok:false,status} as Response;
      return response({data:[row('owner-a')],meta:{page:1,limit:1,total:2,window:{from:1,to:200},generatedAt:200,nextCursor:'old-cursor',hasMore:true}});
    });
    const root=createRoot(document.createElement('div'));
    try {
      await act(async()=>{root.render(<Probe/>);await settle();});
      await act(async()=>{await current.loadMore();await settle();});
      if(status===409){expect(current.forbidden).toBe(false);expect(requests).toHaveLength(3);expect(requests[2].searchParams.has('cursor')).toBe(false);expect(current.rows).toHaveLength(1);}
      else {expect(current.forbidden).toBe(true);expect(current.rows).toEqual([]);expect(requests).toHaveLength(2);}
    } finally {await act(async()=>root.unmount());mockSelected=undefined;}
  });

  it('does not pair a refreshed priority row with stale counts while facets are pending or fail', async () => {
    jest.useFakeTimers();mockAccess.permissions.push('ws.tickets.execute');mockScope='owner-a';mockSelected='incident-owner-a';mockFilters={windowMs:7_200_000,severity:'critical'};
    mockStream.scope='owner-a';mockStream.connectionRevision=1;mockStream.responseRevision=0;
    let revision=0,failFacets:((error:Error)=>void)|undefined;const requested:string[]=[];
    const facet=(count:number)=>({window:{from:1,to:200},generatedAt:200,total:count,detectionCount:count,olderCriticalCount:0,dimensions:{severity:[],category:[],type:[],topology:[]}});
    fetchMock.mockImplementation(async (_scope,input)=>{const url=String(input);requested.push(url);if(url.endsWith('/preferences'))return response(preferences);
      const priority={...row('owner-a'),severity:'critical',incidentSummary:revision?'Unresolved critical reason':'Previous critical reason'};
      if(url.includes('/incidents/'))return response(priority);
      if(url.includes('/facets?'))return revision===1 ? await new Promise<Response>((_resolve,reject)=>{failFacets=reject;}) : response(facet(revision===0?2:1));
      return response({data:[priority],meta:{page:1,limit:50,total:1,window:{from:1,to:200},generatedAt:200,nextCursor:null,hasMore:false}});
    });
    const root=createRoot(document.createElement('div'));
    try{
      await act(async()=>{root.render(<Probe/>);await settle();});expect(current.facets?.total).toBe(2);
      revision=1;mockStream.responseRevision++;await act(async()=>{root.render(<Probe/>);jest.advanceTimersByTime(100);await settle();});
      await act(async()=>{jest.advanceTimersByTime(100);await settle();});
      expect(current.rows[0].incidentSummary).toBe('Unresolved critical reason');expect(current.detail?.incidentSummary).toBe('Unresolved critical reason');expect(current.facets).toBeUndefined();expect(failFacets).toBeDefined();
      await act(async()=>{failFacets!(new Error('facets unavailable'));await settle();});expect(current.facets).toBeUndefined();expect(current.error).toBeTruthy();
      revision=2;mockStream.responseRevision++;await act(async()=>{root.render(<Probe/>);await settle();});await act(async()=>{jest.advanceTimersByTime(100);await settle();});
      expect(current.rows[0].severity).toBe('critical');expect(current.rows[0].incidentSummary).toBe('Unresolved critical reason');expect(current.detail?.severity).toBe('critical');expect(current.facets?.total).toBe(1);
      expect(requested.filter(url=>url.startsWith('/web-api/alerts?')||url.includes('/facets?')).every(url=>new URL(url,'https://staging.veyviz.com').searchParams.get('severity')==='critical')).toBe(true);
    } finally {await act(async()=>root.unmount());jest.useRealTimers();mockAccess.permissions.splice(mockAccess.permissions.indexOf('ws.tickets.execute'),1);mockStream.scope=null;mockStream.connectionRevision=0;mockStream.responseRevision=0;mockSelected=undefined;mockFilters={windowMs:7_200_000};}
  });

  it('does not overlay a previous detail on a newer priority row when the committed-notice detail read fails', async () => {
    jest.useFakeTimers();mockAccess.permissions.push('ws.tickets.execute');mockScope='owner-a';mockSelected='incident-owner-a';mockFilters={windowMs:7_200_000};mockStream.scope='owner-a';mockStream.connectionRevision=1;mockStream.responseRevision=0;
    let changed=false;fetchMock.mockImplementation(async (_scope,input)=>{const url=String(input);if(url.endsWith('/preferences'))return response(preferences);
      if(url.includes('/incidents/')){if(changed)throw new Error('detail unavailable');return response({...row('owner-a'),severity:'low'});}
      if(url.includes('/facets?'))return response({window:{from:1,to:200},generatedAt:200,total:1,detectionCount:1,olderCriticalCount:0,dimensions:{severity:[],category:[],type:[],topology:[]}});
      return response({data:[{...row('owner-a'),severity:changed?'critical':'low'}],meta:{page:1,limit:50,total:1,window:{from:1,to:200},generatedAt:200,nextCursor:null,hasMore:false}});});
    const root=createRoot(document.createElement('div'));try{
      await act(async()=>{root.render(<Probe/>);await settle();});expect(current.detail?.severity).toBe('low');
      changed=true;mockStream.responseRevision++;await act(async()=>{root.render(<Probe/>);await settle();});await act(async()=>{jest.advanceTimersByTime(100);await settle();});
      expect(current.rows[0].severity).toBe('critical');expect(current.detail).toBeNull();expect(current.detailError).toBeTruthy();
    }finally{await act(async()=>root.unmount());jest.useRealTimers();mockAccess.permissions.splice(mockAccess.permissions.indexOf('ws.tickets.execute'),1);mockStream.scope=null;mockStream.connectionRevision=0;mockStream.responseRevision=0;mockSelected=undefined;}
  });

  it('refreshes list, selected detail and facets after a committed response notice; discards a notice from the previous owner', async () => {
    jest.useFakeTimers();mockAccess.permissions.push('ws.tickets.execute');
    mockScope='owner-a';mockSelected='incident-owner-a';mockFilters={windowMs:7_200_000};
    mockStream.scope='owner-a';mockStream.connectionRevision=1;mockStream.responseRevision=0;
    const reads={queue:0,detail:0,facets:0};
    fetchMock.mockImplementation(async (_scope,input)=>{
      const url=String(input);
      if(url.endsWith('/preferences'))return response(preferences);
      if(url.includes('/incidents/')){reads.detail++;return response(row('owner-a'));}
      if(url.includes('/facets?')){reads.facets++;return response({window:{from:1,to:200},generatedAt:200,total:1,detectionCount:1,olderCriticalCount:0,dimensions:{severity:[],category:[],type:[],topology:[]}});}
      reads.queue++;return response({data:[row('owner-a')],meta:{page:1,limit:50,total:1,window:{from:1,to:200},generatedAt:200,nextCursor:null,hasMore:false}});
    });
    const root=createRoot(document.createElement('div'));
    try {
      await act(async()=>{root.render(<Probe/>);await settle();});
      const before={...reads};
      mockStream.responseRevision++;
      await act(async()=>{root.render(<Probe/>);await settle();});
      await act(async()=>{jest.advanceTimersByTime(100);await settle();});
      expect(reads.queue).toBeGreaterThan(before.queue);expect(reads.detail).toBeGreaterThan(before.detail);expect(reads.facets).toBeGreaterThan(before.facets);
      const beforeReconnect={...reads};mockStream.connectionRevision++;
      await act(async()=>{root.render(<Probe/>);await settle();});
      await act(async()=>{jest.advanceTimersByTime(100);await settle();});
      expect(reads.queue).toBeGreaterThan(beforeReconnect.queue);expect(reads.detail).toBeGreaterThan(beforeReconnect.detail);expect(reads.facets).toBeGreaterThan(beforeReconnect.facets);
      mockScope='owner-b';
      await act(async()=>{root.render(<Probe/>);await settle();});
      const changed={...reads};mockStream.responseRevision++;
      await act(async()=>{root.render(<Probe/>);jest.advanceTimersByTime(100);await settle();});
      expect(reads).toEqual(changed);
    } finally {
      await act(async()=>root.unmount());jest.useRealTimers();mockAccess.permissions.splice(mockAccess.permissions.indexOf('ws.tickets.execute'),1);mockStream.scope=null;mockStream.connectionRevision=0;mockStream.responseRevision=0;mockSelected=undefined;
    }
  });
});
