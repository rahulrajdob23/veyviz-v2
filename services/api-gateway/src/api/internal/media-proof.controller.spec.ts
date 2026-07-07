import { ServiceUnavailableException } from '@nestjs/common';
import { InternalMediaProofController } from './media-proof.controller';

describe('InternalMediaProofController', () => {
  const originalEnabled = process.env.MEDIA_PROOF_PUBLISHER_ENABLED;

  afterEach(() => {
    process.env.MEDIA_PROOF_PUBLISHER_ENABLED = originalEnabled;
  });

  it('issues scoped publish tickets for proof source streams when enabled', async () => {
    process.env.MEDIA_PROOF_PUBLISHER_ENABLED = 'true';
    const rtspAuth = {
      issuePublishTicket: jest.fn(async (grant) => ({
        token: `token:${grant.path}`,
        expiresAt: '2026-01-01T00:00:00.000Z',
        refreshAt: '2025-12-31T23:59:00.000Z',
      })),
    };
    const controller = new InternalMediaProofController(rtspAuth as never);

    const response = await controller.publishTickets({
      tenantId: 'veyviz-prod',
      streams: [
        {
          agentId: 'agent-1',
          cameraId: 'cam-1',
          variant: 'sd',
        },
        {
          agentId: 'agent-1',
          cameraId: 'cam-1',
          variant: 'hd_source',
        },
      ],
    });

    expect(rtspAuth.issuePublishTicket).toHaveBeenCalledWith({
      tenantId: 'veyviz-prod',
      subject: 'veyviz-media-proof-publisher',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      variant: 'sd',
      path: 'tenants/veyviz-prod/agents/agent-1/cam-1/sd',
    });
    expect(rtspAuth.issuePublishTicket).toHaveBeenCalledWith({
      tenantId: 'veyviz-prod',
      subject: 'veyviz-media-proof-publisher',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      variant: 'hd_source',
      path: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_source',
    });
    expect(response.data.streams).toHaveLength(2);
    expect(response.data.streams[1]).toMatchObject({
      path: 'tenants/veyviz-prod/agents/agent-1/cam-1/hd_source',
      token: 'token:tenants/veyviz-prod/agents/agent-1/cam-1/hd_source',
    });
  });

  it('refuses ticket minting unless the proof publisher is explicitly enabled', async () => {
    process.env.MEDIA_PROOF_PUBLISHER_ENABLED = 'false';
    const controller = new InternalMediaProofController({
      issuePublishTicket: jest.fn(),
    } as never);

    await expect(
      controller.publishTickets({
        tenantId: 'veyviz-prod',
        streams: [
          {
            agentId: 'agent-1',
            cameraId: 'cam-1',
            variant: 'sd',
          },
        ],
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
