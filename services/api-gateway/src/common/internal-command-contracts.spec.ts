import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import {
  ALERTS_OBJECT_INTERNAL_COMMANDS,
  API_GATEWAY_INTERNAL_COMMANDS,
  CRITICAL_API_GATEWAY_COMMANDS,
  INTERNAL_COMMANDS,
  RECORDING_EXPORT_INTERNAL_COMMANDS,
  parseApiGatewayCommandPayload,
} from '../../../../libs/contracts/src';
import { AlertsController } from '../api/alerts/alerts.controller';
import { AnalyticsController } from '../api/analytics/analytics.controller';
import { LprController } from '../api/lpr/lpr.controller';
import { OperationsLedgerController } from '../api/operations-ledger/operations-ledger.controller';
import { ReportsController } from '../api/reports/reports.controller';

describe('API Gateway internal command contracts', () => {
  it('keeps old single-source delivery contracts while admitting bounded exact Alerts source sets only for reads', () => {
    const commands = API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries;
    const envelope = { tenantId: 'tenant-a', internalToken: 'test-token', sourceDomain: 'alerts' };
    for (const command of [commands.list, commands.retry, commands.resend]) {
      const single = { ...envelope, sourceId: 'legacy-source' };
      expect(parseApiGatewayCommandPayload(command, single)).toEqual(single);
    }
    const report = { ...envelope, sourceDomain: 'reports', sourceId: 'report-1' };
    expect(parseApiGatewayCommandPayload(commands.list, report)).toEqual(report);
    for (const sourceIds of [['Event-1', 'event-1', '_legacy', '.legacy', ':legacy', '-legacy'], Array.from({ length: 500 }, (_, i) => `event-${i}`)]) {
      const multiple = { ...envelope, sourceIds };
      expect(parseApiGatewayCommandPayload(commands.list, multiple)).toEqual(multiple);
    }
    for (const selector of [
      {}, { sourceIds: [] }, { sourceIds: [''] }, { sourceIds: ['bad/id'] }, { sourceIds: [' padded '] },
      { sourceIds: ['x'.repeat(201)] }, { sourceIds: 'event-1' },
      { sourceIds: Array.from({ length: 501 }, (_, i) => `event-${i}`) },
      { sourceId: 'event-1', sourceIds: ['event-2'] },
      { sourceDomain: 'reports', sourceIds: ['report-1'] },
    ]) expect(() => parseApiGatewayCommandPayload(commands.list, { ...envelope, ...selector })).toThrow();
    for (const command of [commands.retry, commands.resend]) {
      expect(() => parseApiGatewayCommandPayload(command, { ...envelope, sourceIds: ['event-1'] })).toThrow();
      expect(() => parseApiGatewayCommandPayload(command, { ...envelope, sourceId: 'event-1', sourceIds: ['event-2'] })).toThrow();
    }
  });

  it('keeps critical gateway commands named and covered by the generated catalog', () => {
    expect(CRITICAL_API_GATEWAY_COMMANDS).toEqual(
      expect.arrayContaining([
        API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsAuthorityFlag,
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild,
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events,
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.calibrationPublished,
        API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
        API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
        API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
        API_GATEWAY_INTERNAL_COMMANDS.reports.run,
        API_GATEWAY_INTERNAL_COMMANDS.reports.sendAttachment,
        API_GATEWAY_INTERNAL_COMMANDS.alerts.create,
        API_GATEWAY_INTERNAL_COMMANDS.alerts.detail,
        API_GATEWAY_INTERNAL_COMMANDS.alerts.acknowledge,
        API_GATEWAY_INTERNAL_COMMANDS.alerts.notify,
        API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
        API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry,
        API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.resend,
        API_GATEWAY_INTERNAL_COMMANDS.recordings.exportRequest,
        API_GATEWAY_INTERNAL_COMMANDS.recordings.exportRead,
      ]),
    );

    expect(INTERNAL_COMMANDS).toEqual(
      expect.arrayContaining([...CRITICAL_API_GATEWAY_COMMANDS]),
    );
  });

  it('validates high-risk command payload envelopes before RPC dispatch', () => {
    expect(
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches,
        {
          tenantId: 'tenant-a',
          query: {
            cameraId: 'cam-1',
            allowedCameraIds: ['cam-1'],
          },
          internalToken: 'token',
        },
      ),
    ).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: expect.objectContaining({ cameraId: 'cam-1' }),
      }),
    );

    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
        {
          tenantId: 'tenant-a',
          body: 'not-an-object',
        },
      ),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
        {
          tenantId: 'tenant-a',
          body: {
            searchId: 'search-1',
            taskId: 'task-1',
            status: 'unknown',
          },
        },
      ),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(API_GATEWAY_INTERNAL_COMMANDS.reports.run, {
        tenantId: 'tenant-a',
        recipients: ['not-an-email'],
      }),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
        {
          tenantId: 'tenant-a',
          body: 'not-an-object',
        },
      ),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
        {
          tenantId: 'tenant-a',
          id: '',
          body: {},
          allowedCameraIds: [''],
        },
      ),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
        {
          tenantId: 'tenant-a',
          sourceDomain: 'alerts',
        },
      ),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.calibrationPublished,
        {
          tenantId: 'tenant-a',
          registryId: 'registry-cam-1',
          cameraId: 'cam-1',
          siteId: 'site-a',
          calibrationVersion: 0,
        },
      ),
    ).toThrow();
    expect(
      parseApiGatewayCommandPayload(
        ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookVerify,
        {
          internalToken: 'token',
          mode: 'subscribe',
          token: 'verify-token',
          challenge: 'challenge',
        },
      ),
    ).toMatchObject({ mode: 'subscribe', challenge: 'challenge' });
    expect(
      parseApiGatewayCommandPayload(
        ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest,
        {
          internalToken: 'token',
          rawBodyBase64: Buffer.from(
            '{"object":"whatsapp_business_account"}',
          ).toString('base64'),
          signature: `sha256=${'a'.repeat(64)}`,
        },
      ),
    ).toMatchObject({ signature: `sha256=${'a'.repeat(64)}` });
    expect(() =>
      parseApiGatewayCommandPayload(
        ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest,
        {
          internalToken: 'token',
          rawBodyBase64: 'not-base64',
          signature: 'sha256=bad',
        },
      ),
    ).toThrow();

    expect(
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
        {
          tenantId: 'tenant-a',
          sourceDomain: 'reports',
          sourceId: 'report-1',
          status: 'sent',
        },
      ),
    ).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'report-1',
      }),
    );
  });

  it('validates tenant-scoped alert object and recording export envelopes', () => {
    expect(
      parseApiGatewayCommandPayload(ALERTS_OBJECT_INTERNAL_COMMANDS.detail, {
        tenantId: 'tenant-a',
        internalToken: 'token',
        id: 'alert-1',
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['cam-1'],
      }),
    ).toMatchObject({ tenantId: 'tenant-a', id: 'alert-1' });

    expect(() =>
      parseApiGatewayCommandPayload(
        ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge,
        {
          tenantId: 'tenant-a',
          internalToken: 'token',
          id: 'alert-1',
          permissionId: 'alerts.alerts.read',
          allowedCameraIds: ['cam-1'],
          idempotencyKey: 'idem-1',
          actorId: 'user-1',
        },
      ),
    ).toThrow();

    expect(
      parseApiGatewayCommandPayload(
        RECORDING_EXPORT_INTERNAL_COMMANDS.request,
        {
          tenantId: 'tenant-a',
          internalToken: 'token',
          principalId: 'user-1',
          recordingId: 'recording-1',
          idempotencyKey: 'idem-1',
          allowedCameraIds: ['cam-1'],
        },
      ),
    ).toMatchObject({ tenantId: 'tenant-a', recordingId: 'recording-1' });

    expect(() =>
      parseApiGatewayCommandPayload(
        RECORDING_EXPORT_INTERNAL_COMMANDS.complete,
        {
          tenantId: 'tenant-a',
          internalToken: 'token',
          workerId: 'worker-1',
          jobId: 'job-1',
          claimToken: 'claim-1',
          sizeBytes: 0,
        },
      ),
    ).toThrow();
  });
});

