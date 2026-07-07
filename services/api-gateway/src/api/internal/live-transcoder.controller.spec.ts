import { BadRequestException } from '@nestjs/common';
import { LiveTranscoderInternalController } from './live-transcoder.controller';

describe('LiveTranscoderInternalController', () => {
  function makeController() {
    const rtspAuth = {
      issuePublishTicket: jest.fn(async (grant) => ({
        token: `publish:${grant.path}`,
        expiresAt: '2026-01-01T00:00:00.000Z',
        refreshAt: '2025-12-31T23:59:00.000Z',
      })),
      issueReadTicket: jest.fn(async (grant) => ({
        token: `read:${grant.path}`,
        expiresAt: '2026-01-01T00:00:00.000Z',
        expiresInSec: 60,
      })),
      listReadyPublishPathDetails: jest.fn(),
    };
    const controller = new LiveTranscoderInternalController(
      rtspAuth as never,
      {} as never,
      {} as never,
    );
    return { controller, rtspAuth };
  }

  it('issues a scoped read ticket for SD H264 source reads', async () => {
    const { controller, rtspAuth } = makeController();

    const response = await controller.readTicket({
      tenantId: 'veyviz-prod',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
      targetPath: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd_h264',
    });

    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith({
      tenantId: 'veyviz-prod',
      subject: 'veyviz-live-transcoder',
      principalType: 'client',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      variant: 'sd',
      path: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
    });
    expect(response.data).toMatchObject({
      agentId: 'agent-1',
      cameraId: 'cam-1',
      variant: 'sd',
      path: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
      token: 'read:tenants/veyviz-prod/agents/agent-1/cam-1/sd',
      expiresAt: '2026-01-01T00:00:00.000Z',
      expiresInSec: 60,
    });
  });

  it('issues a scoped read ticket for viewer HD source reads', async () => {
    const { controller, rtspAuth } = makeController();

    await controller.readTicket({
      tenantId: 'veyviz-prod',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      sourcePath: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_source',
      targetPath: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_hevc',
    });

    expect(rtspAuth.issueReadTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: 'hd_source',
        path: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_source',
      }),
    );
  });

  it('rejects mismatched source and target transcode routes for read tickets', async () => {
    const { controller } = makeController();

    await expect(
      controller.readTicket({
        tenantId: 'veyviz-prod',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        sourcePath: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
        targetPath: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_hevc',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects read tickets when the source path belongs to another camera', async () => {
    const { controller, rtspAuth } = makeController();

    await expect(
      controller.readTicket({
        tenantId: 'veyviz-prod',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        sourcePath: 'tenants/veyviz-prod/agents/agent-2/cam-9/sd',
        targetPath: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd_h264',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rtspAuth.issueReadTicket).not.toHaveBeenCalled();
  });

  it('rejects publish tickets when the target path belongs to another camera', async () => {
    const { controller, rtspAuth } = makeController();

    await expect(
      controller.publishTicket({
        tenantId: 'veyviz-prod',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        sourcePath: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
        targetPath: 'tenants/veyviz-prod/agents/agent-2/cam-9/sd_h264',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rtspAuth.issuePublishTicket).not.toHaveBeenCalled();
  });
});
