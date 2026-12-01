import { InternalOrServiceClientMediaIngestGuard } from '../../auth/internal-or-service-client-media-ingest.guard';
import 'reflect-metadata';
jest.mock('../../common/production-observability', () => ({
  observeLprIngestLag: jest.fn(),
  observeLprSessionizationLag: jest.fn(),
}));

import { LprController } from './lpr.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import {
  observeLprIngestLag,
  observeLprSessionizationLag,
} from '../../common/production-observability';

describe('LprController rebuild route', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('passes the verified machine uploader separately from the submitted image body', async () => {
    const router = { issueSnapshotUpload: jest.fn().mockResolvedValue({ data: {} }), ingestLprRecognition: jest.fn() };
    const controller = new LprController(router as never);
    const request = { user: { sub: 'actual-client', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls' } };
    const body = { timestamp: 1, uploader: { principalId: 'forged' } };
    await controller.issueSnapshotUpload('tenant-a', body as never, request as never);
    expect(router.issueSnapshotUpload).toHaveBeenCalledWith('tenant-a', body, { principalId: 'actual-client' });
    controller.ingestRecognition('tenant-a', body as never, request as never);
    expect(router.ingestLprRecognition).toHaveBeenCalledWith('tenant-a', body, { principalId: 'actual-client' });
    expect(() => controller.issueSnapshotUpload('tenant-a', body as never, { user: { ...request.user, authnMethod: 'bearer' } } as never)).toThrow();
  });

  it('normalizes only managed evidence to the freshly admitted canonical camera', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const router = { ingestLprRecognition: jest.fn() };
    const controller = new LprController(router as never);
    const guard = new InternalOrServiceClientMediaIngestGuard({ resolvePermissions: async () => ['lpr.recognitions.ingest'], resolveAllowedCameraIds: async () => ['agent-camera'] } as never);
    const body = { timestamp: 1, camera: { id: 'camera' }, agent: { id: 'agent' }, snapshot: { bucket: 'private-bucket', objectKey: 'tenants/tenant-a/lpr/snapshots/agent-camera/issued.jpg' } };
    const req = { path: '/api/lpr/recognitions', body, headers: {}, user: { sub: 'client', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls' } };
    await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as never);
    controller.ingestRecognition('tenant-a', body as never, req as never);
    expect(router.ingestLprRecognition).toHaveBeenLastCalledWith('tenant-a', expect.objectContaining({ camera: { id: 'agent-camera' } }), { principalId: 'client' });
    const legacy = { ...req, body: { ...body, snapshot: { publicUrl: 'https://example.test/legacy.jpg' } } };
    await guard.canActivate({ switchToHttp: () => ({ getRequest: () => legacy }) } as never);
    controller.ingestRecognition('tenant-a', legacy.body as never, legacy as never);
    expect(router.ingestLprRecognition).toHaveBeenLastCalledWith('tenant-a', expect.objectContaining({ camera: { id: 'camera' } }), { principalId: 'client' });
  });

  it('keeps rebuild access behind LPR settings admins only', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        LprController.prototype.rebuildVisitSessions,
      ),
    ).toEqual(['admin']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        LprController.prototype.rebuildVisitSessions,
      ),
    ).toEqual(['lpr.settings.configure']);
  });

  it('forwards rebuild requests to the analytics service with the tenant scope', async () => {
    const analyticsService = {
      ingestLprRecognition: jest.fn(),
      listLprVehiclePolicies: jest.fn(),
      upsertLprVehiclePolicy: jest.fn(),
      deleteLprVehiclePolicy: jest.fn(),
      listLprPurposes: jest.fn(),
      replaceLprPurposes: jest.fn(),
      rebuildLprVisitSessions: jest.fn().mockResolvedValue({ processed: 3 }),
      appendLprVisitorLog: jest.fn(),
      flagLprVisitToAuthorities: jest.fn(),
      recordLprVisitDecision: jest.fn(),
    };
    const controller = new LprController(analyticsService as never);

    await controller.rebuildVisitSessions('tenant-a', {
      cameraId: 'cam-1',
      fromTs: 1_776_384_000_000,
      toTs: 1_776_387_600_000,
      clearExisting: true,
      batchSize: 25,
      createDerivedAlerts: false,
    });

    expect(analyticsService.rebuildLprVisitSessions).toHaveBeenCalledWith(
      'tenant-a',
      {
        cameraId: 'cam-1',
        fromTs: 1_776_384_000_000,
        toTs: 1_776_387_600_000,
        clearExisting: true,
        batchSize: 25,
        createDerivedAlerts: false,
      },
    );
    expect(observeLprSessionizationLag).toHaveBeenCalledWith(1_776_387_600_000);
  });

  it('records recognition ingest lag before forwarding the recognition', async () => {
    const analyticsService = {
      ingestLprRecognition: jest.fn().mockResolvedValue({ accepted: true }),
      listLprVehiclePolicies: jest.fn(),
      upsertLprVehiclePolicy: jest.fn(),
      deleteLprVehiclePolicy: jest.fn(),
      listLprPurposes: jest.fn(),
      replaceLprPurposes: jest.fn(),
      rebuildLprVisitSessions: jest.fn(),
      appendLprVisitorLog: jest.fn(),
      flagLprVisitToAuthorities: jest.fn(),
      recordLprVisitDecision: jest.fn(),
    };
    const controller = new LprController(analyticsService as never);

    await controller.ingestRecognition('tenant-a', {
      eventId: 'lpr-1',
      timestamp: 1_776_384_000_000,
      cameraId: 'cam-1',
      plate: { text: 'MH12AB1234', confidence: 0.95 },
    } as never);

    expect(observeLprIngestLag).toHaveBeenCalledWith(1_776_384_000_000);
    expect(analyticsService.ingestLprRecognition).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        eventId: 'lpr-1',
        cameraId: 'cam-1',
      }),
    );
  });

  it('exposes stable public LPR visit session reads through the LPR router', async () => {
    const lprAuthorityRouting = {
      getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      getLprVisitSession: jest.fn().mockResolvedValue({ id: 'session-1' }),
      getLprVisitSummary: jest.fn().mockResolvedValue({ totalVisits: 1 }),
    };
    const controller = new LprController(lprAuthorityRouting as never);
    const req = {
      ip: '10.0.0.5',
      user: {
        sub: 'viewer-1',
        email: 'viewer@example.test',
      },
    } as never;

    await controller.getVisitSessions('tenant-a', req, {
      cameraId: 'cam-1',
      agentId: 'floor-a',
      plateText: 'MH12',
      from: 1_776_384_000_000,
      to: 1_776_387_600_000,
      page: '1',
      limit: '20',
    } as never);
    await controller.getVisitSession('tenant-a', 'session-1', req);
    await controller.getVisitSummary('tenant-a', req, {
      cameraId: 'cam-1',
      agentId: 'floor-a',
      from: 1_776_384_000_000,
      to: 1_776_387_600_000,
    } as never);

    expect(lprAuthorityRouting.getLprVisitSessions).toHaveBeenCalledWith(
      'tenant-a',
      {
        cameraId: 'cam-1',
        agentId: 'floor-a',
        plateText: 'MH12',
        from: '1776384000000',
        to: '1776387600000',
        page: '1',
        limit: '20',
      },
      expect.objectContaining({ sub: 'viewer-1' }),
      '10.0.0.5',
    );
    expect(lprAuthorityRouting.getLprVisitSession).toHaveBeenCalledWith(
      'tenant-a',
      'session-1',
      expect.objectContaining({ sub: 'viewer-1' }),
      '10.0.0.5',
    );
    expect(lprAuthorityRouting.getLprVisitSummary).toHaveBeenCalledWith(
      'tenant-a',
      {
        cameraId: 'cam-1',
        agentId: 'floor-a',
        from: '1776384000000',
        to: '1776387600000',
      },
      expect.objectContaining({ sub: 'viewer-1' }),
      '10.0.0.5',
    );
  });

  it('forwards visit decisions without updating vehicle policy', async () => {
    const analyticsService = {
      ingestLprRecognition: jest.fn(),
      listLprVehiclePolicies: jest.fn(),
      upsertLprVehiclePolicy: jest.fn(),
      deleteLprVehiclePolicy: jest.fn(),
      listLprPurposes: jest.fn(),
      replaceLprPurposes: jest.fn(),
      rebuildLprVisitSessions: jest.fn(),
      appendLprVisitorLog: jest.fn(),
      flagLprVisitToAuthorities: jest.fn(),
      recordLprVisitDecision: jest.fn().mockResolvedValue({ id: 'session-1' }),
    };
    const controller = new LprController(analyticsService as never);

    await controller.recordVisitDecision(
      'tenant-a',
      'session-1',
      {
        decision: 'denied_entry',
        approvalNote: 'Guard denied entry from visit sheet',
      },
      {
        ip: '10.0.0.5',
        user: {
          sub: 'operator-1',
          email: 'operator@example.test',
        },
      } as never,
      'lnpr-decision-attempt-1',
    );

    expect(analyticsService.recordLprVisitDecision).toHaveBeenCalledWith(
      'tenant-a',
      'session-1',
      {
        decision: 'denied_entry',
        approvalNote: 'Guard denied entry from visit sheet',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
      },
      expect.objectContaining({ sub: 'operator-1' }),
      '10.0.0.5',
      'lnpr-decision-attempt-1',
    );
    expect(analyticsService.upsertLprVehiclePolicy).not.toHaveBeenCalled();
  });
});
