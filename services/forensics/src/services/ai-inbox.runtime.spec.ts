import {
  AiInboxRuntimeAuthority,
  AiInboxRuntimePublisher,
  unconfiguredAiSource,
  unconfiguredAiResult,
} from './ai-inbox.runtime';
import type { AiInboxRequest, AiInboxResult } from '@veyviz/contracts';

describe('AI inbox runtime owner ports', () => {
  const request: AiInboxRequest = {
    schemaVersion: 'veyviz.ai-job.v1.target',
    requestId: 'v41_inbox_request',
    kind: 'observation_analysis',
    binding: {
      tenantId: 'v41_inbox_tenant',
      connectorAgentId: 'v41_inbox_box',
      serviceClientId: 'v41_inbox_ai',
      associationVersion: 1,
      jobId: 'v41_inbox_job',
      cameraRef: 'v41_inbox_camera',
      scopeRef: 'v41_inbox_scope',
      scopeKind: 'site',
      sourceEpoch: 'v41_inbox_source',
      configurationRevision: 'config-v1',
      recipeVersion: 'recipe-v1',
      providerVersion: 'provider-v1',
      modelGeneration: 'model-v1',
    },
    capability: 'person_presence_interval',
    requestedInterval: { from: '2026-09-11T08:00:00Z', to: '2026-09-11T08:00:10Z' },
    createdAt: '2026-09-11T08:00:00Z',
    deadlineAt: '2026-09-11T09:00:00Z',
    priority: 1,
    costBudget: { maxRuntimeMs: 30000 },
    requester: { owner: 'alerts', referenceId: 'v41_inbox_episode', generation: 1 },
  };
  const route = {
    tenantId: 'v41_inbox_tenant',
    serviceClientId: 'v41_inbox_ai',
    connectorAgentId: 'v41_inbox_box',
    associationVersion: 1,
  };
  const grant = {
    association: {
      tenantId: 'v41_inbox_tenant',
      serviceClientId: 'v41_inbox_ai',
      connectorAgentId: 'v41_inbox_box',
      associationVersion: 1,
      enabled: true,
    },
    installationRef: 'v41_inbox_install',
    sessionEpoch: 1,
    capabilities: { person_presence_interval: 1 },
    cameraRefs: ['v41_inbox_camera'],
    scopeRefs: ['v41_inbox_scope'],
    kinds: ['observation_analysis'],
  };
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
  it('checks committed source, configuration and exact assignment before identity authorization', async () => {
    const calls: string[] = [];
    const source = {
      assertCommittedSource: jest.fn(async () => {
        calls.push('source');
      }),
      assertCommittedConfiguration: jest.fn(async () => {
        calls.push('configuration');
      }),
    };
    const dependencies = {
      send: jest.fn(async (command: string) => {
        calls.push(command);
        return {
          data: command === 'device_identity.ai-request.resolve' ? route : grant,
        };
      }),
    };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      source,
      unconfiguredAiResult,
    );

    await expect(authority.authorizeSourceRequest(request)).resolves.toEqual(grant);
    expect(source.assertCommittedSource).toHaveBeenCalledWith(request);
    expect(source.assertCommittedConfiguration).toHaveBeenCalledWith(request);
    expect(calls).toEqual([
      'source',
      'configuration',
      'device_identity.ai-request.resolve',
      'device_identity.ai-request.authorize',
    ]);

    source.assertCommittedSource.mockRejectedValueOnce(new Error('source missing'));
    await expect(authority.authorizeSourceRequest(request)).rejects.toThrow('source missing');
    expect(dependencies.send).toHaveBeenCalledTimes(2);
  });
  it('fences new claim input on a stale delivery pin while preserving result settlement on the accepted assignment', async () => {
    const saved = { ...request, requester: { ...request.requester, owner: 'forensics' as const } };
    const source = {
      assertCommittedSource: jest.fn(async () => undefined),
      assertCommittedConfiguration: jest.fn(async () => undefined),
      getClaimInput: jest.fn(),
    };
    const result = { validate: jest.fn(async () => undefined), apply: jest.fn() };
    const current = { ...route, aiDeliveryVersion: 5,
      aiDelivery: { mode: 'mqtt', enabled: { forensics: false, topology: false, watchlist: false } } };
    const dependencies = { send: jest.fn(async () => ({ data: current })) };
    const dispatch = { target: 'ai_inbox', tenantId: route.tenantId, delivery: {
      clientId: route.serviceClientId, version: 4, associationVersion: route.associationVersion,
    } };
    const dispatches = { readTaskDispatch: jest.fn(async () => dispatch) };
    const authority = new AiInboxRuntimeAuthority(dependencies as never, source, result, dispatches as never);
    await expect(authority.getClaimInput(saved)).rejects.toThrow(/delivery route changed/);
    expect(source.getClaimInput).not.toHaveBeenCalled();
    await expect(authority.validateResult(saved, {} as AiInboxResult)).resolves.toBeUndefined();
    expect(result.validate).toHaveBeenCalledTimes(1);

    dependencies.send.mockResolvedValueOnce({ data: { ...current, associationVersion: 2 } });
    await expect(authority.validateResult(saved, {} as AiInboxResult)).rejects.toThrow(/assignment is stale/);
  });
  it('refuses submission when committed model/configuration revisions have no owner', async () => {
    const dependencies = { send: jest.fn() };
    const source = {
      assertCommittedSource: jest.fn(async () => undefined),
      assertCommittedConfiguration: jest.fn(async () => {
        throw new Error('committed AI configuration owner is unavailable');
      }),
    };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      source,
      unconfiguredAiResult,
    );
    await expect(authority.authorizeSourceRequest(request)).rejects.toThrow(
      /configuration owner is unavailable/,
    );
    expect(dependencies.send).not.toHaveBeenCalled();
  });
  it('refuses a changed assignment route before request authorization', async () => {
    const source = {
      assertCommittedSource: jest.fn(async () => undefined),
      assertCommittedConfiguration: jest.fn(async () => undefined),
    };
    const dependencies = {
      send: jest.fn(async () => ({ data: { ...route, associationVersion: 2 } })),
    };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      source,
      unconfiguredAiResult,
    );
    await expect(authority.authorizeSourceRequest(request)).rejects.toThrow(/stale or ambiguous/);
    expect(dependencies.send).toHaveBeenCalledTimes(1);
    expect(dependencies.send).toHaveBeenCalledWith(
      'device_identity.ai-request.resolve',
      expect.objectContaining({ scopeKind: 'site', scopeRef: 'v41_inbox_scope' }),
    );
  });
  it('delegates claim-time media material to the source owner and leaves unsupported jobs empty', async () => {
    const input = {
      schemaVersion: 'veyviz.forensics.face-search-input.v1' as const,
      source: {
        type: 'registered_recording' as const,
        recordingId: 'v41_inbox_recording',
        cameraRef: 'v41_inbox_camera',
        scopeRef: 'v41_inbox_scope',
        scopeKind: 'site' as const,
        url: 'https://media.example.test/recording.mp4?token=short',
        interval: { from: '2026-09-11T08:00:00Z', to: '2026-09-11T08:00:10Z' },
      },
      subject: {
        personRef: 'v41_inbox_person',
        faceUrl: 'https://media.example.test/face.jpg',
        minimumConfidence: 0.8,
      },
    };
    const source = {
      assertCommittedSource: jest.fn(async () => undefined),
      assertCommittedConfiguration: jest.fn(async () => undefined),
      getClaimInput: jest.fn(async () => input),
    };
    const dependencies = {
      send: jest.fn(async () => ({ data: route })),
    };
    const authority = new AiInboxRuntimeAuthority(
      dependencies as never,
      source,
      unconfiguredAiResult,
    );

    await expect(authority.getClaimInput(request)).resolves.toEqual(input);
    expect(source.getClaimInput).toHaveBeenCalledWith(request);
    expect(dependencies.send).toHaveBeenCalledWith('device_identity.ai-request.resolve', {
      tenantId: request.binding.tenantId,
      cameraRef: request.binding.cameraRef,
      scopeKind: request.binding.scopeKind,
      scopeRef: request.binding.scopeRef,
      capability: request.capability,
      kind: request.kind,
    });
    await expect(
      new AiInboxRuntimeAuthority(
        { send: jest.fn() } as never,
        unconfiguredAiSource,
        unconfiguredAiResult,
      ).getClaimInput(request),
    ).resolves.toBeUndefined();
  });
  it('delegates result meaning to the injected owner validator', async () => {
    const validate = jest.fn(async () => undefined);
    const result = { facts: ['mocked owner-approved fact'] } as unknown as AiInboxResult;
    const source = {
      assertCommittedSource: jest.fn(async () => undefined),
      assertCommittedConfiguration: jest.fn(async () => undefined),
    };
    const authority = new AiInboxRuntimeAuthority(
      { send: jest.fn(async () => ({ data: route })) } as never,
      source,
      { validate, apply: jest.fn(async () => undefined) },
    );

    await expect(authority.validateResult(request, result)).resolves.toBeUndefined();
    expect(validate).toHaveBeenCalledWith(request, result);
    validate.mockRejectedValueOnce(new Error('evidence is not bound'));
    await expect(authority.validateResult(request, result)).rejects.toThrow(
      'evidence is not bound',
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
