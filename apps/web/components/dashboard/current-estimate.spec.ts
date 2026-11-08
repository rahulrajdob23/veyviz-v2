/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { selectCurrentSiteEstimate } from './current-estimate';
import type { OperatorSiteFacts } from '@/lib/operator-facts';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));

const now = Date.parse('2026-11-08T10:00:00Z');
const fact = {
  tenantId: 'tenant-a', scope: { kind: 'site', id: 'site-a' },
  status: 'available', quality: { state: 'good' }, value: 0,
  observedAt: '2026-11-08T09:59:00Z',
};
const facts = {
  tenantId: 'tenant-a', siteId: 'site-a', boundaries: [{ mallOccupancyEstimate: fact }],
} as unknown as OperatorSiteFacts;
const input = {
  facts, siteId: 'site-a', tenantId: 'tenant-a', authenticatedScope: 'session-a',
  permitted: true, loading: false, error: null, now,
};

describe('current site estimate', () => {
  it('shows the current owner zero without depending on a history response', () => {
    expect(selectCurrentSiteEstimate(input)).toEqual({ value: 0, observedAt: fact.observedAt });
  });

  it('renders current zero while history is still loading', async () => {
    const { MallOccupancyCard } = await import('./hub-dashboard');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    const current = selectCurrentSiteEstimate(input);
    await act(async () => root.render(React.createElement(MallOccupancyCard, {
      current: current?.value ?? null, observedAt: current?.observedAt ?? null,
      history: [], lastReading: null, reconnecting: false, incomplete: false,
      siteSelectionRequired: false, loading: true,
    })));
    expect(host.querySelector('h2')?.textContent).toBe('0');
    expect(host.textContent).toContain('occupancy.observedAt');
    expect(host.textContent).not.toContain('occupancy.lastRecorded');
    await act(async () => root.unmount());
  });

  it.each([
    { tenantId: 'tenant-b' }, { siteId: 'site-b' }, { authenticatedScope: null },
    { permitted: false }, { loading: true }, { error: 'unavailable' },
  ])('does not expose current data when its authorization or selection is invalid: %o', (change) => {
    expect(selectCurrentSiteEstimate({ ...input, ...change })).toBeNull();
  });

  it('rejects stale, future, unavailable and ambiguous facts instead of inventing zero', () => {
    for (const change of [
      { observedAt: '2026-11-08T09:55:00Z' }, { observedAt: '2026-11-08T10:01:00Z' },
      { status: 'unavailable', value: null }, { quality: { state: 'stale' } },
      { tenantId: 'tenant-b' }, { scope: { kind: 'site', id: 'site-b' } },
    ]) {
      const changed = { ...facts, boundaries: [{ mallOccupancyEstimate: { ...fact, ...change } }] } as unknown as OperatorSiteFacts;
      expect(selectCurrentSiteEstimate({ ...input, facts: changed })).toBeNull();
    }
    expect(selectCurrentSiteEstimate({ ...input, facts: { ...facts, boundaries: [...facts.boundaries, ...facts.boundaries] } })).toBeNull();
  });
});
