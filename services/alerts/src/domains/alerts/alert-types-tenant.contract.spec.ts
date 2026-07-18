import { BadRequestException } from '@nestjs/common';
import { AlertsDomainService } from './alerts.service';

describe('Alert types tenant propagation contract', () => {
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('forwards tenantId from message payload to alert types writes', async () => {
    const alertTypes = {
      list: jest.fn(),
      loadDefaults: jest.fn().mockResolvedValue({ data: [] }),
      create: jest.fn().mockResolvedValue({ id: 'type-1' }),
      update: jest.fn().mockResolvedValue({ id: 'type-1' }),
      delete: jest.fn().mockResolvedValue({ deleted: true }),
    };
    const taxonomyMaintenance = {
      backfillTenant: jest.fn(),
      backfillAllTenants: jest.fn(),
    };
    const service = new AlertsDomainService(
      {} as any,
      alertTypes as any,
      taxonomyMaintenance as any,
      {} as any,
      {} as any,
    );

    await service.createAlertType({
      internalToken: 'test-internal-token',
      tenantId: ' tenant-a ',
      body: { key: 'intrusion' },
    });
    await service.loadAlertTypeDefaults({
      internalToken: 'test-internal-token',
      tenantId: 'tenant-a',
      body: { category: 'suspicious' },
    });
    await service.updateAlertType({
      internalToken: 'test-internal-token',
      tenantId: 'tenant-a',
      id: 'type-1',
      body: { label: 'Intrusion' },
    });
    await service.deleteAlertType({
      internalToken: 'test-internal-token',
      tenantId: 'tenant-a',
      id: 'type-1',
    });

    expect(alertTypes.create).toHaveBeenCalledWith(
      { key: 'intrusion' },
      'tenant-a',
    );
    expect(alertTypes.loadDefaults).toHaveBeenCalledWith(
      'tenant-a',
      'suspicious',
    );
    expect(alertTypes.update).toHaveBeenCalledWith(
      'type-1',
      { label: 'Intrusion' },
      'tenant-a',
    );
    expect(alertTypes.delete).toHaveBeenCalledWith('type-1', 'tenant-a');
  });

  it('forwards taxonomy backfill commands only to the explicit tenant', async () => {
    const taxonomyMaintenance = {
      backfillTenant: jest.fn().mockResolvedValue({ ok: true }),
      backfillAllTenants: jest.fn().mockResolvedValue({ ok: true }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {
        list: jest.fn(),
        loadDefaults: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      } as any,
      taxonomyMaintenance as any,
      {} as any,
      {} as any,
    );

    await service.backfillAlertTaxonomy({
      internalToken: 'test-internal-token',
      tenantId: ' tenant-a ',
      dryRun: false,
    });

    expect(taxonomyMaintenance.backfillTenant).toHaveBeenCalledWith(
      'tenant-a',
      { dryRun: false },
    );
    expect(taxonomyMaintenance.backfillAllTenants).not.toHaveBeenCalled();
  });

  it('requires tenantId for alert types writes', async () => {
    const service = new AlertsDomainService(
      {} as any,
      {
        list: jest.fn(),
        loadDefaults: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      } as any,
      {
        backfillTenant: jest.fn(),
        backfillAllTenants: jest.fn(),
      } as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.createAlertType({
        internalToken: 'test-internal-token',
        body: { key: 'intrusion' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateAlertType({
        internalToken: 'test-internal-token',
        id: 'type-1',
        body: { label: 'Intrusion' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.deleteAlertType({
        internalToken: 'test-internal-token',
        id: 'type-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.backfillAlertTaxonomy({
        internalToken: 'test-internal-token',
        tenantId: '   ',
        dryRun: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
