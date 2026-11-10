import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { authorizeReportArtifact } from './report-artifact-access';
import { reportArtifactBinding, reportArtifactObjectKey, REPORT_ARTIFACT_RENDERER_VERSION } from './report-artifact';
import { ReportsService } from './reports.service';
import { reportArtifactAccessScopeSchema } from '@veyviz/contracts/dist/report-artifact-access';
import { ReportRunEntity, ReportRunSchema } from '../models/report-run.model';
import { ReportSnapshotsService } from './report-snapshots.service';

function frozenRun(locale: 'en' | 'ar' = 'ar') {
  const from = Date.parse('2026-10-01T00:00:00.000Z');
  const to = from + 60_000;
  const buffer = Buffer.from('%PDF-1.7\noriginal committed bytes');
  const row: any = {tenantId: 'tenant-a', reportRunId: 'RPT-original', frozenAt: new Date(to),
    scope: JSON.stringify({site: 'site-a', windowMs: 60_000, locale, timezone: 'UTC', mode: 'relative'}),
    summary: 'Saved summary', snapshot: {summaryValidation: 'fact-id-v1',
      accessScope: {basis: 'topology_owner_v1', tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['registry-a']},
      template: {meta: {dateFrom: new Date(from).toISOString(), dateTo: new Date(to).toISOString(),
        runContext: {tenantId: 'tenant-a', reportRunId: 'RPT-original', from: new Date(from).toISOString(), to: new Date(to).toISOString()}},
        sourceAvailability: {scope: 'available'},
        siteFacts: {scope: {tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['registry-a'], from, to}},
        incidentFacts: {reportSnapshot: {scope: {tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['registry-a','local-a'], from, to}}}}}};
  row.artifact = {bucket: 'private', objectKey: reportArtifactObjectKey(row.tenantId, row.reportRunId),
    generation: 'first-generation', sha256: createHash('sha256').update(buffer).digest('hex'), sizeBytes: buffer.length,
    contentType: 'application/pdf', filename: 'original.pdf', createdAt: new Date(to).toISOString(),
    rendererVersion: 'old-renderer', reportBinding: reportArtifactBinding(row, 'old-renderer')};
  return {row, buffer};
}

