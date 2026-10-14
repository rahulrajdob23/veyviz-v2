import {
  ServiceClientForensicsAiExecutionConfigSchema,
  ServiceClientRegistryCreateSchema,
  ServiceClientRegistryUpdateSchema,
} from './service-client.dto';

describe('service-client registry schemas', () => {
  it('accepts exactly one transport with a current owner epoch and rejects simultaneous selection', () => {
    for (const transport of ['mqtt', 'webhook']) {
      const topologySyncBinding = { action: 'select-transport', transport, expectedAssociationVersion: 12 };
      expect(ServiceClientRegistryUpdateSchema.parse({ topologySyncBinding }).topologySyncBinding).toEqual(topologySyncBinding);
    }
    for (const transport of ['both', ['mqtt', 'webhook']]) {
      expect(ServiceClientRegistryUpdateSchema.safeParse({ topologySyncBinding: {
        action: 'select-transport', transport, expectedAssociationVersion: 12,
      } }).success).toBe(false);
    }
  });
  it('preserves topology binding changes and refuses a raw assignment grant', () => {
    const topologySyncBinding = { action: 'enable', expectedAssociationVersion: 12,
      connectorDeviceId: 'device-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] };
    expect(ServiceClientRegistryUpdateSchema.parse({ topologySyncBinding }).topologySyncBinding).toEqual(topologySyncBinding);
    expect(ServiceClientRegistryUpdateSchema.safeParse({ topologySyncBinding: { ...topologySyncBinding, grant: {} } }).success).toBe(false);
  });
  it('carries the tailnet address through to the owner instead of stripping it', () => {
    const created = ServiceClientRegistryCreateSchema.parse({
      clientId: 'vendor-face-ai-prod',
      displayName: 'Vendor Face AI Prod',
      tailnetAddress: ' 100.101.1.7 ',
    });

    expect(created.tailnetAddress).toBe('100.101.1.7');
  });

  it('accepts an empty tailnet address so an admin can revoke direct-feed authorization', () => {
    const updated = ServiceClientRegistryUpdateSchema.parse({
      tailnetAddress: '',
    });

    expect(updated.tailnetAddress).toBe('');
  });

  it('leaves the stored tailnet address alone when the field is absent', () => {
    const updated = ServiceClientRegistryUpdateSchema.parse({
      displayName: 'Renamed',
    });

    expect('tailnetAddress' in updated).toBe(false);
  });
});

describe('Forensics AI execution configuration boundary', () => {
  it('requires explicit mode and immutable model references and rejects extra fields', () => {
    const config = {
      state: 'active',
      mode: 'mock',
      recipeRef: 'synthetic_recipe_1',
      providerRef: 'mock_provider_1',
      modelRef: 'mock_model_1',
    };
    expect(ServiceClientForensicsAiExecutionConfigSchema.parse(config)).toEqual(
      config,
    );
    expect(
      ServiceClientForensicsAiExecutionConfigSchema.safeParse({
        ...config,
        webhookUrl: 'https://example.test',
      }).success,
    ).toBe(false);
    expect(
      ServiceClientForensicsAiExecutionConfigSchema.safeParse({
        ...config,
        modelRef: 'mock:model',
      }).success,
    ).toBe(false);
  });
});

const assignment = {
  action: 'save_disabled',
  expectedAssociationVersion: 0,
  connectorDeviceId: 'device-1',
  connectorAgentId: 'agent-1',
  cameraRefs: ['camera-1'],
  scopeRefs: ['scope-1'],
  requestedCapabilityVersions: { fixture_capability: '1' },
  kinds: ['observation_analysis'],
};
describe('Service Clients AI assignment boundary', () => {
  it('carries pending selection and version through existing create/update DTOs', () => {
    expect(
      ServiceClientRegistryCreateSchema.parse({
        clientId: 'ai-1',
        displayName: 'AI',
        aiWorkerAssignment: assignment,
      }).aiWorkerAssignment,
    ).toEqual(assignment);
    expect(
      ServiceClientRegistryUpdateSchema.parse({
        aiWorkerAssignment: assignment,
      }).aiWorkerAssignment,
    ).toEqual(assignment);
  });
  it.each([
    { grant: {} },
    { callbackUrl: 'https://untrusted.test' },
    { sessionEpoch: 99 },
    { scopeRefs: ['../other'] },
    { cameraRefs: ['camera-1', 'camera-1'] },
  ])('rejects raw authority and invalid references %j', (extra) => {
    expect(
      ServiceClientRegistryUpdateSchema.safeParse({
        aiWorkerAssignment: { ...assignment, ...extra },
      }).success,
    ).toBe(false);
  });
  it('accepts strict versioned unlink only', () => {
    expect(
      ServiceClientRegistryUpdateSchema.parse({
        aiWorkerAssignment: { action: 'unlink', expectedAssociationVersion: 1 },
      }).aiWorkerAssignment,
    ).toEqual({ action: 'unlink', expectedAssociationVersion: 1 });
    expect(
      ServiceClientRegistryUpdateSchema.safeParse({
        aiWorkerAssignment: {
          action: 'unlink',
          expectedAssociationVersion: 1,
          grant: {},
        },
      }).success,
    ).toBe(false);
  });
});