describe('private media owner command contracts', () => {
  it('validates Alerts and Recordings upload request envelopes', () => {
    expect(
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaUploadUrl,
        {
          tenantId: 'kgf-studio',
          internalToken: 'internal-token',
          body: {
            alertId: 'alert-1',
            kind: 'snapshot',
            contentType: 'image/jpeg',
            ttlSeconds: 120,
          },
        },
      ),
    ).toMatchObject({ tenantId: 'kgf-studio' });

    expect(
      parseApiGatewayCommandPayload(
        API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaUploadUrl,
        {
          tenantId: 'kgf-studio',
          internalToken: 'internal-token',
          body: {
            recordingId: 'recording-1',
            contentType: 'video/mp4',
            ttlSeconds: 180,
          },
        },
      ),
    ).toMatchObject({ tenantId: 'kgf-studio' });
  });
});

describe('API Gateway public route stability for command-backed surfaces', () => {
  const route = (target: object) => Reflect.getMetadata(PATH_METADATA, target);
  const method = (target: unknown) =>
    Reflect.getMetadata(METHOD_METADATA, target as object);

  it('keeps analytics, LPR, Operations Ledger, reports, and alerts routes unchanged', () => {
    expect(route(AnalyticsController)).toBe('api/analytics');
    expect(route(AnalyticsController.prototype.getQueueBreaches)).toBe(
      'queue-breaches',
    );
    expect(route(AnalyticsController.prototype.getLnprEvents)).toBe(
      'lnpr-events',
    );
    expect(route(AnalyticsController.prototype.getLnprStats)).toBe(
      'lnpr-stats',
    );
    expect(route(AnalyticsController.prototype.getLprVisitSessions)).toBe(
      'lpr-visit-sessions',
    );
    expect(route(AnalyticsController.prototype.getLprVisitSession)).toBe(
      'lpr-visit-sessions/:id',
    );
    expect(route(AnalyticsController.prototype.getLprVisitSummary)).toBe(
      'lpr-visit-summary',
    );

    expect(route(LprController)).toBe('api/lpr');
    expect(route(LprController.prototype.createVehiclePolicy)).toBe(
      'vehicle-policies',
    );
    expect(route(LprController.prototype.updateVehiclePolicy)).toBe(
      'vehicle-policies/:id',
    );
    expect(route(LprController.prototype.deleteVehiclePolicy)).toBe(
      'vehicle-policies/:id',
    );
    expect(route(LprController.prototype.recordVisitDecision)).toBe(
      'visit-sessions/:id/decision',
    );
    expect(route(LprController.prototype.flagToAuthorities)).toBe(
      'visit-sessions/:id/authority-flag',
    );

    expect(route(OperationsLedgerController)).toBe('api/operations-ledger');
    expect(route(OperationsLedgerController.prototype.listEvents)).toBe(
      'events',
    );
    expect(route(OperationsLedgerController.prototype.decideException)).toBe(
      'exceptions/:id/decision',
    );

    expect(route(ReportsController)).toBe('api/reports');
    expect(route(ReportsController.prototype.runNow)).toBe('/run');
    expect(route(ReportsController.prototype.upload)).toBe('/upload');

    expect(route(AlertsController)).toBe('api/alerts');
    expect(route(AlertsController.prototype.create)).toBe('/');
    expect(method(AlertsController.prototype.create)).toBe(RequestMethod.POST);
  });
});