const mongoHistory = process.env.REPORTS_INTEGRATION_MONGO_URI ? it : it.skip;
mongoHistory('filters frozen camera candidates before the history limit against job-owned Mongo', async () => {
  const uri = process.env.REPORTS_INTEGRATION_MONGO_URI!;
  const endpoint = new URL(uri);
  if (endpoint.protocol !== 'mongodb:' || endpoint.hostname !== '127.0.0.1' || endpoint.host.includes(','))
    throw new Error('Reports Mongo integration requires a job-owned loopback fixture');
  const dbName = `reports_e2_test_${randomUUID().replaceAll('-', '')}`;
  const connection = await mongoose.createConnection(uri, {dbName, serverSelectionTimeoutMS: 3000}).asPromise();
  try {
    const model = connection.model(ReportRunEntity.name, ReportRunSchema);
    const run = (id: string, cameras: unknown, timestamp: number) => {
      const {row} = frozenRun();
      row.reportRunId = id;
      row.frozenAt = new Date(timestamp);
      row.snapshot.template.meta.runContext.reportRunId = id;
      row.snapshot.accessScope.cameraIds = cameras;
      row.snapshot.template.siteFacts.scope.cameraIds = cameras;
      row.snapshot.template.incidentFacts.reportSnapshot.scope.cameraIds = cameras;
      return row;
    };
    const allowed = run('allowed', ['registry-a'], 1);
    const legacy = run('legacy', ['registry-a'], 2); delete legacy.snapshot.accessScope;
    const denied = Array.from({length: 60}, (_, index) => run(`denied-${index}`, ['registry-b'], 100 + index));
    const mixed = run('mixed', ['registry-a', 'registry-b'], 200);
    const nullScope = run('null-scope', ['registry-a'], 201); nullScope.snapshot.accessScope = null;
    const absent = run('absent-scope', ['registry-a'], 202); delete absent.snapshot.accessScope;
    absent.snapshot.template.sourceAvailability.scope = 'unavailable';
    const nested = run('nested', [['registry-a']], 203);
    const nonstring = run('nonstring', [7], 204);
    const empty = run('empty', [], 205);
    const foreign = run('foreign', ['registry-a'], 206); foreign.tenantId = 'tenant-b';
    await model.collection.insertMany([allowed, legacy, ...denied, mixed, nullScope, absent, nested, nonstring, empty, foreign]);
    const service = Object.assign(Object.create(ReportsService.prototype), {
      reportSnapshots: new ReportSnapshotsService(model),
    }) as ReportsService;
    const visible = await service.artifactHistory('tenant-a', ['registry-a']);
    expect(visible.data.map(row => row.reportId)).toEqual(['legacy', 'allowed']);
    expect((await service.artifactHistory('tenant-a', [])).data).toEqual([]);
    const revoked = await service.artifactHistory('tenant-a', ['registry-b']);
    expect(revoked.data).toHaveLength(50);
    expect(revoked.data.every(row => row.reportId.startsWith('denied-'))).toBe(true);
    expect((await service.artifactHistory('tenant-a', ['registry-a', 'registry-b'])).data.some(row => row.reportId === 'mixed')).toBe(true);
    expect((await service.artifactHistory('tenant-b', ['registry-a'])).data).toEqual([]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
}, 30_000);

describe('frozen report artifact access', () => {
  function aggregateRun() {
    const value = frozenRun();
    const {row} = value;
    row.scope = JSON.stringify({...JSON.parse(row.scope), site: 'all'});
    row.snapshot.accessScope = {basis: 'topology_tenant_owner_v1', tenantId: 'tenant-a', siteId: 'all',
      siteIds: ['site-a', 'site-b'], cameraIds: ['registry-a', 'registry-b']};
    row.snapshot.template.meta.runContext.site = 'all';
    Object.assign(row.snapshot.template.siteFacts.scope, {siteId: 'all', siteIds: ['site-a', 'site-b'],
      cameraIds: ['registry-a', 'registry-b']});
    Object.assign(row.snapshot.template.incidentFacts.reportSnapshot.scope, {siteId: 'all',
      cameraIds: ['registry-a', 'registry-b']});
    row.artifact.reportBinding = reportArtifactBinding(row, 'old-renderer');
    return value;
  }

  it('reopens verified aggregate history and original bytes without extending delivery authority', async () => {
    const {row, buffer} = aggregateRun();
    const inspect = jest.fn(async () => ({artifact: row.artifact, buffer}));
    const service = Object.assign(Object.create(ReportsService.prototype), {
      reportSnapshots: {readRun: jest.fn(async () => row), listArtifacts: jest.fn(async () => [row])},
      storage: {isEnabled: () => true, inspectReportArtifact: inspect},
    }) as ReportsService;
    const allowed = ['registry-a', 'registry-b'];
    const download = await service.readArtifact('tenant-a', row.reportRunId, allowed, true);
    expect(Buffer.from(download.bytesBase64!, 'base64')).toEqual(buffer);
    expect((await service.artifactHistory('tenant-a', allowed, 'all')).data)
      .toEqual([expect.objectContaining({reportId: row.reportRunId, siteId: 'all'})]);
    expect((await service.artifactHistory('tenant-a', ['registry-a'], 'all')).data).toEqual([]);
    expect(reportArtifactAccessScopeSchema.safeParse(row.snapshot.accessScope).success).toBe(false);
  });

  it.each(['foreign', 'partial', 'legacy', 'unavailable', 'sites', 'cameras', 'basis'])(
    'aggregate %s authority fails closed', variant => {
      const {row} = aggregateRun();
      let tenant = 'tenant-a';
      let allowed = ['registry-a', 'registry-b'];
      if (variant === 'foreign') tenant = 'tenant-b';
      if (variant === 'partial') allowed = ['registry-a'];
      if (variant === 'legacy') delete row.snapshot.accessScope;
      if (variant === 'unavailable') row.snapshot.template.sourceAvailability.scope = 'unavailable';
      if (variant === 'sites') row.snapshot.template.siteFacts.scope.siteIds = ['site-a'];
      if (variant === 'cameras') row.snapshot.template.siteFacts.scope.cameraIds = ['registry-a'];
      if (variant === 'basis') row.snapshot.accessScope.basis = 'topology_owner_v1';
      expect(() => authorizeReportArtifact(row, tenant, allowed)).toThrow('Report artifact is unavailable');
    });

  it('uses canonical frozen authority for new and known-old snapshots; aliases do not grant access', () => {
    const {row} = frozenRun();
    expect(authorizeReportArtifact(row, 'tenant-a', ['registry-a']).cameraIds).toEqual(['registry-a']);
    expect(() => authorizeReportArtifact(row, 'tenant-a', ['local-a'])).toThrow('Report artifact is unavailable');
    delete row.snapshot.accessScope;
    expect(authorizeReportArtifact(row, 'tenant-a', ['registry-a']).siteId).toBe('site-a');
  });

  it.each(['tenant', 'denied', 'unknown', 'all', 'empty', 'interval', 'incident', 'scope', 'context-site', 'malformed'])('%s scope fails closed', variant => {
    const {row} = frozenRun();
    let tenant = 'tenant-a';
    let allowed = ['registry-a'];
    if (variant === 'tenant') tenant = 'tenant-b';
    if (variant === 'denied') allowed = [];
    if (variant === 'unknown') row.snapshot.template.sourceAvailability.scope = 'unavailable';
    if (variant === 'all') row.scope = JSON.stringify({...JSON.parse(row.scope), site: 'all'});
    if (variant === 'empty') row.snapshot.template.siteFacts.scope.cameraIds = [];
    if (variant === 'interval') row.snapshot.template.meta.dateTo = '2026-10-02T00:00:00.000Z';
    if (variant === 'incident') row.snapshot.template.incidentFacts.reportSnapshot.scope.tenantId = 'tenant-b';
    if (variant === 'scope') row.snapshot.accessScope.cameraIds = ['registry-b'];
    if (variant === 'context-site') row.snapshot.template.meta.runContext.site = 'foreign-site';
    if (variant === 'malformed') row.snapshot.accessScope = null;
    expect(() => authorizeReportArtifact(row, tenant, allowed)).toThrow('Report artifact is unavailable');
  });

  it('cold access reads the saved generation and old renderer binding without signing or regeneration', async () => {
    const {row, buffer} = frozenRun('en');
    expect(REPORT_ARTIFACT_RENDERER_VERSION).toBe('enterprise-pdf-v2-labels');
    row.artifact.rendererVersion = 'enterprise-pdf-v1:html_playwright';
    row.artifact.reportBinding = reportArtifactBinding(row, row.artifact.rendererVersion);
    const inspect = jest.fn().mockResolvedValue({artifact: row.artifact, buffer});
    const sign = jest.fn();
    const service = Object.assign(Object.create(ReportsService.prototype), {
      reportSnapshots: {readRun: jest.fn().mockResolvedValue(structuredClone(row))},
      storage: {isEnabled: () => true, inspectReportArtifact: inspect, signReportArtifact: sign},
    }) as ReportsService;
    const metadata = await service.readArtifact('tenant-a', 'RPT-original', ['registry-a'], false);
    expect(metadata).not.toHaveProperty('bytesBase64');
    const download = await service.readArtifact('tenant-a', 'RPT-original', ['registry-a'], true);
    expect(Buffer.from(download.bytesBase64!, 'base64')).toEqual(buffer);
    expect(inspect).toHaveBeenCalledWith('private', row.artifact.objectKey, expect.any(Function), row.artifact);
    expect(inspect.mock.calls[0][2]('enterprise-pdf-v1:html_playwright')).toBe(row.artifact.reportBinding);
    expect(sign).not.toHaveBeenCalled();
    expect(download).not.toHaveProperty('objectKey');
    expect(download).not.toHaveProperty('generation');
  });

  it('denied read never touches storage; missing object does not alter history, summary or receipt', async () => {
    const {row} = frozenRun();
    const original = JSON.stringify(row);
    const inspect = jest.fn().mockRejectedValue(new Error('private storage key must stay private'));
    const service = Object.assign(Object.create(ReportsService.prototype), {
      reportSnapshots: {readRun: jest.fn().mockResolvedValue(row), listArtifacts: jest.fn().mockResolvedValue([row])},
      storage: {isEnabled: () => true, inspectReportArtifact: inspect},
    }) as ReportsService;
    await expect(service.readArtifact('tenant-a', row.reportRunId, [], true)).rejects.toThrow('Report artifact is unavailable');
    expect(inspect).not.toHaveBeenCalled();
    await expect(service.readArtifact('tenant-a', row.reportRunId, ['registry-a'], false)).rejects.toThrow('Report artifact is unavailable');
    expect((await service.artifactHistory('tenant-a', ['registry-a'])).data).toHaveLength(1);
    expect((await service.artifactHistory('tenant-a', [])).data).toEqual([]);
    expect(JSON.stringify(row)).toBe(original);
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it('scopes history by frozen logical site, keeps archived history, and omits denied or unknown freezes', async () => {
    const makeRun = (siteId: string, name: string, cameraId: string) => {
      const {row} = frozenRun();
      row.reportRunId = `RPT-${siteId}`;
      row.scope = JSON.stringify({...JSON.parse(row.scope), site: siteId});
      row.snapshot.accessScope.siteId = siteId;
      row.snapshot.accessScope.cameraIds = [cameraId];
      row.snapshot.template.meta.siteName = name;
      row.snapshot.template.meta.runContext = {...row.snapshot.template.meta.runContext,
        reportRunId: row.reportRunId, site: siteId};
      Object.assign(row.snapshot.template.siteFacts.scope, {siteId, cameraIds: [cameraId]});
      Object.assign(row.snapshot.template.incidentFacts.reportSnapshot.scope, {siteId, cameraIds: [cameraId]});
      row.artifact.objectKey = reportArtifactObjectKey(row.tenantId, row.reportRunId);
      row.artifact.reportBinding = reportArtifactBinding(row, 'old-renderer');
      return row;
    };
    const archived = makeRun('site-a', 'Archived Community', 'registry-a');
    const other = makeRun('site-b', 'Community B', 'registry-b');
    const unknown = makeRun('site-a', 'Unknown scope', 'registry-a');
    unknown.reportRunId = 'RPT-unknown';
    unknown.snapshot.template.sourceAvailability.scope = 'unavailable';
    const mismatched = structuredClone(other);
    mismatched.snapshot.template.meta.runContext.site = 'site-a';
    const rows = [archived, other, unknown, mismatched];
    const original = JSON.stringify(rows);
    const listArtifacts = jest.fn().mockResolvedValue(rows);
    const service = Object.assign(Object.create(ReportsService.prototype), {reportSnapshots: {listArtifacts}}) as ReportsService;
    const scoped = await service.artifactHistory('tenant-a', ['registry-a', 'registry-b'], 'site-a');
    expect(listArtifacts).toHaveBeenLastCalledWith('tenant-a', 'site-a', ['registry-a', 'registry-b']);
    expect(scoped.data).toEqual([expect.objectContaining({reportId: 'RPT-site-a',
      siteId: 'site-a', siteName: 'Archived Community'})]);
    expect((await service.artifactHistory('tenant-a', ['registry-a'], 'site-b')).data).toEqual([]);
    expect((await service.artifactHistory('tenant-a', ['registry-a', 'registry-b'], 'all')).data.map(row => row.siteId))
      .toEqual(['site-a', 'site-b']);
    expect(listArtifacts).toHaveBeenLastCalledWith('tenant-a', undefined, ['registry-a', 'registry-b']);
    const legacyHistory = await service.artifactHistory('tenant-a', ['registry-a', 'registry-b']);
    expect(legacyHistory.data).toHaveLength(2);
    expect(legacyHistory.data[0]).not.toHaveProperty('siteId');
    expect(legacyHistory.data[0]).not.toHaveProperty('siteName');
    expect(JSON.stringify(rows)).toBe(original);
  });
});
