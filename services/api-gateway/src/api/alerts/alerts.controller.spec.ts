import 'reflect-metadata';
import { AlertsController } from './alerts.controller';
import { DeliveryQuerySchema } from '../../dto/delivery-query.dto';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { AlertsListQuerySchema } from '../../dto/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AlertPreferencesPatchSchema, AlertTriageRequestSchema } from '@veyviz/contracts/dist/alerts-workspace';

describe('AlertsController workspace routes', () => {
  it('retains all workspace query fields through the HTTP DTO', () => {
    expect(AlertsListQuerySchema.parse({
      view: 'incidents', projection: 'summary', pagination: 'cursor', cursor: 'opaque-next',
      triageStatus: 'acknowledged', topologyKind: 'zone', topologyId: 'zone-1',
      olderCritical: 'false', windowMs: '7200000', category: 'suspicious',
      type: 'intrusion', severity: 'critical', cameraId: 'camera-1',
      siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', query: 'gate',
      from: '1000', to: '2000', limit: '25',
    })).toEqual({
      page: 1, limit: 25, view: 'incidents', projection: 'summary', pagination: 'cursor', cursor: 'opaque-next',
      triageStatus: 'acknowledged', topologyKind: 'zone', topologyId: 'zone-1',
      olderCritical: false, windowMs: 7200000, category: 'suspicious',
      type: 'intrusion', severity: 'critical', cameraId: 'camera-1',
      siteId: 'site-1', floorId: 'floor-1', zoneId: 'zone-1', query: 'gate', from: 1000, to: 2000,
    });
    for (const invalid of [
      { view: 'incidents', topologyKind: 'site' },
      { view: 'events', pagination: 'cursor' },
      { view: 'incidents', triageStatus: 'active' },
      { view: 'incidents', olderCritical: 'not-a-boolean' },
    ]) expect(AlertsListQuerySchema.safeParse(invalid).success).toBe(false);
  });

  it.each([
    ['facets', 'facets', RequestMethod.GET, 'alerts.alerts.read'],
    ['preferences', 'preferences', RequestMethod.GET, 'alerts.alerts.read'],
    ['updatePreferences', 'preferences', RequestMethod.PATCH, 'alerts.alerts.read'],
    ['transitionIncident', 'incidents/:incidentId/lifecycle', RequestMethod.PATCH, 'alerts.alerts.write'],
    ['incidentDeliveries', 'incidents/:incidentId/deliveries', RequestMethod.GET, 'alerts.alerts.read'],
  ] as const)('pins %s route, method and authorization metadata', (handler, path, method, permission) => {
    const route = AlertsController.prototype[handler];
    expect(Reflect.getMetadata(PATH_METADATA, route)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, route)).toBe(method);
    expect(Reflect.getMetadata(ROLES_KEY, route)).toEqual(['admin', 'viewer']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toEqual([permission]);
  });

  it('forwards facet, lifecycle and preferences calls with the authenticated tenant and principal', () => {
    const service = { facets: jest.fn(), transitionIncident: jest.fn(), preferences: jest.fn(), updatePreferences: jest.fn() };
    const controller = new AlertsController(service as never);
    const user = { sub: 'operator-1', tenantId: 'tenant-a' };
    const request = { user, socket: { remoteAddress: '10.0.0.8' } } as never;
    const query = AlertsListQuerySchema.parse({ view: 'incidents', pagination: 'cursor', triageStatus: 'new' });
    const triage = AlertTriageRequestSchema.parse({ targetStatus: 'resolved', expectedVersion: 3, idempotencyKey: 'triage-1' });
    const preferences = AlertPreferencesPatchSchema.parse({ expectedRevision: 5, idempotencyKey: 'prefs-1',
      operations: [{ op: 'pinType', type: 'intrusion' }] });
    controller.facets(query, 'tenant-a', request);
    controller.transitionIncident('incident-1', triage, 'tenant-a', request);
    controller.preferences('tenant-a', request);
    controller.updatePreferences(preferences, 'tenant-a', request);
    expect(service.facets).toHaveBeenCalledWith(query, 'tenant-a', user, '10.0.0.8');
    expect(service.transitionIncident).toHaveBeenCalledWith('incident-1', triage, 'tenant-a', user, '10.0.0.8');
    expect(service.preferences).toHaveBeenCalledWith('tenant-a', user, '10.0.0.8');
    expect(service.updatePreferences).toHaveBeenCalledWith(preferences, 'tenant-a', user, '10.0.0.8');
  });
});

