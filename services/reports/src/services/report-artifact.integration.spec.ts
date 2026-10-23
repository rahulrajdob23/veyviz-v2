import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createConnection } from 'mongoose';
import { Storage } from '@google-cloud/storage';
import { OAuth2Client } from 'google-auth-library';
import { StorageService } from './storage.service';
import { ReportRunEntity, ReportRunSchema } from '../models/report-run.model';
import { ReportSnapshotsService } from './report-snapshots.service';
import { ReportsDomainService } from '../domains/reports/reports.service';
import { createReportsServiceFixture, FIXED_NOW } from './__fixtures__/reports-service.fixture';
import { reportArtifactObjectKey } from './report-artifact';

const enabled = process.env.REPORTS_GCS_INTEGRATION === '1' && process.env.REPORTS_INTEGRATION_MONGO_URI;
(enabled ? it : it.skip)('REAL Mongo + GCS preserves first report generation and reconciles a lost receipt without rerender', async () => {
  let token:string;
  try {
    token = execFileSync('powershell.exe',['-NoProfile','-Command','gcloud auth print-access-token'],
      {encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}).trim();
  } catch { throw new Error('In-memory operator OAuth token acquisition failed'); }
  const authClient = new OAuth2Client();
  authClient.setCredentials({access_token:token});
  const realClient = new Storage({projectId:'veyviz-staging',authClient});
  const storage = Object.create(StorageService.prototype) as StorageService;
  Object.assign(storage,{storage:realClient,defaultSignedTtlSeconds:60});
  // User OAuth cannot perform service-account signing; this seam is explicitly not signed-URL acceptance.
  const sign = jest.spyOn(storage,'signReportArtifact').mockImplementation(async artifact=>
    `https://fixture.example/generation/${artifact.generation}`);
  const connection = await createConnection(process.env.REPORTS_INTEGRATION_MONGO_URI!,{dbName:'veyviz_reports_real_gcs_fixture'}).asPromise();
  const model = connection.model(ReportRunEntity.name,ReportRunSchema);
  const snapshots = new ReportSnapshotsService(model);
  const fixture = createReportsServiceFixture();
  Object.assign(fixture.service,{storage,reportSnapshots:snapshots});
  let rendering = 0;
  const render = jest.spyOn(fixture.service as any,'renderBrandedPdf').mockImplementation(async()=>({
    pdfBuffer:Buffer.from(`%PDF-1.7\n% authorized report fixture ${++rendering}\n%%EOF`),filename:'fixture-report.pdf'}));
  const email = jest.spyOn(fixture.service as any,'sendEmail');
  const originalBucket = process.env.GCS_REPORTS_BUCKET;
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.GCS_REPORTS_BUCKET = 'veyviz-staging-reports';
  process.env.INTERNAL_SERVICE_TOKEN = 'local-gcs-fixture-token';
  const domain = new ReportsDomainService({} as never,fixture.service,{} as never);
  const request = {tenantId:'gated-community',site:`workflow-recovery-reports-${randomUUID()}`,windowMs:60_000,
    idempotencyKey:`workflow-recovery-reports-artifact-${randomUUID()}`,locale:'en',timezone:'UTC',
    internalToken:'local-gcs-fixture-token',email:false,delivery:{email:{enabled:false}}};
  const clock = jest.spyOn(Date,'now').mockReturnValue(FIXED_NOW);
  try {
    const results = await Promise.all([domain.run(request),domain.run(request)]);
    const runId = results[0].reportId!;
    const row = await snapshots.readRun(request.tenantId,runId);
    expect(row.artifact).toBeDefined();
    expect(results[0].filename).toBe(results[1].filename);
    expect(results[0].link).toBe(results[1].link);
    const [download] = await realClient.bucket(row.artifact!.bucket).file(row.artifact!.objectKey,{generation:row.artifact!.generation}).download();
    expect(createHash('sha256').update(download).digest('hex')).toBe(row.artifact!.sha256);
    expect(download.length).toBe(row.artifact!.sizeBytes);
    expect(rendering).toBeGreaterThanOrEqual(1);
    const rendersBefore = rendering;
    clock.mockReturnValue(FIXED_NOW+120_000);
    await domain.run(request);
    expect(rendering).toBe(rendersBefore);
    expect((await snapshots.readRun(request.tenantId,runId)).artifact).toEqual(row.artifact);
    await expect(domain.run({...request,site:'altered-site'})).rejects.toThrow('different report scope');

    // Local UUID-owned run models a successful GCS upload with failed Mongo receipt acknowledgement.
    await model.updateOne({tenantId:request.tenantId,reportRunId:runId},{$unset:{artifact:1}});
    const restarted = new ReportSnapshotsService(model);
    Object.assign(fixture.service,{reportSnapshots:restarted});
    await domain.run(request);
    expect(rendering).toBe(rendersBefore);
    expect((await restarted.readRun(request.tenantId,runId)).artifact).toEqual(row.artifact);
    expect(email).not.toHaveBeenCalled();
    expect(sign).toHaveBeenCalled();
    const originalRenderer = process.env.REPORT_RENDERER;
    try {
      process.env.REPORT_RENDERER = 'pdfkit';
      await domain.run(request);
      expect(rendering).toBe(rendersBefore);
      expect((await restarted.readRun(request.tenantId,runId)).artifact).toEqual(row.artifact);
    } finally {
      if (originalRenderer===undefined) delete process.env.REPORT_RENDERER; else process.env.REPORT_RENDERER=originalRenderer;
    }

    // Lose the API acknowledgement after the real first-writer GCS save, before Mongo receipt save.
    const uploadLostRequest = {...request,idempotencyKey:`workflow-recovery-reports-upload-ack-${randomUUID()}`};
    const actualCreate = storage.createReportArtifact.bind(storage);
    const lostUploadAck = jest.spyOn(storage,'createReportArtifact').mockImplementationOnce(async input=>{
      await actualCreate(input); throw new Error('fixture upload acknowledgement lost');
    });
    await expect(domain.run(uploadLostRequest)).rejects.toThrow('fixture upload acknowledgement lost');
    const afterUploadFailure = rendering;
    lostUploadAck.mockRestore();
    const recoveredUpload = await domain.run(uploadLostRequest);
    expect(rendering).toBe(afterUploadFailure);
    expect((await restarted.readRun(request.tenantId,recoveredUpload.reportId!)).artifact).toBeDefined();

    // Lose acknowledgement after the real conditional Mongo receipt commit.
    const mongoLostRequest = {...request,idempotencyKey:`workflow-recovery-reports-mongo-ack-${randomUUID()}`};
    const actualSave = restarted.saveArtifact.bind(restarted);
    const lostMongoAck = jest.spyOn(restarted,'saveArtifact').mockImplementationOnce(async(...args)=>{
      await actualSave(...args); throw new Error('fixture Mongo acknowledgement lost');
    });
    await expect(domain.run(mongoLostRequest)).rejects.toThrow('fixture Mongo acknowledgement lost');
    const afterMongoFailure = rendering;
    lostMongoAck.mockRestore();
    Object.assign(fixture.service,{reportSnapshots:new ReportSnapshotsService(model)});
    const recoveredMongo = await domain.run(mongoLostRequest);
    expect(rendering).toBe(afterMongoFailure);

    // Bad committed identity must fail closed through the actual run path, without another upload/render.
    const originalArtifact = row.artifact!;
    for (const invalid of [
      {...originalArtifact,generation:'1'},
      {...originalArtifact,reportBinding:'0'.repeat(64)},
      {...originalArtifact,sha256:'0'.repeat(64)},
      {...originalArtifact,sizeBytes:originalArtifact.sizeBytes+1},
      {...originalArtifact,contentType:'text/plain'},
      {...originalArtifact,objectKey:reportArtifactObjectKey(request.tenantId,`${runId}-absent`)},
    ]) {
      await model.updateOne({tenantId:request.tenantId,reportRunId:runId},{$set:{artifact:invalid}});
      const beforeRejected = rendering;
      await expect(domain.run(request)).rejects.toThrow();
      expect(rendering).toBe(beforeRejected);
      expect((await snapshots.readRun(request.tenantId,runId)).artifact).toEqual(invalid);
    }
    await model.updateOne({tenantId:request.tenantId,reportRunId:runId},{$set:{artifact:originalArtifact}});
    const deniedRead = jest.spyOn(storage,'inspectReportArtifact').mockRejectedValueOnce(Object.assign(new Error('fixture storage permission denied'),{code:403}));
    const beforeDenied = rendering;
    await expect(domain.run(request)).rejects.toThrow('fixture storage permission denied');
    deniedRead.mockRestore();
    expect(rendering).toBe(beforeDenied);
    expect((await snapshots.readRun(request.tenantId,runId)).artifact).toEqual(originalArtifact);
    expect(email).not.toHaveBeenCalled();
    console.log(JSON.stringify({tenantId:request.tenantId,reportRunId:runId,artifact:row.artifact,
      recoveredUploadRunId:recoveredUpload.reportId,recoveredMongoRunId:recoveredMongo.reportId,
      faultCases:['upload acknowledgement after real GCS write','receipt acknowledgement after real Mongo commit','renderer mode changed','missing generation','wrong binding','wrong digest','wrong size','wrong content type','wrong object key','permission-denied seam'],
      renderAttempts:rendersBefore,realGcsDownloadedSha256:createHash('sha256').update(download).digest('hex'),
      upstreamOwners:'controlled fixture adapters',renderer:'controlled different-byte PDF fixture',signing:'controlled generation-bound fixture URL; actual service-account signing not tested'}));
    // Retain this explicitly isolated authorized GCS object and Mongo record; no cleanup.
  } finally {
    render.mockRestore(); sign.mockRestore(); clock.mockRestore();
    if (originalBucket===undefined) delete process.env.GCS_REPORTS_BUCKET; else process.env.GCS_REPORTS_BUCKET=originalBucket;
    if (originalToken===undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN=originalToken;
    await connection.close();
  }
},180_000);
