import { createConnection } from 'mongoose';
import { Test } from '@nestjs/testing';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
// Runtime owner loading avoids merging Reports' vendor declarations into unrelated owner build types.
const { AlertsDomainController } = require('../../../alerts/src/domains/alerts/alerts.controller');
const { AlertsDomainService } = require('../../../alerts/src/domains/alerts/alerts.service');
import { AlertsIncidentChangesService } from '../../../alerts/src/services/alerts-incident-changes.service';
import { AlertEntity, AlertSchema } from '../../../alerts/src/models/alert.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from '../../../alerts/src/models/alerts-incident-change.model';
import { createReportsServiceFixture } from './__fixtures__/reports-service.fixture';
import { ReportsService } from './reports.service';

const uri = process.env.REPORTS_INTEGRATION_MONGO_URI;
const tenantId = process.env.ALERTS_SNAPSHOT_FIXTURE_TENANT;
(uri && tenantId ? it : it.skip)('REAL Alerts Nest RPC returns rich 23k snapshot under the actual Reports 5-second boundary', async()=>{
  if (!/^report-snapshot-[a-f0-9-]+$/.test(tenantId!)) throw new Error('An isolated report snapshot fixture is required');
  const connection = await createConnection(uri!,{dbName:'veyviz_alerts_report_snapshot_test'}).asPromise();
  const alerts = connection.model(AlertEntity.name,AlertSchema);
  const changes = connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema);
  const cursors = connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema);
  const owner = new AlertsIncidentChangesService(changes,cursors,alerts);
  const domain = Object.create(AlertsDomainService.prototype);
  Object.assign(domain,{incidentChanges:owner});
  const module = await Test.createTestingModule({controllers:[AlertsDomainController],
    providers:[{provide:AlertsDomainService,useValue:domain}]}).compile();
  const app = module.createNestMicroservice({transport:Transport.TCP,options:{host:'127.0.0.1',port:0}});
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.INTERNAL_SERVICE_TOKEN = 'local-alerts-owner-fixture-token';
  let client:ReturnType<typeof ClientProxyFactory.create> | undefined;
  try {
    await app.listen();
    const port = (app as any).server.server.address().port;
    client = ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});
    const fixture = createReportsServiceFixture();
    // Actual Reports timed RPC callback, actual owner controller/domain/service and Mongo.
    // Projection consumer is a recording seam; this test does not prove bucket projection rebuilding.
    Object.assign(fixture.service,{alertsFactsClient:client,incidentProjection:{readFacts:async(_scope:unknown,_at:unknown,read:{readSnapshot:(tenant:string)=>Promise<unknown>})=>read.readSnapshot(tenantId!)}});
    const read = (ReportsService.prototype as any).readIncidentFacts.bind(fixture.service);
    const started = performance.now();
    const snapshot = await read(tenantId,'site-a',['camera-a'],1000,25_000,'UTC');
    const elapsedMs = Math.round(performance.now()-started);
    expect(snapshot).toMatchObject({tenantId,totalAlerts:23_392,throughRevision:7,baselineComplete:true});
    expect(snapshot.detections).toHaveLength(23_392);
    expect(elapsedMs).toBeLessThan(5000);
    console.log(JSON.stringify({fixtureTenant:tenantId,rows:snapshot.totalAlerts,elapsedMs,
      path:'Reports actual timeout5s→TCP→Alerts controller→authenticated Domain→owner service→Mongo',
      projection:'recording seam, no projection persistence claim',tls:'loopback test transport only'}));
  } finally {
    client?.close(); await app.close(); await connection.close();
    if (originalToken===undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN=originalToken;
  }
},30_000);