describe('AlertsController incident list projection', () => {
  it('preserves the active incident filter and exact drilldown window', () => {
    expect(AlertsListQuerySchema.parse({
      view: 'incidents', projection: 'summary', timeBasis: 'detection_event_time',
      siteId: 'site-a', from: '1000', to: '2000', status: 'active', page: '2', limit: '50',
    })).toEqual({
      view: 'incidents', projection: 'summary', timeBasis: 'detection_event_time',
      siteId: 'site-a', from: 1000, to: 2000, status: 'active', page: 2, limit: 50,
    });
    expect(AlertsListQuerySchema.safeParse({ status: ' ' }).success).toBe(false);
    expect(AlertsListQuerySchema.safeParse({ status: 'x'.repeat(501) }).success).toBe(false);
  });

  it('accepts summary only for the incident view and preserves legacy defaults', () => {
    expect(AlertsListQuerySchema.parse({})).toEqual({ page: 1, limit: 50 });
    expect(AlertsListQuerySchema.parse({ view: 'incidents' })).toEqual({
      page: 1, limit: 50, view: 'incidents',
    });
    expect(AlertsListQuerySchema.parse({ view: 'incidents', projection: 'summary' }))
      .toEqual({ page: 1, limit: 50, view: 'incidents', projection: 'summary' });
    for (const query of [
      { projection: 'summary' },
      { view: 'events', projection: 'summary' },
      { view: 'incidents', projection: 'unknown' },
      { view: 'incidents', projection: 'summary', from: 2000, to: 1000 },
    ]) {
      expect(AlertsListQuerySchema.safeParse(query).success).toBe(false);
    }
  });

  it('forwards the validated summary request with the authenticated tenant and principal', () => {
    const list = jest.fn();
    const controller = new AlertsController({ list } as never);
    const query = AlertsListQuerySchema.parse({ view: 'incidents', projection: 'summary' });
    const user = { sub: 'scoped-reader', tenantId: 'tenant-a' };
    controller.list(query, 'tenant-a', { id: 'audit-id-1', user, ip: '127.0.0.8', socket: {} } as never);
    expect(list).toHaveBeenCalledWith(query, 'tenant-a', user, '127.0.0.8', 'audit-id-1');
  });

  it.each(['bad\nrequest', 'x'.repeat(129)])('omits an unsafe audit correlation ID %p', (id) => {
    const list = jest.fn();
    const controller = new AlertsController({ list } as never);
    const query = AlertsListQuerySchema.parse({ requestId: 'client-query-id' });
    const user = { sub: 'reader', tenantId: 'tenant-a' };
    controller.list(query, 'tenant-a', { id, user, ip: '127.0.0.8', socket: {} } as never);
    expect(query).not.toHaveProperty('requestId');
    expect(list).toHaveBeenCalledWith(query, 'tenant-a', user, '127.0.0.8', undefined);
  });
});

