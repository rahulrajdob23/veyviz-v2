import {reportBackgroundProviders} from './reports.module';
import {ReportIncidentProjectionWorker,REPORT_INCIDENT_PROJECTION_OWNER} from '../services/report-incident-projection.worker';
import {ReportGenerationWorker,REPORT_GENERATION_AUTHORITY} from '../services/report-generation.worker';
import 'reflect-metadata';
import {
  MODULE_METADATA,
  OPTIONAL_DEPS_METADATA,
  SELF_DECLARED_DEPS_METADATA,
} from '@nestjs/common/constants';

import { ReportsModule } from './reports.module';
import { ReportsHealthController } from '../health/reports-health.controller';
import { ReportsService } from '../services/reports.service';
import {
  TENANT_REPORT_CATALOG_READER,
  TenantReportCatalogReader,
} from '../services/tenant-report-catalog.reader';
import { getModelToken } from '@nestjs/mongoose';
import { TenantCatalogStateEntity } from '../models/tenant-catalog-state.model';

/* -------------------------------------------------------------------------------------------
 * THE WIRING ITSELF, BECAUSE NOTHING ELSE EXERCISES IT.
 *
 * `ReportsService` takes the reader as an OPTIONAL injected dependency, and every other test in
 * this service hands it one by hand. That is the right shape for testing behaviour and the wrong
 * shape for trusting the wiring: a provider registered under a token nobody asks for, or a
 * constructor asking for a token nobody provides, resolves to `undefined` and the service quietly
 * keeps reading the deploy-time JSON — on a cell whose operator has just been told it migrated.
 *
 * So this reads the module's own declaration and drives the factory the module actually installs.
 * ------------------------------------------------------------------------------------------- */

type FactoryProvider = {
  provide?: unknown;
  inject?: unknown[];
  useFactory?: (...args: never[]) => unknown;
};

function catalogProvider(): FactoryProvider {
  const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, ReportsModule) ??
    []) as unknown[];
  const entry = providers.find(
    (provider): provider is FactoryProvider =>
      typeof provider === 'object' &&
      provider !== null &&
      (provider as FactoryProvider).provide === TENANT_REPORT_CATALOG_READER,
  );
  if (!entry) throw new Error('ReportsModule declares no TENANT_REPORT_CATALOG_READER provider');
  return entry;
}

/** The token this class asks Nest for at construction, and whether it tolerates its absence. */
function injectedCatalogDependency(target: object) {
  const declared = (Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, target) ?? []) as Array<{
    index: number;
    param: unknown;
  }>;
  const optional = (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, target) ?? []) as number[];
  const dependency = declared.find((entry) => entry.param === TENANT_REPORT_CATALOG_READER);
  return dependency
    ? { index: dependency.index, optional: optional.includes(dependency.index) }
    : undefined;
}

