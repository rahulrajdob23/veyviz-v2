import { of } from 'rxjs';
import { WatchlistDomainService } from './watchlist.service';

describe('Watchlist match site ownership', () => {
  const prior = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'site-test-token'; });
  afterAll(() => { if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior; });
  const cameras = [
    { tenantId: 't', id: 'a-cam', cameraId: 'local-a', siteId: 'a' },
    { tenantId: 't', id: 'b-cam', cameraId: 'local-b', siteId: 'b' },
  ];
  const setup = () => {
    const list = jest.fn().mockResolvedValue({ data: ['tenant-person'], summary: { total: 1 } });
    const send = jest.fn(({ cmd }) => of(cmd === 'sites.list'
      ? { data: [{ tenantId: 't', id: 'a' }, { tenantId: 't', id: 'b' }] }
      : { data: cameras, meta: { page: 1, limit: 200 } }));
    return { list, send, service: new WatchlistDomainService({ list } as never, {} as never, {} as never, { send } as never) };
  };
  it.each(['a', 'b'])('intersects site %s with caller camera grants without narrowing people', async (siteId) => {
    const { service, list } = setup();
    const response = await service.list({ tenantId: 't', internalToken: 'site-test-token', siteId, allowedCameraIds: ['a-cam', 'b-cam'] });
    expect(list).toHaveBeenCalledWith('t', [siteId + '-cam', 'local-' + siteId]);
    expect(response).toEqual({ data: ['tenant-person'], summary: { total: 1 } });
  });
  it('returns no selected-site matches for a grant on the other site', async () => {
    const { service, list } = setup();
    await service.list({ tenantId: 't', internalToken: 'site-test-token', siteId: 'a', allowedCameraIds: ['b-cam'] });
    expect(list).toHaveBeenCalledWith('t', []);
  });
  it.each([[], undefined])('fails closed for an empty or absent grant', async (allowedCameraIds) => {
    const { service, list, send } = setup();
    await service.list({ tenantId: 't', internalToken: 'site-test-token', siteId: 'a', allowedCameraIds });
    expect(list).toHaveBeenCalledWith('t', []); expect(send).not.toHaveBeenCalled();
  });
});
