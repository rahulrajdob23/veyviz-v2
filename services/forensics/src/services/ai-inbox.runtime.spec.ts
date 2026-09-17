import {
  AiInboxRuntimeAuthority,
  AiInboxRuntimePublisher,
  unconfiguredAiSource,
  unconfiguredAiResult,
} from './ai-inbox.runtime';
import type { AiInboxRequest, AiInboxResult } from '@veyviz/contracts';

describe('AI inbox runtime owner ports', () => {
  const request = { binding: { tenantId: 'v41_inbox_tenant' } } as AiInboxRequest;
  it('source-owner existence cannot be substituted by identity authorization', async () => {
    const dependencies = { send: jest.fn() };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      unconfiguredAiSource,
      unconfiguredAiResult,
    );
    await expect(authority.authorizeSourceRequest(request)).rejects.toThrow(/source owner/);
    expect(dependencies.send).not.toHaveBeenCalled();
  });
  it('unconfigured result owner fails closed rather than treating arbitrary facts as valid', async () => {
    const authority = new AiInboxRuntimeAuthority(
      { send: jest.fn() } as never,
      unconfiguredAiSource,
      unconfiguredAiResult,
    );
    await expect(authority.validateResult(request, {} as AiInboxResult)).rejects.toThrow(
      /result owner/,
    );
  });
  it('forwards verified worker identity to current identity owner and refuses malformed grant', async () => {
    const identity = {
      kind: 'service_client' as const,
      tenantId: 'v41_inbox_tenant',
      serviceClientId: 'v41_inbox_ai',
      installationRef: 'v41_inbox_install',
      sessionEpoch: 1,
    };
    const dependencies = { send: jest.fn(async () => ({ data: {} })) };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      unconfiguredAiSource,
      unconfiguredAiResult,
    );
    await expect(authority.resolveWorker(identity)).rejects.toThrow();
    expect(dependencies.send).toHaveBeenCalledWith('device_identity.ai-worker.resolve', {
      tenantId: identity.tenantId,
      identity,
    });
  });
  it('accepts only explicit existing bridge acceptance, never arbitrary truthy response', async () => {
    const dependencies = { send: jest.fn(async () => ({ data: { accepted: 'true' } })) };
    const publisher = new AiInboxRuntimePublisher(dependencies as never);
    const notice = { tenantId: 'v41_inbox_tenant' };
    await expect(publisher.publish('topic', JSON.stringify(notice))).rejects.toThrow(/unavailable/);
    dependencies.send.mockResolvedValueOnce({ data: { accepted: true } } as never);
    await expect(publisher.publish('topic', JSON.stringify(notice))).resolves.toBeUndefined();
    expect(dependencies.send).toHaveBeenLastCalledWith('mqtt.ai-notices.publish', {
      tenantId: notice.tenantId,
      topic: 'topic',
      notice,
    });
  });
});
