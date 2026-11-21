import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from '../auth/tenant-capability-access';
import { WebSocket } from 'ws';
import { RealtimeWsService, type TenantWebSocket } from './realtime-ws.service';

describe('committed incident response invalidation', () => {
  it('requires every contributor and strips the private camera envelope', async () => {
    const service = new RealtimeWsService();
    const client = (cameraIds:string[],tenantId='tenant',ticketScope:TenantWebSocket['ticketScope']='alerts') => ({
      readyState:WebSocket.OPEN,tenantId,ticketScope,isAuthenticated:true,principalSub:'reader',
      permissionCameraIds:{'alerts.alerts.read':new Set(cameraIds)},send:jest.fn(),
    });
    const allowed=client(['a','b']), partial=client(['a']), foreign=client(['a','b'],'foreign'), dashboard=client(['a','b'],'tenant','dashboard');
    service.setServer({clients:new Set([allowed,partial,foreign,dashboard])} as never);
    const handle = (payload:Record<string,unknown>) => service['handleAlertEvent'](JSON.stringify({kind:'incident_response_changed',tenantId:'tenant',payload}));
    const payload={incidentId:'incident',revision:2,ts:1000,registryIds:['a','b'],private:'not relayed'};
    await handle(payload);
    expect(allowed.send).toHaveBeenCalledWith(JSON.stringify({kind:'incident_response_changed',incidentId:'incident',revision:2,ts:1000}));
    for(const denied of [partial,foreign,dashboard])expect(denied.send).not.toHaveBeenCalled();
    // Current socket authorization loss fences later pushes without exposing a row.
    allowed.permissionCameraIds['alerts.alerts.read'].delete('b');
    await handle({...payload,revision:3});
    for(const registryIds of [[],['a','a'],['a',7],undefined])await handle({...payload,registryIds});
    await handle({...payload,revision:0});
    expect(allowed.send).toHaveBeenCalledTimes(1);
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
