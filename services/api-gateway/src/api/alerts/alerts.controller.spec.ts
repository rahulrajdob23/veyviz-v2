import 'reflect-metadata';
import { AlertsController } from './alerts.controller';
import { DeliveryQuerySchema } from '../../dto/delivery-query.dto';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { AlertsListQuerySchema } from '../../dto/common';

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
