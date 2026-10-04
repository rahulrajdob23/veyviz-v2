import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from '../models/alerts-incident-change.model';
import { AlertsIncidentChangesService } from './alerts-incident-changes.service';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? it : it.skip)('reads 23,392 rich owner rows with only incident facts while preserving snapshot metadata', async () => {
  const connection = await createConnection(uri!, {dbName:'veyviz_alerts_report_snapshot_test'}).asPromise();
  const tenantId = `report-snapshot-${randomUUID()}`;
  const alerts = connection.model(AlertEntity.name, AlertSchema);
  const changes = connection.model(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
  const cursors = connection.model(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
  try {
    await Promise.all([alerts.createIndexes(), changes.createIndexes(), cursors.createIndexes()]);
    const total = 23_392;
    const rich = 'fixture-rich-owner-payload-'.repeat(160);
    for (let offset = 0; offset < total; offset += 1000) {
      await alerts.collection.insertMany(Array.from({length:Math.min(1000,total-offset)}, (_, delta) => ({
        tenantId, id:`detection-${offset+delta}`, dedupeKey:`${tenantId}-${offset+delta}`,
        incidentId:`incident-${Math.floor((offset+delta)/2)}`, ts:1000+offset+delta,
        cameraId:'camera-a', siteId:'site-a', floorId:'floor-a', floorName:'Ground',
        zoneId:'zone-a', zoneName:'Entry', type:'queue', category:'people', severity:'high',
        snapshotUrl:rich, alertRecordingUrl:rich, metadata:{largeOwnerPayload:rich},
      })));
    }
    await cursors.create({tenantId,revision:7});
    let optimizedFields: unknown;
    const reader = (skipProjection: boolean) => new Proxy(alerts, {get(target, property, receiver) {
      if (property !== 'find') return Reflect.get(target,property,receiver);
      return (...args: Parameters<typeof alerts.find>) => {
        const query = alerts.find(...args);
        const select = query.select.bind(query);
        query.select = ((fields: unknown) => {
          if (skipProjection) return query;
          optimizedFields = fields;
          return select(fields as never);
        }) as typeof query.select;
        return query;
      };
    }});
    const baseline = new AlertsIncidentChangesService(changes,cursors,reader(true));
    const optimized = new AlertsIncidentChangesService(changes,cursors,reader(false));
    const started = performance.now();
    const before = await baseline.readSnapshot(tenantId);
    const baselineMs = Math.round(performance.now()-started);
    const next = performance.now();
    const after = await optimized.readSnapshot(tenantId);
    const projectedMs = Math.round(performance.now()-next);
    console.log(JSON.stringify({fixtureTenant:tenantId,rows:total,baselineMs,projectedMs,optimizedFields}));
    expect({...after,capturedAt:undefined}).toEqual({...before,capturedAt:undefined});
    expect(after).toMatchObject({throughRevision:7,totalAlerts:total,baselineComplete:true,overflow:false,resetRequired:false});
    expect(after.detections).toHaveLength(total);
    expect(after.detections[total-1]).toMatchObject({sourceEventId:`detection-${total-1}`,siteId:'site-a'});
    expect(optimizedFields).toEqual({_id:1,id:1,incidentId:1,ts:1,cameraId:1,siteId:1,floorId:1,floorName:1,
      zoneId:1,zoneName:1,type:1,category:1,severity:1});
    // No cleanup: retained UUID-owned harness rows cannot affect staging or another run.
  } finally { await connection.close(); }
}, 120_000);