describe('AlertsController taxonomy route', () => {
  it('validates the incident delivery route ID before invoking the owner', () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, AlertsController, 'incidentDeliveries');
    const param = Object.values(args).find((value: any) => value.data === 'incidentId') as any;
    expect(param.pipes[0].transform('incident-1', { type: 'param' })).toBe('incident-1');
    for (const id of ['', 'bad/id', ' padded ', 'x'.repeat(201)]) {
      expect(() => param.pipes[0].transform(id, { type: 'param' })).toThrow();
    }
  });

  it('forwards incident delivery reads with only validated filters and the authenticated tenant/user', async () => {
    const listIncidentDeliveries = jest.fn().mockResolvedValue({ data: [] });
    const controller = new AlertsController({ listIncidentDeliveries } as never);
    const user = { sub: 'viewer-1', tenantId: 'tenant-a' };
    const query = DeliveryQuerySchema.parse({ channel: 'whatsapp', provider: 'meta', status: 'sent' });
    await expect(controller.incidentDeliveries('incident-1', query, 'tenant-a',
      { user, ip: '127.0.0.8' } as never)).resolves.toEqual({ data: [] });
    expect(listIncidentDeliveries).toHaveBeenCalledWith('incident-1', 'tenant-a', query, user, '127.0.0.8');
    expect(() => DeliveryQuerySchema.parse({ sourceIds: ['forged'] })).toThrow();
  });

  it('accepts Meta as a provider filter for delivery history', () => {
    expect(DeliveryQuerySchema.parse({ provider: 'meta' })).toEqual({
      provider: 'meta',
    });
  });

  it('uses the same read access metadata as the alerts page', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, AlertsController.prototype.taxonomy),
    ).toEqual(['admin', 'viewer']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, AlertsController.prototype.taxonomy),
    ).toEqual(['alerts.alerts.read']);
  });

  it('exposes tenant-scoped alert delivery proof behind alert read access', async () => {
    const alertsService = {
      listDeliveries: jest.fn(async () => ({ data: [] })),
    };
    const controller = new AlertsController(alertsService as any);
    const user = { sub: 'scoped-reader', tenantId: 'tenant-a' };

    await expect(
      controller.deliveries(
        'alert-1',
        { channel: 'whatsapp', provider: 'aisensy', status: 'sent' } as any,
        'tenant-a',
        { user, ip: '127.0.0.8', socket: {} } as any,
      ),
    ).resolves.toEqual({ data: [] });

    expect(alertsService.listDeliveries).toHaveBeenCalledWith(
      'tenant-a',
      {
        sourceId: 'alert-1',
        channel: 'whatsapp',
        provider: 'aisensy',
        status: 'sent',
      },
      user,
      '127.0.0.8',
    );
    expect(
      Reflect.getMetadata(ROLES_KEY, AlertsController.prototype.deliveries),
    ).toEqual(['admin', 'viewer']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        AlertsController.prototype.deliveries,
      ),
    ).toEqual(['alerts.alerts.read']);
  });
});


describe('I4 binding administration route', () => {
  it.each([['getI4Bindings', RequestMethod.GET], ['setI4Binding', RequestMethod.PUT]] as const)(
    'requires admin configuration permission for %s', (handler, method) => {
      const route = AlertsController.prototype[handler];
      expect(Reflect.getMetadata(PATH_METADATA, route)).toBe('notification-routing/i4-binding');
      expect(Reflect.getMetadata(METHOD_METADATA, route)).toBe(method);
      expect(Reflect.getMetadata(ROLES_KEY, route)).toEqual(['admin']);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toEqual(['alerts.types.configure']);
    });
  it('forwards the authenticated actor and request IP to the global owner check', () => {
    const service={getI4Bindings:jest.fn(),setI4Binding:jest.fn()};const controller=new AlertsController(service as never);
    const user={sub:'admin-a',tenantId:'tenant-a'};const request={user,ip:'192.0.2.10'} as never;
    const body={recipientId:'r1',principalId:'user-a',consent:'opted_in' as const,expectedRevision:1,commandId:'cmd-1'};
    controller.getI4Bindings('tenant-a',request);controller.setI4Binding(body,'tenant-a',request);
    expect(service.getI4Bindings).toHaveBeenCalledWith('tenant-a',user,'192.0.2.10');
    expect(service.setI4Binding).toHaveBeenCalledWith('tenant-a',body,user,'192.0.2.10');
  });
  it('rejects forged actor and tenant fields in the strict binding body', () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, AlertsController, 'setI4Binding');
    const body = Object.values(args).find((value: any) => value.pipes?.length) as any;
    const request = { recipientId: 'r1', principalId: 'user-a', consent: 'opted_in', expectedRevision: 1, commandId: 'cmd-1' };
    expect(body.pipes[0].transform(request, { type: 'body' })).toEqual(request);
    const subscribed={...request,subscriptions:{groupOpen:true,eventTypes:['person_down']}};
    expect(body.pipes[0].transform(subscribed,{type:'body'})).toEqual(subscribed);
    for (const subscriptions of [{groupOpen:true,eventTypes:['person_down','person_down']},{groupOpen:true,eventTypes:['bad type']},{groupOpen:true,eventTypes:[],actorId:'forged'}])
      expect(()=>body.pipes[0].transform({...request,subscriptions},{type:'body'})).toThrow();
    for (const extra of [{ actorId: 'forged' }, { tenantId: 'foreign' }, { consent: 'unknown' }])
      expect(() => body.pipes[0].transform({ ...request, ...extra }, { type: 'body' })).toThrow();
  });
});
