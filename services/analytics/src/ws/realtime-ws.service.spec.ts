import { WebSocket } from 'ws';
import { RealtimeWsService, type TenantWebSocket } from './realtime-ws.service';

describe('Analytics RealtimeWsService tenant isolation', () => {
  it('does not broadcast analytics events when tenant context is missing', () => {
    const service = new RealtimeWsService();
    const tenantClient = makeClient({ tenantId: 'tenant-a' });
    const otherTenantClient = makeClient({ tenantId: 'tenant-b' });
    service.setServer({ clients: new Set([tenantClient, otherTenantClient]) } as never);

    service.broadcast({ kind: 'analytics_update', items: [] });

    expect(tenantClient.send).not.toHaveBeenCalled();
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });

  it('broadcasts analytics events only to the matching tenant', () => {
    const service = new RealtimeWsService();
    const tenantClient = makeClient({ tenantId: 'tenant-a' });
    const otherTenantClient = makeClient({ tenantId: 'tenant-b' });
    service.setServer({ clients: new Set([tenantClient, otherTenantClient]) } as never);

    service.broadcast({ kind: 'analytics_update', items: [] }, 'tenant-a');

    expect(tenantClient.send).toHaveBeenCalledTimes(1);
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });
});

function makeClient(
  overrides: Partial<TenantWebSocket> = {},
): TenantWebSocket & { send: ReturnType<typeof jest.fn> } {
  return {
    readyState: WebSocket.OPEN,
    send: jest.fn(),
    ...overrides,
  } as unknown as TenantWebSocket & { send: ReturnType<typeof jest.fn> };
}
