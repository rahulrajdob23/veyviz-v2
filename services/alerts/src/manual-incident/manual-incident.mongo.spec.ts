import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { of } from 'rxjs';
import { AppService } from '../app.service';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertIncidentEntity, AlertIncidentSchema } from '../models/alert-incident.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceSchema, AlertPreferenceReceiptEntity, AlertPreferenceReceiptSchema } from '../models/alert-preference.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from '../models/alerts-incident-change.model';
import { ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema } from '../workflow/alerts-outbox.store';
import { AlertsWorkspaceStore } from '../services/alerts-workspace.store';
import { AlertsIncidentChangesService } from '../services/alerts-incident-changes.service';
import { ManualIncidentService } from './manual-incident.service';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName = `veyviz_manual_incident_${randomUUID().replace(/-/g, '')}`;
const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
const previousTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
describe('manual incident owner transaction with real Mongo', () => {
  let connection: Connection, owner: AppService, manual: ManualIncidentService;
  const send = jest.fn(); const notify = jest.fn();
  const model = <T = any>(name: string) => connection.model<T>(name);
  const body = { commandId: 'command', registryId: 'camera-a', summary: 'Staff report', severity: 'high' as const };
  const request = { tenantId: 'tenant-a', internalToken: 'manual-fixture', actorId: 'person-a', actorType: 'user' as const, permissionId: 'alerts.alerts.write' as const, allowedCameraIds: ['camera-a'], body };
  function makeOwner() {
    const incidents = model<AlertIncidentEntity>(AlertIncidentEntity.name), alerts = model<AlertEntity>(AlertEntity.name);
    const workspace = new AlertsWorkspaceStore(model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name), incidents, model<AlertTriageReceiptEntity>(AlertTriageReceiptEntity.name), model<AlertPreferenceEntity>(AlertPreferenceEntity.name), model<AlertPreferenceReceiptEntity>(AlertPreferenceReceiptEntity.name), model(ALERTS_OUTBOX_MODEL));
    const changes = new AlertsIncidentChangesService(model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name), model<AlertsIncidentChangeCursorEntity>(AlertsIncidentChangeCursorEntity.name), alerts, incidents);
    return Object.assign(Object.create(AppService.prototype), { alertModel: alerts, incidentModel: incidents, manualWorkspace: workspace, incidentChanges: changes,
      triageGenerationModel: model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name), topologyClient: { send }, notifier: { notify }, storage: { isEnabled: () => false }, redis: null,
      signedUrlCache: new Map(), logger: { warn: jest.fn(), log: jest.fn(), verbose: jest.fn() } }) as AppService;
  }
  beforeAll(async () => {
    if (!uri || !/^veyviz_manual_incident_[a-f0-9]{32}$/.test(dbName)) throw new Error('Isolated transactional Mongo is required');
    connection = await createConnection(uri, { dbName, autoIndex: false }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 }); if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Replica set required');
    for (const [name, schema] of [[AlertEntity.name, AlertSchema], [AlertIncidentEntity.name, AlertIncidentSchema], [AlertTriageGenerationEntity.name, AlertTriageGenerationSchema], [AlertTriageReceiptEntity.name, AlertTriageReceiptSchema], [AlertPreferenceEntity.name, AlertPreferenceSchema], [AlertPreferenceReceiptEntity.name, AlertPreferenceReceiptSchema], [AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema], [AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema], [ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema]] as const) connection.model(name, schema);
    await Promise.all(Object.values(connection.models).map(value => value.createCollection()));
    await Promise.all(Object.values(connection.models).map(value => value.createIndexes()));
    process.env.INTERNAL_SERVICE_TOKEN = 'manual-fixture'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  }, 60000);
  beforeEach(async () => {
    await Promise.all(Object.values(connection.models).map(value => value.deleteMany({})));
    send.mockReset().mockImplementation((_command, payload) => of({ data: [{ id: 'camera-a', tenantId: payload.tenantId, siteId: 'site-a', name: 'Entrance' }] })); notify.mockReset();
    owner = makeOwner();
    Object.assign(owner, { enrichAlertPresentation: jest.fn(async (items: Array<Record<string, unknown>>) => items.map(item => ({ ...item, presentation: { cameraName: 'Entrance', typeLabel: 'Manual incident' } }))) });
    manual = new ManualIncidentService({ commit: input => owner.commitManualIncident(input) });
  });
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (previousTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousTokenFile;
    if (connection) { if (connection.name !== dbName || !/^veyviz_manual_incident_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused'); await connection.dropDatabase(); await connection.close(); }
  }, 60000);
  it('commits one manual event and case, replays exact identity and refuses altered or foreign camera', async () => {
    const first = await manual.create(request); const replay = await manual.create(request); expect(replay).toEqual(first);
    expect(await model(AlertEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect(await model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name).findOne({tenantId:'tenant-a',sourceEventId:first.eventId}).lean()).toMatchObject({queueOperation:'no_queue_change',queueBefore:null,queueAfter:null,after:{sourceKind:'manual',type:'manual_incident'}});
    const snapshot = await (owner as any).incidentChanges.readSnapshotPage('tenant-a');
    expect(snapshot.detections).toEqual(expect.arrayContaining([expect.objectContaining({sourceEventId:first.eventId,sourceKind:'manual'})]));
    expect(snapshot.queueDetections).not.toEqual(expect.arrayContaining([expect.objectContaining({sourceEventId:first.eventId})]));
    expect(await model(AlertIncidentEntity.name).findOne({ tenantId: 'tenant-a', id: first.incidentId }).lean()).toMatchObject({ lifecycle: 'manual', cameraId: 'camera-a', manualOrigin: { actorId: 'person-a' } });
    expect(await owner.getIncidentDetail(first.incidentId, 'tenant-a', ['camera-a'])).toMatchObject({ sourceKind: 'manual', cameraId: 'camera-a', status: 'active' });
    await expect(owner.getIncidentDetail(first.incidentId, 'tenant-a', ['camera-b'])).rejects.toThrow();
    await expect(owner.getIncidentDetail(first.incidentId, 'tenant-b', ['camera-a'])).rejects.toThrow();
    await expect(manual.create({ ...request, actorId: 'other' })).rejects.toThrow('Manual incident command conflict');
    await expect(manual.create({ ...request, allowedCameraIds: ['camera-b'] })).rejects.toThrow();
    await expect(manual.create({ ...request, tenantId: 'tenant-b', allowedCameraIds: ['camera-b'] })).rejects.toThrow();
    expect(notify).not.toHaveBeenCalled(); expect(await model(ALERTS_OUTBOX_MODEL).countDocuments({})).toBe(0);
  });
  it('rolls back both owner rows when journal persistence fails', async () => {
    const journal=(owner as any).incidentChanges;
    const failure=jest.spyOn(journal,'appendInSession').mockRejectedValueOnce(new Error('fixture journal failure'));
    try { await expect(manual.create(request)).rejects.toThrow('fixture journal failure'); }
    finally { failure.mockRestore(); }
    expect(await model(AlertEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model(AlertIncidentEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });
  it('refuses a foreign or archived owner camera before writing', async () => {
    send.mockReturnValueOnce(of({data:[{id:'camera-a',tenantId:'tenant-b',siteId:'site-a'}]}));
    await expect(manual.create(request)).rejects.toThrow('Manual incident camera unavailable');
    send.mockReturnValueOnce(of({data:[{id:'camera-a',tenantId:'tenant-a',siteId:'site-a',siteArchived:true}]}));
    await expect(manual.create(request)).rejects.toThrow('Manual incident camera unavailable');
    expect(await model(AlertEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await model(AlertIncidentEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
  });
  it('commits concurrent retries once and rolls back after the real purge fence', async () => {
    const values = await Promise.all([manual.create(request), manual.create(request)]); expect(values[0]).toEqual(values[1]);
    expect(await model(AlertEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    await model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).updateOne({ tenantId: 'tenant-a' }, { $set: { purgedAt: new Date() } });
    await expect(manual.create({ ...request, body: { ...body, commandId: 'after-purge' } })).rejects.toThrow();
    expect(await model(AlertIncidentEntity.name).countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });
});