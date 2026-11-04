import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { listConfigurations, listWorkflows } from './supervision-client';
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const fetchMock = jest.mocked(authenticatedFetch);
beforeEach(() => fetchMock.mockReset());
it('uses owner-scoped pagination and preserves an empty partial page cursor', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [], nextCursor: 'next', runtimeAvailable: false }) } as Response);
  expect(await listConfigurations('scope', 'cursor')).toMatchObject({ items: [], nextCursor: 'next' });
  expect(fetchMock).toHaveBeenCalledWith('scope', '/web-api/topology/supervision-configurations/list', expect.objectContaining({ method: 'POST', body: JSON.stringify({ limit: 10, cursor: 'cursor' }) }));
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ defaultAvailable: true, items: [], nextCursor: null }) } as Response);
  await listWorkflows('scope');
  expect(fetchMock).toHaveBeenCalledWith('scope', '/web-api/operations-ledger/v1/task-policies/list', expect.objectContaining({ body: JSON.stringify({ limit: 10 }) }));
});
it('rejects a response claiming runtime availability', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ items: [], nextCursor: null, runtimeAvailable: true }) } as Response);
  await expect(listConfigurations('scope')).rejects.toThrow();
});