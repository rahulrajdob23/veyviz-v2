/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useOperatorFacts } from './use-operator-facts';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { clearOperatorReadingSnapshots } from '@/lib/operator-reading-cache';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'scope-current' }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
const fetchMock = jest.mocked(authenticatedFetch);
const facts = (tenantId: string) => ({ responseVersion: 'operator.site-facts.v1', tenantId, siteId: 'site-a', siteLabel: 'Site',
  reportingTime: { status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null, window: null, reason: 'not_configured' },
  areas: [{ responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId, metric: 'area_people_count', unit: 'people', calculation: 'direct_reading',
    scope: { kind: 'named_area', id: 'area-a', label: 'Area' }, status: 'available', value: 0, observedAt: '2026-10-29T10:00:00.000Z',
    businessDate: null, timezone: null, timePolicyVersion: null, quality: { state: 'good' },
    source: { perimeterOrBoundaryIds: ['area-a'], methodVersion: 'v2', exactness: 'direct_observation' } }], boundaries: [] });
function View({ tenant, history }: { tenant: string; history: string }) {
  const { facts: current } = useOperatorFacts('site-a', 'allowed', tenant);
  return <output>{current?.areas[0]?.value ?? 'unavailable'}|{history}</output>;
}
it('retains tenant B zero and independent history when tenant A JSON finishes late', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });
  clearOperatorReadingSnapshots(); fetchMock.mockReset();
  let finish!: (value: unknown) => void;
  const jsonA = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: jsonA } as unknown as Response)
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => facts('tenant-b') } as unknown as Response);
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => { root.render(<View tenant="tenant-a" history="history-A" />); for (let i=0; i<8; i++) await Promise.resolve(); });
    expect(jsonA).toHaveBeenCalledTimes(1);
    await act(async () => { root.render(<View tenant="tenant-b" history="history-B" />); for (let i=0; i<8; i++) await Promise.resolve(); });
    expect(host.textContent).toBe('0|history-B');
    await act(async () => { finish(facts('foreign')); for (let i=0; i<8; i++) await Promise.resolve(); });
    expect(host.textContent).toBe('0|history-B');
  } finally { await act(async () => root.unmount()); host.remove(); fetchMock.mockReset(); clearOperatorReadingSnapshots(); }
});
