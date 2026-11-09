/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readRecordingPage, useRecordingWorkspaceData } from './use-recording-workspace-data';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { catalogItem, catalogMeta } from './catalog-test-data';
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope: string | null = 'tenant-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const row = { id: 'rec-1', cameraId: 'camera-1', siteId: 'site-1', tStart: 0, tEnd: 60000, hasMedia: true, label: 'Saved name', vaultKey: 'private/object' };

it('retains total/paging and epoch zero while excluding private locators', () => {
  const result = readRecordingPage({ data: [row], meta: { page: 1, limit: 50, total: 51 } });
  expect(result.hasNextPage).toBe(true); expect(result.total).toBe(51);
  expect(result.segments[0]).toMatchObject({ siteId: 'site-1', start: '1970-01-01T00:00:00.000Z', label: 'Saved name', hasMedia: true });
  expect(result.segments[0]).not.toHaveProperty('vaultKey');
  expect(readRecordingPage({ data: [row], meta: { page: 2, limit: 50, total: 51 } }).hasNextPage).toBe(false);
});
it('keeps an unknown total distinct from empty history and permits legacy full-page continuation', () => {
  expect(readRecordingPage({ data: [] }).total).toBeNull();
  expect(readRecordingPage({ data: Array.from({ length: 50 }, () => row) }).hasNextPage).toBe(true);
});
it('retains explicit owner continuation independently of an unknown total', () => {
  const fullPage = Array.from({ length: 50 }, () => row);
  expect(readRecordingPage({ data: fullPage, meta: { hasNextPage: false } })).toMatchObject({ total: null, hasNextPage: false });
  expect(readRecordingPage({ data: [], meta: { hasNext: true } }).hasNextPage).toBe(true);
});
it.each([null, {}, { data: null }, { data: [null] }, { data: [{ ...row, id: '', cameraId: '' }] }, { data: [{ ...row, tEnd: -1 }] }, { data: [{ ...row, tStart: Infinity }] }])('rejects malformed/incomplete history instead of reporting an empty result: %p', payload => {
  expect(() => readRecordingPage(payload)).toThrow();
});

it('aborts old pages/scopes and prevents late responses from exposing prior tenant metadata', async () => {
  const host = document.createElement('div'); const root = createRoot(host);
  let latest: ReturnType<typeof useRecordingWorkspaceData>;
  function Harness({ cameraId }: { cameraId: string }) { latest = useRecordingWorkspaceData({ cameraId }); return <span>{latest.segments.map(item => item.id).join(',')}</span>; }
  const pending: Array<{ resolve: (response: Response) => void; signal: AbortSignal }> = [];
  jest.mocked(authenticatedFetch).mockImplementation((_scope, _url, init) => new Promise(resolve => pending.push({ resolve, signal: init!.signal as AbortSignal })));
  const reply = (index: number, id: string) => pending[index].resolve({ ok: true, json: async () => ({ data: [catalogItem({ id })], meta: catalogMeta }) } as Response);
  try {
    await act(async () => root.render(<Harness cameraId="camera-1" />)); reply(0, 'a'); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(host.textContent).toBe('a'); await act(async () => latest!.setPage(2));
    expect(String(jest.mocked(authenticatedFetch).mock.calls.at(-1)?.[1])).toContain('cursor=cursor-2');
    expect(pending[0].signal.aborted).toBe(true);
    mockScope = 'tenant-b'; await act(async () => root.render(<Harness cameraId="camera-1" />));
    expect(host.textContent).toBe(''); expect(pending[1].signal.aborted).toBe(true);
    reply(1, 'stale-a'); reply(2, 'b'); await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(host.textContent).toBe('b');
    await act(async () => root.render(<Harness cameraId="camera-2" />)); expect(latest!.page).toBe(1); expect(host.textContent).toBe('');
    expect(String(jest.mocked(authenticatedFetch).mock.calls.at(-1)?.[1])).toContain('/web-api/recording-catalog?');
    expect(String(jest.mocked(authenticatedFetch).mock.calls.at(-1)?.[1])).not.toContain('cursor=');
    mockScope = 'tenant-a'; await act(async () => root.render(<Harness cameraId="camera-1" />));
    expect(latest!.page).toBe(1);
    expect(String(jest.mocked(authenticatedFetch).mock.calls.at(-1)?.[1])).not.toContain('cursor=');
  } finally { await act(async () => root.unmount()); host.remove(); mockScope = 'tenant-a'; jest.resetAllMocks(); }
});
