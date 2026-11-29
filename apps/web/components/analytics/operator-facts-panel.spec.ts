/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { OperatorFactsPanel } from './operator-facts-panel';
import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';
import type { RecordedCrossingActivity } from '@/lib/recorded-crossing-activity';
import { activateOperatorReadingScope, clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockLocale = 'en';
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    const messages = require(`../../i18n/messages/${mockLocale}.json`).analytics.operatorFacts;
    const message = key.split('.').reduce((value: any, part) => value?.[part], messages);
    return String(message ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ''));
  },
}));

function area(id: string, label: string, value: number | null): OperatorFact {
  return {
    responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId: 'demo',
    metric: 'area_people_count', unit: 'people', calculation: 'direct_reading',
    scope: { kind: 'named_area', id, label }, status: value === null ? 'unavailable' : 'available', value,
    observedAt: value === null ? null : '2026-09-25T00:00:00.000Z',
    businessDate: null, timezone: null, timePolicyVersion: null,
    quality: value === null ? { state: 'unknown', reason: 'not_configured' } : { state: 'good' },
    source: value === null ? null : {
      perimeterOrBoundaryIds: ['overlapping-camera-view'], methodVersion: 'demo-v1', exactness: 'direct_observation',
    },
    ...(value === null ? { reason: 'not_configured' } : {}),
  };
}

function boundary(value = 12, scope: OperatorFact['scope'] = {
  kind: 'site', id: 'demo-lobby', label: 'Demo Lobby',
}): OperatorSiteFacts['boundaries'][number] {
  const movement = (metric: 'entry_crossings' | 'exit_crossings', count: number): OperatorFact => ({
    ...area('main-door', 'Main Door', count), metric, unit: 'crossings',
    scope: { kind: 'boundary', id: 'site:demo-lobby', label: 'Main Door' },
  });
  return {
    boundarySetId: 'site:demo-lobby', label: 'Main Door',
    mallOccupancyEstimate: { ...area(scope.id, scope.label, value),
      metric: 'mall_occupancy_estimate', calculation: 'entry_exit_balance', scope },
    latestActivity: { entries: movement('entry_crossings', 3), exits: movement('exit_crossings', 1) },
    businessDayTotals: { entries: movement('entry_crossings', 15), exits: movement('exit_crossings', 3) },
  };
}

function demoLobby(): OperatorSiteFacts {
  return {
    responseVersion: 'operator.site-facts.v1', tenantId: 'demo', siteId: 'demo-lobby', siteLabel: 'Demo Lobby',
    reportingTime: { status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null,
      window: null, reason: 'not_configured' },
    areas: [area('count-area', 'Reception', 0), area('unconfigured-area', 'North hall', null)],
    boundaries: [boundary()],
  };
}

function recorded(): Extract<RecordedCrossingActivity, { status: 'available' }> {
  return {
    responseVersion: 'analytics.recorded-crossings.v1', status: 'available', tenantId: 'demo', siteId: 'demo-lobby',
    fromInclusive: '2026-10-30T00:00:00.000Z', toExclusive: '2026-10-30T03:00:00.000Z', timezone: 'Asia/Kolkata',
    observedAt: '2026-10-30T02:00:00.000Z', coverage: 'partial', entries: 5, exits: 2,
    buckets: [{ fromInclusive: '2026-10-30T01:00:00.000Z', toExclusive: '2026-10-30T02:00:00.000Z', label: '06:30', entries: 5, exits: 2 }],
  };
}

