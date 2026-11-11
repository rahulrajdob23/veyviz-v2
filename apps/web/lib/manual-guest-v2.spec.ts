import { createGuestV2, guestIdentitiesV2, arriveGuestV2 } from './manual-guest';
import { authenticatedFetch } from './authenticated-fetch';

jest.mock('./authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const response = (value: unknown) => ({ ok: true, json: async () => value }) as Response;

it('sends guest particulars in the scoped body with no caller-selected host', async () => {
  const body = { siteId: 'site', areaId: 'area', commandId: 'command', visitRef: `v_${'a'.repeat(32)}`,
    expectedFrom: '2026-11-04T09:00:00.000Z', expectedUntil: '2026-11-04T10:00:00.000Z',
    hostMode: 'current_staff' as const, particulars: { displayName: 'Example Guest' } };
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ id: 'visit:one', state: 'expected', version: 1 }));
  await createGuestV2('scope', body);
  expect(authenticatedFetch).toHaveBeenCalledWith('scope', '/web-api/operations-ledger/v2/guest-visits',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }));
});

it('records an explicit package observation as part of the scoped arrival action', async () => {
  const body = { siteId: 'site', areaId: 'area', visitId: 'visit:one', commandId: 'arrival', expectedVersion: 1, packagePresent: true };
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response({ id: 'visit:one', state: 'arrived', version: 2 }));
  await arriveGuestV2('scope', body);
  expect(authenticatedFetch).toHaveBeenCalledWith('scope', '/web-api/operations-ledger/v2/guest-visits/arrive',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }));
});

it('rejects identity readback for a different area', async () => {
  jest.mocked(authenticatedFetch).mockResolvedValueOnce(response([{ visitId: 'visit:one', visitRef: `v_${'a'.repeat(32)}`,
    siteId: 'site', areaId: 'other', state: 'expected', version: 1, expectedFrom: '2026-11-04T09:00:00.000Z',
    expectedUntil: '2026-11-04T10:00:00.000Z', hostMode: 'current_staff', particulars: { displayName: 'Example Guest' },
    retentionUntil: '2026-11-07T09:00:00.000Z', timeline: [] }]));
  await expect(guestIdentitiesV2('scope', 'site', 'area')).rejects.toMatchObject({ status: 503 });
});
