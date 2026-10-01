jest.mock('../domains/internal-service-jwt', () => ({
  requireInternalServiceJwt: jest.fn(async () => ({
    tenantId: 'tenant-a',
    requestedBy: { sub: 'reports-service', principalType: 'client' },
  })),
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { requireInternalServiceJwt } from '../domains/internal-service-jwt';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';

describe('ForensicsDomainService report site summary', () => {
  const getSiteSummary = jest.fn(async (input: Record<string, unknown>) => ({
    tenantId: input.tenantId,
    siteRef: input.siteRef,
    cameraRefs: input.cameraRefs,
    interval: { from: input.from, to: input.to },
    capturedAt: '2026-09-11T08:01:00.000Z',
    retainedCoverage: {
      earliestEventAt: null,
      latestEventAt: null,
      basis: 'retained_search_rows',
      complete: false,
    },
    searches: { total: 0, queued: 0, running: 0, completed: 0, failed: 0 },
    personTasks: {
      total: 0,
      pending: 0,
      completed: 0,
      failed: 0,
      completedWithResults: 0,
      completedWithoutResults: 0,
    },
    resultCount: 0,
  }));

  function makeService(scope: { sites?: unknown; cameras?: unknown } = {}) {
    const dependencies = {
      send: jest.fn(async (command: string) => {
        if (command === 'sites.list') {
          return scope.sites ?? { data: [{ id: 'site-a', tenantId: 'tenant-a' }] };
        }
        if (command === 'cameras.registry') {
          return (
            scope.cameras ?? {
              tenantId: 'tenant-a',
              items: [
                { id: 'camera-a', tenantId: 'tenant-a', site: 'site-a' },
                { id: 'camera-b', tenantId: 'tenant-a', site: 'site-a' },
              ],
            }
          );
        }
        throw new Error(`unexpected topology command ${command}`);
      }),
    };
    const store = { getSiteSummary };
    return {
      service: new ForensicsDomainService(
        store as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        dependencies as never,
      ),
      dependencies,
      store,
    };
  }

  const envelope = {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a'],
    from: '2026-09-11T08:00:00.000Z',
    to: '2026-09-12T08:00:00.000Z',
    internalToken: 'purpose-bound-token',
  };

  beforeEach(() => {
    getSiteSummary.mockClear();
    jest.mocked(requireInternalServiceJwt).mockResolvedValue({
      tenantId: 'tenant-a',
      requestedBy: { sub: 'reports-service', principalType: 'client' },
    } as never);
  });

  it('validates tenant and exact same-tenant site/camera scope before returning aggregate owner data', async () => {
    const { service, dependencies } = makeService();
    await expect(service.reportSiteSummary(envelope)).resolves.toEqual({
      data: {
        tenantId: 'tenant-a',
        siteRef: 'site-a',
        cameraRefs: ['camera-a'],
        interval: {
          from: '2026-09-11T08:00:00.000Z',
          to: '2026-09-12T08:00:00.000Z',
        },
        capturedAt: '2026-09-11T08:01:00.000Z',
        retainedCoverage: {
          earliestEventAt: null,
          latestEventAt: null,
          basis: 'retained_search_rows',
          complete: false,
        },
        searches: { total: 0, queued: 0, running: 0, completed: 0, failed: 0 },
        personTasks: {
          total: 0,
          pending: 0,
          completed: 0,
          failed: 0,
          completedWithResults: 0,
          completedWithoutResults: 0,
        },
        resultCount: 0,
      },
    });
    expect(requireInternalServiceJwt).toHaveBeenCalledWith(envelope, {
      expectedPurpose: 'forensics.report.site-summary',
    });
    expect(dependencies.send).toHaveBeenCalledWith('sites.list', { tenantId: 'tenant-a' });
    expect(dependencies.send).toHaveBeenCalledWith('cameras.registry', { tenantId: 'tenant-a' });
  });

  it('rejects another tenant site and cameras outside the requested site', async () => {
    const wrongTenant = makeService({
      sites: { data: [{ id: 'site-a', tenantId: 'tenant-b' }] },
    });
    await expect(wrongTenant.service.reportSiteSummary(envelope)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(wrongTenant.store.getSiteSummary).not.toHaveBeenCalled();

    const wrongSiteCamera = makeService({
      cameras: { items: [{ id: 'camera-a', tenantId: 'tenant-a', site: 'site-b' }] },
    });
    await expect(wrongSiteCamera.service.reportSiteSummary(envelope)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(wrongSiteCamera.store.getSiteSummary).not.toHaveBeenCalled();
  });

  it('enforces the half-open interval and 366-day cap before aggregating', async () => {
    const { service, store } = makeService();
    await expect(
      service.reportSiteSummary({ ...envelope, from: envelope.to, to: envelope.from }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.reportSiteSummary({
        ...envelope,
        to: '2027-10-01T08:00:00.000Z',
      }),
    ).rejects.toThrow(/366 days/);
    expect(store.getSiteSummary).not.toHaveBeenCalled();
  });

  it('uses an explicit empty list as zero cameras and permits all-sites only with listed cameras', async () => {
    const { service, dependencies, store } = makeService();
    await service.reportSiteSummary({ ...envelope, cameraRefs: [] });
    expect(store.getSiteSummary).toHaveBeenLastCalledWith(
      expect.objectContaining({ siteRef: 'site-a', cameraRefs: [] }),
    );

    await service.reportSiteSummary({
      ...envelope,
      siteRef: 'all',
      cameraRefs: ['camera-a', 'camera-b'],
    });
    expect(store.getSiteSummary).toHaveBeenLastCalledWith(
      expect.objectContaining({ siteRef: 'all', cameraRefs: ['camera-a', 'camera-b'] }),
    );
    expect(dependencies.send).toHaveBeenCalledTimes(4);
  });
});