describe('OperatorFactsPanel site total and selected areas', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let facts: OperatorSiteFacts;
  const render = async (props: Partial<React.ComponentProps<typeof OperatorFactsPanel>> = {}) => {
    await act(async () => root.render(React.createElement(OperatorFactsPanel, {
      siteId: facts.siteId, facts, expectedTenantId: 'demo', loading: false, error: null, ...props,
    })));
  };
  const value = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const openAreas = async () => {
    const trigger = host.querySelector('[role="combobox"]')!;
    await act(async () => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  };
  const choose = async (name: string, keyboard = false) => {
    await openAreas();
    const option = Array.from(document.querySelectorAll('[role="option"]')).find((node) => node.textContent === name);
    expect(option).toBeDefined();
    await act(async () => {
      if (keyboard) option!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      else option!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };
  const search = async (query: string) => {
    const input = host.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => { input.value = query; Simulate.change(input); });
  };

  beforeEach(() => {
    clearOperatorReadingSnapshots();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockLocale = 'en'; facts = demoLobby();
    HTMLElement.prototype.scrollIntoView = jest.fn();
    HTMLElement.prototype.hasPointerCapture = jest.fn(() => false);
    HTMLElement.prototype.releasePointerCapture = jest.fn();
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  const withoutExactTotals = () => {
    for (const fact of Object.values(facts.boundaries[0].businessDayTotals)) {
      fact.status = 'unavailable'; fact.value = null; fact.quality = { state: 'unknown', reason: 'coverage_missing' };
    }
  };

  it('shows partial recorded activity independently without claiming exact daily totals or changing the site estimate', async () => {
    withoutExactTotals();
    await render({ recordedActivity: recorded() });
    expect(value('recorded-crossing-entries')?.textContent).toBe('5');
    expect(value('recorded-crossing-exits')?.textContent).toBe('2');
    expect(host.textContent).toContain('Recorded today');
    expect(host.textContent).toContain('Counts cover the lines and times with readings.');
    expect(host.textContent).toContain('Recorded through');
    expect(value('boundary-fact-site:demo-lobby-day-entries')).toBeNull();
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
    await render({ recordedActivity: recorded(), error: 'internal diagnostic' });
    expect(value('recorded-crossing-entries')?.textContent).toBe('5');
    expect(host.textContent).not.toContain('internal diagnostic');
  });

  it('preserves verified reporting-day totals when independent recorded history is partial', async () => {
    await render({ recordedActivity: recorded() });
    expect(value('boundary-fact-site:demo-lobby-day-entries')?.textContent).toBe('15');
    expect(value('recorded-crossing-counts')).toBeNull();
  });

  it('keeps actual recorded zero and labels longer periods honestly', async () => {
    withoutExactTotals();
    await render({ recordedActivity: { ...recorded(), entries: 0, exits: 0 }, recordedRange: 'Week' });
    expect(value('recorded-crossing-entries')?.textContent).toBe('0');
    expect(value('recorded-crossing-exits')?.textContent).toBe('0');
    expect(host.textContent).toContain('Recorded in this period');
  });

  it.each(['tenantId', 'siteId'])('ignores recorded counts for another %s while keeping independent readings', async (field) => {
    withoutExactTotals();
    await render({ recordedActivity: { ...recorded(), [field]: 'other' } });
    expect(value('recorded-crossing-counts')).toBeNull();
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
  });

  it('keeps saved activity visible when current site facts fail, with explicit tenant scope', async () => {
    await render({ facts: null, error: 'unavailable', recordedActivity: recorded(), expectedTenantId: 'demo' });
    expect(value('operator-facts-unavailable')).not.toBeNull();
    expect(value('recorded-crossing-entries')?.textContent).toBe('5');
    expect(host.textContent).toContain('Recorded through');
    await render({ facts: null, error: 'unavailable', recordedActivity: recorded(), expectedTenantId: 'other' });
    expect(value('recorded-crossing-counts')).toBeNull();
  });
  it('never displays a same-site owner reading when the current tenant is missing or different', async () => {
    await render({ expectedTenantId: undefined });
    expect(value('boundary-fact-site:demo-lobby-estimate')).toBeNull();
    await render({ expectedTenantId: 'other' });
    expect(value('boundary-fact-site:demo-lobby-estimate')).toBeNull();
    await render({ expectedTenantId: 'demo' });
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
  });

  it('shows one authoritative site total and asks for an area instead of rendering every count', async () => {
    await render();
    expect(host.querySelectorAll('[data-testid="site-total-summary"]')).toHaveLength(1);
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
    expect(host.textContent).toContain('Demo Lobby');
    expect(host.textContent).toContain('Select an area to see its latest reading.');
    expect(host.querySelectorAll('article')).toHaveLength(1);
    expect(value('area-fact-count-area-value')).toBeNull();
    expect(value('area-fact-unconfigured-area-value')).toBeNull();
  });

  it('keeps overlapping area readings separate and never substitutes their sum for the site total', async () => {
    facts.areas = [area('reception', 'Reception', 70), area('lobby', 'Lobby', 50)];
    facts.boundaries = [boundary(87)];
    await render(); await choose('Reception');
    expect(value('area-fact-reception-value')?.textContent).toBe('70');
    expect(value('area-fact-lobby-value')).toBeNull();
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('87');
    await choose('Lobby');
    expect(value('area-fact-lobby-value')?.textContent).toBe('50');
    expect(value('area-fact-reception-value')).toBeNull();
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('87');
    expect(host.querySelectorAll('article')).toHaveLength(2);
    expect(host.textContent).not.toContain('120');
  });

  it('retains the selected named area across navigation only in its authorized scope', async () => {
    const readingScope = 'demo:actor:session-a';
    activateOperatorReadingScope(readingScope, 'policy-a');
    await render({ readingScope, accessPolicy: 'policy-a' }); await choose('Reception');
    await act(async () => root.unmount()); root = createRoot(host);
    await render({ readingScope, accessPolicy: 'policy-a', loading: true });
    expect(value('area-fact-count-area-value')?.textContent).toBe('0');
    expect(value('area-fact-count-area-value')?.getAttribute('data-status')).toBe('stale');
    expect(host.textContent).toContain('Last recorded');
    await act(async () => root.unmount()); root = createRoot(host);
    activateOperatorReadingScope('demo:actor:session-b', 'policy-a');
    await render({ readingScope: 'demo:actor:session-b', accessPolicy: 'policy-a' });
    expect(value('area-fact-count-area-value')).toBeNull();
  });

  it('lets the user search by name and select using the keyboard, including a recorded zero', async () => {
    await render(); await search('rEcEp'); await choose('Reception', true);
    expect(value('area-fact-count-area-value')?.textContent).toBe('0');
    expect(value('area-fact-count-area-value')?.getAttribute('data-status')).toBe('available');
    expect(value('area-fact-count-area-observed')?.textContent).toContain('Sep 25, 2026');
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
  });

  it('keeps a missing area reading unavailable while the site total remains valid', async () => {
    await render(); await choose('North hall');
    expect(value('area-fact-unconfigured-area-value')?.textContent).toBe('Unavailable');
    expect(value('area-fact-unconfigured-area-value')?.getAttribute('data-status')).toBe('unavailable');
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
  });

  it('bounds visible matches and keeps the selected count while searching other names', async () => {
    facts.areas = Array.from({ length: 80 }, (_, index) => area(`area-${index}`, `Area ${index}`, index));
    await render(); await openAreas();
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(50);
    const option = document.querySelector('[role="option"]')!;
    await act(async () => option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await search('Area 79'); await choose('Area 79');
    expect(value('area-fact-area-79-value')?.textContent).toBe('79');
    await search('missing area');
    expect(host.textContent).toContain('No areas match your search.');
    expect(host.querySelector('[role="combobox"]')?.hasAttribute('disabled')).toBe(true);
    expect(host.querySelector('[role="combobox"]')?.textContent).toBe('Area 79');
    expect(value('area-fact-area-79-value')?.textContent).toBe('79');
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
  });

  it.each([false, true])('preserves selected old readings during refresh failure or loading=%s', async (loading) => {
    await render(); await choose('Reception');
    await render({ loading, error: loading ? null : 'MongoServerSelectionError: private diagnostic' });
    expect(host.textContent).toContain('Updates temporarily delayed');
    expect(host.textContent).toContain('Last recorded');
    expect(host.textContent).toContain('Last reading');
    expect(value('area-fact-count-area-value')?.getAttribute('data-status')).toBe('stale');
    expect(value('area-fact-count-area-value')?.textContent).toBe('0');
    expect(host.textContent).not.toContain('MongoServerSelectionError');
    expect(value('operator-facts-loading')).toBeNull();
  });

  it('clears selected areas when their source is withdrawn, even if it later returns', async () => {
    await render(); await choose('Reception');
    const original = facts.areas[0]; facts = { ...facts, areas: facts.areas.slice(1) };
    await render(); expect(value('area-fact-count-area-value')).toBeNull();
    facts = { ...facts, areas: [original, ...facts.areas] }; await render();
    expect(value('area-fact-count-area-value')).toBeNull();
  });

  it('labels a source-marked old reading with its timestamp even after a successful request', async () => {
    facts.areas[0].quality = { state: 'stale' };
    facts.boundaries[0].mallOccupancyEstimate.quality = { state: 'stale' };
    await render(); await choose('Reception');
    expect(value('area-fact-count-area-value')?.getAttribute('data-status')).toBe('stale');
    expect(value('boundary-fact-site:demo-lobby-estimate')?.getAttribute('data-status')).toBe('stale');
    expect(host.textContent).toContain('Last recorded');
    expect(host.textContent).toContain('Last reading');
    expect(host.textContent).toContain('Sep 25, 2026');
    expect(value('area-fact-count-area')?.textContent?.match(/Last recorded/g)).toHaveLength(1);
    expect(value('area-fact-count-area-observed')).toBeNull();
  });

  it('accepts an authoritative legacy mall scope only for the selected site', async () => {
    facts.boundaries = [boundary(12, { kind: 'mall', id: facts.siteId, label: facts.siteLabel })];
    await render();
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
    expect(host.querySelectorAll('[data-testid="site-total-summary"]')).toHaveLength(1);
  });

  it.each(['site', 'tenant'])('clears search and selection when the %s changes, including reused area IDs', async (change) => {
    await render(); await search('Reception'); await choose('Reception');
    if (change === 'site') {
      await render({ siteId: 'other-site', facts });
      expect(host.textContent).not.toContain('Reception');
      expect(host.textContent).not.toContain('Demo Lobby');
      facts = { ...demoLobby(), siteId: 'other-site', siteLabel: 'Other Site' };
    } else {
      facts = { ...demoLobby(), tenantId: 'other-tenant',
        areas: demoLobby().areas.map((fact) => ({ ...fact, tenantId: 'other-tenant' })) };
      await render();
      expect(host.querySelector('input[type="search"]')).toBeNull();
    }
    await render({ expectedTenantId: facts.tenantId });
    expect((host.querySelector('input[type="search"]') as HTMLInputElement).value).toBe('');
    expect(value('area-fact-count-area-value')).toBeNull();
  });

  it.each(['missing', 'foreign site', 'floor', 'ambiguous'])('withholds a %s site total instead of selecting or adding other counts', async (kind) => {
    if (kind === 'missing') facts.boundaries = [];
    if (kind === 'foreign site') facts.boundaries = [boundary(999, { kind: 'site', id: 'foreign-site', label: 'Foreign' })];
    if (kind === 'floor') facts.boundaries = [boundary(999, { kind: 'floor', id: facts.siteId, label: 'Floor' })];
    if (kind === 'ambiguous') facts.boundaries.push({ ...boundary(999), boundarySetId: 'another-set' });
    await render(); await choose('Reception');
    expect(value('whole-site-estimate-value')?.textContent).toBe('Unavailable');
    expect(value('area-fact-count-area-value')?.textContent).toBe('0');
    expect(host.querySelectorAll('[data-testid="site-total-summary"]')).toHaveLength(1);
    expect(host.textContent).not.toContain('999');
  });

  it('keeps an empty area catalogue separate from the available site total', async () => {
    facts.areas = []; await render();
    expect(host.textContent).toContain('No named counting areas are available');
    expect(value('boundary-fact-site:demo-lobby-estimate')?.textContent).toBe('12');
    expect(host.querySelector('[role="combobox"]')).toBeNull();
  });

  it('keeps missing site data unavailable instead of rendering a zero', async () => {
    await render({ facts: null, error: 'unavailable' });
    expect(value('operator-facts-unavailable')).not.toBeNull();
    expect(host.textContent).toContain('No current reading is available.');
    expect(value('site-total-summary')).toBeNull();
  });

  it('shows separate named readings in area mode even without site reporting or an estimate', async () => {
    facts.areas = [area('entrance', 'Entrance', 3), area('reception', 'Reception', 0)];
    facts.boundaries = [];
    await render({ areasOnly: true });
    await search('entr'); await choose('Entrance');
    expect(value('area-fact-entrance-value')?.textContent).toBe('3');
    await search('recep'); await choose('Reception');
    expect(value('area-fact-reception-value')?.textContent).toBe('0');
    expect(value('area-fact-entrance-value')).toBeNull();
    expect(value('site-total-summary')).toBeNull();
    expect(value('reporting-time-policy')).toBeNull();
  });

  it('distinguishes initial loading, no areas, and translated reading reasons', async () => {
    await render({ areasOnly: true, facts: null, loading: true });
    expect(value('operator-facts-loading')).not.toBeNull();
    facts.areas = [];
    await render({ areasOnly: true });
    expect(value('operator-facts-empty')).not.toBeNull();

    facts.areas = [{ ...area('lobby', 'Lobby', null), reason: 'direct_reading_missing' }];
    await render({ areasOnly: true }); await choose('Lobby');
    expect(value('area-fact-lobby-value')?.textContent).toBe('Unavailable');
    expect(value('area-fact-lobby-value-reason')?.textContent).toBe('No area reading has arrived yet.');
    facts.areas = [{ ...facts.areas[0], reason: 'raw-internal-identifier' }];
    await render({ areasOnly: true });
    expect(value('area-fact-lobby-value-reason')?.textContent).toBe('The verified source did not return a usable answer.');
    expect(host.textContent).not.toContain('raw-internal-identifier');
  });

  it('forgets a retained area that was retired while the panel was unmounted', async () => {
    const readingScope = 'demo:actor:session-a';
    const props = { areasOnly: true, readingScope, accessPolicy: 'policy-a' };
    activateOperatorReadingScope(readingScope, props.accessPolicy);
    await render(props); await choose('Reception');
    await act(async () => root.unmount()); root = createRoot(host);
    const original = facts;
    facts = { ...facts, areas: [] };
    await render(props);
    await act(async () => root.unmount()); root = createRoot(host);
    facts = original;
    await render(props);
    expect(value('area-fact-count-area-value')).toBeNull();
  });

  it.each(['actor', 'policy'])('clears a mounted selection on %s change even when an area ID matches', async (change) => {
    const before = { areasOnly: true, readingScope: 'demo:actor:session-a', accessPolicy: 'policy-a' };
    activateOperatorReadingScope(before.readingScope, before.accessPolicy);
    await render(before); await choose('Reception');
    const after = change === 'actor' ? { ...before, readingScope: 'demo:actor:session-b' }
      : { ...before, accessPolicy: 'policy-b' };
    activateOperatorReadingScope(after.readingScope, after.accessPolicy);
    await render(after);
    expect(value('area-fact-count-area-value')).toBeNull();
  });

  it('uses the matching Arabic names and right-to-left controls', async () => {
    mockLocale = 'ar'; await render();
    const messages = require('../../i18n/messages/ar.json').analytics.operatorFacts;
    expect(value('operator-facts-panel')?.getAttribute('dir')).toBe('rtl');
    expect(host.textContent).toContain(messages.siteTotal);
    expect(host.querySelector('input[type="search"]')?.getAttribute('placeholder')).toBe(messages.searchAreasPlaceholder);
    await choose('Reception');
    expect(value('area-fact-count-area-value')?.textContent).toBe(new Intl.NumberFormat('ar').format(0));
  });
});
