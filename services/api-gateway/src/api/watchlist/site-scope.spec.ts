jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { WatchlistService } from './watchlist.service';

describe('Watchlist site forwarding and IAM scope', () => {
  const prior = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'scope-test'; });
  afterAll(() => { if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior; });
  it('forwards only the server resolved camera grant alongside siteId', async () => {
    const send = jest.fn().mockReturnValue(of({ data: ['catalog'], matches: [] }));
    const close = jest.fn(); (createInternalTcpClient as jest.Mock).mockReturnValue({ send, close });
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['camera-a']);
    const service = new WatchlistService({ currentLocale: () => 'en' } as never, { resolveAllowedCameraIds } as never);
    await service.list('t', 'site-a', { sub: 'u', tenantId: 't', principalType: 'user' } as never, '127.0.0.1');
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('t', 'user', ['u'], 'watchlist.people.read', '127.0.0.1');
    expect(send).toHaveBeenCalledWith({ cmd: 'watchlist.list' }, expect.objectContaining({ tenantId: 't', siteId: 'site-a', allowedCameraIds: ['camera-a'] }));
    expect(close).toHaveBeenCalled();
  });
  it('never forwards unscoped matches from an absent principal', async () => {
    const send = jest.fn().mockReturnValue(of({ data: [] })); (createInternalTcpClient as jest.Mock).mockReturnValue({ send, close: jest.fn() });
    const resolveAllowedCameraIds = jest.fn();
    const service = new WatchlistService({ currentLocale: () => 'en' } as never, { resolveAllowedCameraIds } as never);
    await service.list('t', 'site-a');
    expect(send).toHaveBeenCalledWith({ cmd: 'watchlist.list' }, expect.objectContaining({ allowedCameraIds: [] }));
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
  });
});
