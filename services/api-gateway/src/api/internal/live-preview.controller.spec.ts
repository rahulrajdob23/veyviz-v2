import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { LiveTranscoderInternalGuard } from '../../auth/live-transcoder-internal.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { LivePreviewInternalController } from './live-preview.controller';

describe('LivePreviewInternalController', () => {
  const originalToken = process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
  const input = {
    tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a',
    sourcePath: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
  };
  const issued = { token: 'fixture-read-ticket', expiresAt: '2026-10-24T00:00:00Z', expiresInSec: 120 };
  const rtspAuth = { issueReadTicket: jest.fn().mockResolvedValue(issued) };
  const controller = new LivePreviewInternalController(rtspAuth as never);
  const args: Record<string, { index: number; pipes: ZodValidationPipe[] }> =
    Reflect.getMetadata(ROUTE_ARGS_METADATA, LivePreviewInternalController, 'readTicket');
  const pipe = Object.values(args).find(arg => arg.index === 0)!.pipes[0];

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN = 'fixture-live-token';
  });
  afterEach(() => {
    if (originalToken === undefined) delete process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN;
    else process.env.LIVE_VIDEO_INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('registers the narrow route with the existing dedicated internal token guard', () => {
    expect(Reflect.getMetadata(PATH_METADATA, LivePreviewInternalController)).toBe('/api/internal/live-preview');
    expect(Reflect.getMetadata(PATH_METADATA, controller.readTicket)).toBe('read-ticket');
    expect(Reflect.getMetadata(GUARDS_METADATA, controller.readTicket)).toEqual([LiveTranscoderInternalGuard]);
    const context = (token?: string) => ({
      switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-internal-token': token } }) }),
    } as unknown as ExecutionContext);
    expect(new LiveTranscoderInternalGuard().canActivate(context('fixture-live-token'))).toBe(true);
    expect(() => new LiveTranscoderInternalGuard().canActivate(context('wrong-token'))).toThrow(ForbiddenException);
    expect(() => new LiveTranscoderInternalGuard().canActivate(context())).toThrow(ForbiddenException);
  });

  it('issues only the fixed processor machine SD read grant', async () => {
    await expect(controller.readTicket(input)).resolves.toEqual({ data: {
      agentId: input.agentId, cameraId: input.cameraId, variant: 'sd', path: input.sourcePath, ...issued,
    } });
    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith({
      tenantId: 'tenant-a', subject: 'veyviz-processor', principalType: 'client', clientSurface: 'machine',
      workloadKind: 'sd-preview', protocol: 'rtsp', agentId: 'agent-a', cameraId: 'camera-a',
      variant: 'sd', path: input.sourcePath,
    });
  });

  it.each([
    { tenantId: 'tenant-b' }, { agentId: 'agent-b' }, { cameraId: 'camera-b' },
    { sourcePath: 'tenants/tenant-a/agents/agent-a/camera-a/hd_source' },
    { sourcePath: 'tenants/tenant-a/agents/agent-a/camera-a/sd_h264' },
    { sourcePath: `/${input.sourcePath}` },
  ])('rejects an identity or variant path mismatch %p', async override => {
    await expect(controller.readTicket({ ...input, ...override })).rejects.toBeInstanceOf(BadRequestException);
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it.each([
    { subject: 'other-workload' }, { workloadKind: 'live-transcoder' }, { variant: 'hd_ai' },
    { principalType: 'user' }, { tenantId: '../tenant-a' }, { agentId: 'agent/a' }, { cameraId: '' },
  ])('rejects untrusted authority or malformed identity fields %p through the registered body pipe', override => {
    expect(() => pipe.transform({ ...input, ...override }, { type: 'body' })).toThrow();
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });
});