describe('ReportsModule catalog wiring', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.REPORT_TENANT_CATALOG_SOURCE;
    delete process.env.TENANCY_SERVICE_HOST;
    delete process.env.REPORT_TENANT_CATALOG_JSON;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  // MUTATION PROOF: rename the token on either side, or drop the `@Inject`, and this goes red on
  // `toBeDefined` — which is exactly the wiring mistake no behaviour test can see.
  it('provides the reader under the token its consumers ask for, optionally', () => {
    expect(catalogProvider().useFactory).toBeInstanceOf(Function);
    expect(injectedCatalogDependency(ReportsService)).toEqual({ index: 15, optional: true });
    expect(injectedCatalogDependency(ReportsHealthController)).toEqual({
      index: 1,
      optional: true,
    });
  });

  // The default is the deployed behaviour. A migration that took effect the moment it merged would
  // be a deploy nobody chose.
  it('installs no reader on a cell that has not asked for the catalog', () => {
    expect(catalogProvider().useFactory?.()).toBeUndefined();
  });

  it('installs a reader on a cell that has asked for the catalog and is fully wired', () => {
    process.env.REPORT_TENANT_CATALOG_SOURCE = 'catalog';
    process.env.TENANCY_SERVICE_HOST = 'tenancy-service';
    process.env.REPORT_TENANT_CATALOG_JSON = JSON.stringify({ 'tenant-1': {} });

    expect(catalogProvider().useFactory?.()).toBeInstanceOf(TenantReportCatalogReader);
  });

  // THE DURABLE FLOOR HAS TO BE INJECTED, OR IT IS NOT THERE. The reader's backwards checks — a
  // revision may only go forwards, one revision may only mean one document — survive a restart only
  // because they are written to this service's own collection. A factory that forgot to ask for the
  // model would silently build a reader with no durable memory, and every one of those checks would
  // quietly go back to being process-local. No behaviour test can see that.
  //
  // MUTATION PROOF: drop `inject` from the provider and this goes red on `toEqual` — the reader is
  // still built, still passes every other test in this service, and forgets its floor on restart.
  it('asks Nest for the collection the reader keeps its revision floor in', () => {
    expect(catalogProvider().inject).toEqual([getModelToken(TenantCatalogStateEntity.name)]);
  });

  // The store is built from the injected model rather than reached for, so "where the durable
  // memory lives" is one decision in one file.
  it('hands the reader a floor store built from that collection', async () => {
    process.env.REPORT_TENANT_CATALOG_SOURCE = 'catalog';
    process.env.TENANCY_SERVICE_HOST = 'tenancy-service';
    process.env.REPORT_TENANT_CATALOG_JSON = JSON.stringify({ 'tenant-1': {} });
    const findOne = jest.fn(() => ({ lean: () => ({ exec: async () => null }) }));
    // The store waits for the unique index before its first read, so the double has to be able to
    // answer that too — a model without it is not a model.
    const createIndexes = jest.fn(async () => undefined);

    const reader = catalogProvider().useFactory?.({
      findOne,
      createIndexes,
    } as never) as TenantReportCatalogReader;
    await expect(reader.onModuleInit()).rejects.toThrow(/could not read a usable runtime/);

    expect(findOne).toHaveBeenCalledWith({ key: 'report-tenant-catalog' });
  });

  // A half-wired cell must crash-loop with the reason in it, not come up believing it migrated.
  // MUTATION PROOF: point the factory at a hand-written `() => undefined` and all three go red.
  it('refuses to build the module when the catalog source is half-configured', () => {
    process.env.REPORT_TENANT_CATALOG_SOURCE = 'Catalogue';
    expect(() => catalogProvider().useFactory?.()).toThrow(/must be 'env' or 'catalog'/);

    process.env.REPORT_TENANT_CATALOG_SOURCE = 'catalog';
    expect(() => catalogProvider().useFactory?.()).toThrow(/TENANCY_SERVICE_HOST/);

    process.env.TENANCY_SERVICE_HOST = 'tenancy-service';
    expect(() => catalogProvider().useFactory?.()).toThrow(/REPORT_TENANT_CATALOG_JSON/);
  });
});

describe('Reports bounded background activation', () => {
  it('leaves both workers absent by default and enables only requested paths', () => {
    expect(reportBackgroundProviders({})).toEqual([]);
    const cached=reportBackgroundProviders({REPORTS_INCIDENT_READ_MODE:'cached'});
    expect(cached).toContain(ReportIncidentProjectionWorker); expect(cached).not.toContain(ReportGenerationWorker);
    expect(reportBackgroundProviders({REPORTS_INCIDENT_READ_MODE:'cached-preview'})).toEqual([
      ReportIncidentProjectionWorker,
      { provide: REPORT_INCIDENT_PROJECTION_OWNER, inject: [ReportsService], useFactory: expect.any(Function) },
    ]);
    const queued=reportBackgroundProviders({REPORTS_FIXED_WATERMARK_REPORTS_ENABLED:'true'});
    expect(queued).toEqual(expect.arrayContaining([ReportIncidentProjectionWorker,ReportGenerationWorker]));
    const projection=queued.find(p=>typeof p==='object' && 'provide' in p && p.provide===REPORT_INCIDENT_PROJECTION_OWNER) as {useFactory:Function};
    const generation=queued.find(p=>typeof p==='object' && 'provide' in p && p.provide===REPORT_GENERATION_AUTHORITY) as {useFactory:Function};
    const reader={readPage:jest.fn()}; const scope={allowedCameraIds:['registry-a']};
    const reports={incidentProjectionReader:jest.fn(()=>reader),authorizeGenerationRequest:jest.fn(async()=>scope)};
    expect(projection.useFactory(reports)).toBe(reader);
    const request={tenantId:'tenant-a'};
    return expect(generation.useFactory(reports).authorize(request)).resolves.toBe(scope);
  });
});
