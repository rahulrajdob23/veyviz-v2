import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ReportCameraStatusRequestSchema, REPORT_CAMERA_STATUS_PATH } from '@veyviz/contracts/dist/report-camera-status';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { ReportCameraHealthInternalController } from './report-camera-health.controller';

const request = { tenantId: 'tenant-a', siteId: 'site-a' };
const own = { id: 'canonical-a', agentId: 'agent-a', cameraId: 'cam-a', site: 'site-a' };
const other = { id: 'canonical-b', agentId: 'agent-b', cameraId: 'cam-b', site: 'site-b' };
function fixture() {
  const cameras = { registry: jest.fn().mockResolvedValue({ tenantId: 'tenant-a', items: [own, other] }) };
  const live = { listAuthorizedCameras: jest.fn().mockResolvedValue([
    { ...own, status: 'offline', rtspUrl: 'rtsp://private.example' },
    { ...other, status: 'online' }, { id: 'foreign', status: 'online' },
  ]) };
  const control = { project: jest.fn(async (_identity: unknown, inventory: Record<string, unknown>[]): Promise<Record<string, unknown>[]> => inventory.map(row => ({ ...row, status: 'online' }))) };
  return { cameras, live, control, controller: new ReportCameraHealthInternalController(cameras as never, live as never, control as never) };
}

it('requires the internal guard on the exact read-only route and denies missing/wrong credentials', () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-internal-token';
  try {
    expect(Reflect.getMetadata(PATH_METADATA, ReportCameraHealthInternalController)).toBe(REPORT_CAMERA_STATUS_PATH);
    expect(Reflect.getMetadata(GUARDS_METADATA, ReportCameraHealthInternalController.prototype.read)).toEqual([InternalServiceGuard]);
    const context = (token?: string) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-internal-token': token } }) }) }) as unknown as ExecutionContext;
    expect(() => new InternalServiceGuard().canActivate(context())).toThrow(ForbiddenException);
    expect(() => new InternalServiceGuard().canActivate(context('wrong-token'))).toThrow(ForbiddenException);
    expect(new InternalServiceGuard().canActivate(context('fixture-internal-token'))).toBe(true);
  } finally { if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous; }
});

it('reuses media readiness for an offline heartbeat and returns only the authorized site IDs/status', async () => {
  const f = fixture();
  const result = await f.controller.read(request);
  expect(result).toEqual({ ...request, capturedAt: expect.any(String), cameras: [{ id: own.id, status: 'online' }] });
  expect(f.control.project).toHaveBeenCalledWith({ tenantId: request.tenantId, ownerSubject: 'reports-service', principalType: 'client' },
    [{ id: own.id, agentId: own.agentId, cameraId: own.cameraId, status: 'offline' }]);
  expect(JSON.stringify(result)).not.toMatch(/rtsp|private\.example|agentId|cameraId/);
});

it('preserves explicit error and unknown statuses without inventing offline results', async () => {
  const f = fixture();
  f.control.project.mockImplementation(async (_identity, inventory) => inventory);
  f.live.listAuthorizedCameras.mockResolvedValueOnce([{ ...own, status: 'error' }]);
  expect((await f.controller.read(request)).cameras).toEqual([{ id: own.id, status: 'error' }]);
  f.live.listAuthorizedCameras.mockResolvedValueOnce([]);
  expect((await f.controller.read(request)).cameras).toEqual([{ id: own.id, status: 'unknown' }]);
});

it('denies a foreign tenant registry before asking for readiness', async () => {
  const f = fixture();
  f.cameras.registry.mockResolvedValue({ tenantId: 'tenant-b', items: [own] });
  await expect(f.controller.read(request)).rejects.toThrow('tenant mismatch');
  expect(f.control.project).not.toHaveBeenCalled();
});

it('refuses contradictory duplicate Analytics identities before readiness projection', async () => {
  const f = fixture();
  f.live.listAuthorizedCameras.mockResolvedValue([{ ...own, status: 'online' }, { ...own, status: 'offline' }]);
  await expect(f.controller.read(request)).rejects.toThrow('Duplicate camera status IDs');
  expect(f.control.project).not.toHaveBeenCalled();
});

it.each(['foreign-id', 'unavailable'] as const)('fails closed for a %s projection result', async mode => {
  const f = fixture();
  f.control.project.mockResolvedValue([{ id: mode === 'foreign-id' ? 'foreign' : own.id,
    status: 'online', ...(mode === 'unavailable' ? { readinessStatus: 'unavailable' } : {}) }] as never);
  await expect(f.controller.read(request)).rejects.toThrow('readiness unavailable');
});

it('rejects caller-supplied inventory and malformed path segments through the registered request schema', () => {
  const pipe = new ZodValidationPipe(ReportCameraStatusRequestSchema);
  for (const body of [{ ...request, inventory: [own] }, { ...request, tenantId: '../tenant-b' }, { ...request, siteId: '' }]) {
    expect(() => pipe.transform(body, { type: 'body' })).toThrow();
  }
});
