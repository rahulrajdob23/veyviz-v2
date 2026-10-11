import { randomUUID } from 'node:crypto';
import { createConnection, Types } from 'mongoose';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import {
  AlertIncidentEntity,
  AlertIncidentSchema,
} from './models/alert-incident.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? it : it.skip)(
  'maintains the exact timestamp/ObjectId winner through ties, late arrivals and concurrent writes',
  async () => {
    const connection = await createConnection(uri!, {
      dbName: 'veyviz_alerts_list_projection_test',
    }).asPromise();
    const tenantId = `list-projection-${randomUUID()}`;
    const mongoPrefix = new Types.ObjectId().toHexString().slice(0, 16);
    const now = Date.now();
    const alerts = connection.model(AlertEntity.name, AlertSchema);
    const incidents = connection.model(
      AlertIncidentEntity.name,
      AlertIncidentSchema,
    );
    const service = Object.assign(Object.create(AppService.prototype), {
      alertModel: alerts,
      incidentModel: incidents,
    }) as AppService;
    const link = Reflect.get(service, 'linkAlertToIncident').bind(service);
    const event = async (
      id: string,
      mongoId: string,
      ts: number,
      image = false,
    ) => {
      const alert = await alerts.create({
        _id: new Types.ObjectId(mongoPrefix + mongoId),
        id,
        tenantId,
        dedupeKey: `${tenantId}-${id}`,
        cameraId: 'cam-a',
        siteId: 'site-a',
        type: 'queue',
        severity: 'high',
        ts,
        payload: {
          ruleId: 'rule-a',
          summary: id,
          opaque: 'private rich event'.repeat(500),
          aiRule: { ruleId: 'rule-a', metrics: { queueDepth: 5 } },
        },
        ...(image
          ? {
              snapshotBucket: 'evidence',
              snapshotObjectKey: `tenants/${tenantId}/${id}.jpg`,
            }
          : {}),
      });
      await link(alert, id, alert.payload);
      return alert;
    };
    try {
      await Promise.all([alerts.createIndexes(), incidents.createIndexes()]);
      await event('tie-high', '00000020', now, true);
      await event('tie-low-arrives-last', '00000010', now);
      await event('late-high-id', '00000030', now - 100);
      const query = {
        page: 1,
        limit: 50,
        cameraIds: ['cam-a'],
        siteId: 'site-a',
      };
      const full = await service.listIncidents(query, tenantId);
      const summary = await service.listIncidents(
        { ...query, projection: 'summary' },
        tenantId,
      );
      expect(summary.data[0].id).toBe('tie-high');
      expect(summary.data[0].id).toBe(full.data[0].id);
      expect(summary.data[0].latestImage).toEqual(full.data[0].latestImage);
      expect(summary.data[0].detectionCount).toBe(3);
      expect(full.data[0].sourceEventIds).toHaveLength(3);
      expect(full.data[0].payload).toHaveProperty('opaque');
      expect(summary.data[0].payload).not.toHaveProperty('opaque');
      await Promise.all([
        event('newer-low-id', '00000040', now + 100),
        event('newer-high-id', '00000050', now + 100),
      ]);
      const stored = await incidents.findOne({ tenantId }).lean().exec();
      expect(stored?.listProjection?.latestEvent.id).toBe('newer-high-id');
      expect(stored?.detectionCount).toBe(5);
      expect(stored?.sourceEventIds).toHaveLength(5);
      const replay = await alerts.findOne({ tenantId, id: 'newer-high-id' });
      replay!.alertRecordingBucket = 'evidence';
      replay!.alertRecordingObjectKey = `tenants/${tenantId}/newer-high-id.mp4`;
      await replay!.save();
      await link(replay, replay!.id, replay!.payload);
      const after = await service.listIncidents(
        { ...query, projection: 'summary' },
        tenantId,
      );
      expect(after.data[0].id).toBe(
        (await service.listIncidents(query, tenantId)).data[0].id,
      );
      expect(after.data[0].latestImage?.sourceEventId).toBe('tie-high');
      expect(after.data[0].detectionCount).toBe(5);
      expect(after.data[0].alertRecordingUrl).toBe(
        '/web-api/media/alerts/newer-high-id/clip',
      );
      expect(
        (await service.listIncidents({ ...query, cameraIds: [] }, tenantId))
          .data,
      ).toEqual([]);
      const detail = await service.getIncidentDetail(stored!.id, tenantId, [
        'cam-a',
      ]);
      expect(detail.sourceEvents).toHaveLength(5);
      expect(detail.sourceEvents[0].payload).toHaveProperty('opaque');
      expect(Buffer.byteLength(JSON.stringify(after))).toBeLessThan(
        Buffer.byteLength(JSON.stringify(full)) / 4,
      );
    } finally {
      await connection.close();
    }
  },
  60_000,
);
