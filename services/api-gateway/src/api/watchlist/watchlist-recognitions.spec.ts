import { of } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import type { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { AppI18nService } from '../../i18n/app-i18n.service';
import { WatchlistService } from './watchlist.service';
import type { WatchlistRecognition } from '@veyviz/contracts/dist/watchlist-recognition-v1';

describe('Watchlist recognition machine admission', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'watchlist-fixture-token'; });
  afterEach(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  const recognition: WatchlistRecognition = {
    contractVersion: 'watchlist.recognition.v1',
    recognitionId: 'recognition-1',
    tenantId: 'customer-a',
    registryId: 'camera-a',
    personId: 'person-a',
    observedAt: '2026-11-27T00:00:00.000Z',
    similarity: 0.43,
    source: { instanceId: 'run-1', modelVersion: 'test' },
  };
  const machine = {
    principalType: 'client', authnMethod: 'service-client-mtls',
    tenantId: 'customer-a', sub: 'ai-a',
  } as RequestUser;

  function fixture(cameras: string[]) {
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(cameras);
    const service = new WatchlistService({} as AppI18nService,
      { resolveAllowedCameraIds } as unknown as PermissionsResolverService);
    const send = jest.fn().mockReturnValue(of({
      data: { recognitionId: recognition.recognitionId, result: 'saved', savedAt: recognition.observedAt, alert: { state: 'pending' } },
    }));
    Reflect.set(service, 'createWatchlistClient', () => ({ send, close: jest.fn() }));
    return { service, send, resolveAllowedCameraIds };
  }

  it('routes an authorized sighting directly to Watchlist', async () => {
    const { service, send, resolveAllowedCameraIds } = fixture(['camera-a']);
    await expect(service.ingestRecognition('customer-a', recognition, machine)).resolves.toMatchObject({
      data: { recognitionId: 'recognition-1', result: 'saved' },
    });
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
      'customer-a', 'client', ['ai-a'], 'watchlist.recognitions.ingest', undefined, undefined, { operation: 'mutation' },
    );
    expect(send).toHaveBeenCalledWith({ cmd: 'watchlist.recognitions.ingest.v1' },
      expect.objectContaining({ tenantId: 'customer-a', body: recognition }));
  });

  it('refuses a different customer, a human caller, and an unassigned camera before calling Watchlist', async () => {
    const { service, send } = fixture(['camera-b']);
    await expect(service.ingestRecognition('customer-b', recognition, machine)).rejects.toThrow('customer machine certificate');
    await expect(service.ingestRecognition('customer-a', recognition, { ...machine, principalType: 'user' })).rejects.toThrow('customer machine certificate');
    await expect(service.ingestRecognition('customer-a', recognition, machine)).rejects.toThrow('camera access denied');
    expect(send).not.toHaveBeenCalled();
  });
});
