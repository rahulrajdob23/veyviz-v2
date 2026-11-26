import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import {
  ticketingRoutingConfigureV3Audience,
  TicketingRoutingConfigureV3CommandSchema,
} from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { TicketingGroupRoutingPublicationOwner } from './ticketing-group-routing-publication.owner';
import { TicketingRoutingConfigureController } from './ticketing-routing-configure.controller';
import { TicketingRoutingNativeTypeChoicesV3CommandSchema, ticketingRoutingNativeTypeChoicesV3Audience }
  from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';
import { AlertTypeEntity } from '../models/alert-type.model';
import { AlertTriageGenerationEntity } from '../models/alert-triage.model';
import { typeSemanticRevision } from './alert-type-catalog-selection';

const mockKeySet: { keys: Awaited<ReturnType<typeof exportJWK>>[] } = { keys: [] };
jest.mock('jose', () => {
  const jose: typeof import('jose') = jest.requireActual('jose');
  return { ...jose, createRemoteJWKSet: () => (...args: Parameters<ReturnType<typeof jose.createLocalJWKSet>>) =>
    jose.createLocalJWKSet(mockKeySet)(...args) };
});
jest.mock('./ticketing-group-routing-publication.owner', () => ({ TicketingGroupRoutingPublicationOwner: jest.fn() }));
jest.mock('./response-policy.store', () => ({ MongoResponsePolicyStore: jest.fn() }));

describe('Ticketing routing owner workload authority', () => {
  const subject = '113233987570881431404';
  const command = TicketingRoutingConfigureV3CommandSchema.parse({
    actorId: 'owner',
    nonce: '38e09e4f-31b2-4c5f-a7e8-da5c26ac7a11',
    body: {
      operation: 'readiness',
      request: {
        draft: { tenantId: 'tenant-a', siteId: 'site-a', policyId: 'policy-a', revision: 1, digest: '0'.repeat(64) },
        cameraSelections: [{ ruleId: 'rule-a', registryId: 'camera-a' }],
      },
    },
  });
  const store = {};
  const camera = {};
  const readiness = jest.fn().mockResolvedValue({ status: 'ready' });
  const publishSourceBinding = jest.fn().mockResolvedValue({ status: 'published', bindingDigest: '9'.repeat(64) });
  const controller = new TicketingRoutingConfigureController(store as never, camera as never);
  const owner = jest.mocked(TicketingGroupRoutingPublicationOwner);
  let key: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

  const typeChoice = TicketingRoutingNativeTypeChoicesV3CommandSchema.parse({
    version: 3, tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', actorId: 'owner',
    permissionId: 'alerts.response_policies.configure', nonce: '38e09e4f-31b2-4c5f-a7e8-da5c26ac7a11',
  });
  const nativeType: AlertTypeEntity = {
    tenantId: 'tenant-a', id: 'native-type', key: 'intrusion', label: 'Native intrusion', category: 'suspicious',
    enabled: true, defaultSeverity: 'medium', isDefault: false, scope: { cameraIds: ['camera-a'] },
  };

  function readQuery<R>(result: R) {
    type Query = {
      maxTimeMS(): Query; limit(): Query; session(): Query; lean(): Query; exec(): Promise<R>;
    };
    const query: Query = { maxTimeMS: () => query, limit: () => query, session: () => query, lean: () => query,
      exec: async () => result };
    return query;
  }

  function typeChoiceFixture() {
    const findOne = jest.fn(() => readQuery({ tenantId: 'tenant-a' }));
    const find = jest.fn(() => readQuery([nativeType,
      { ...nativeType, id: 'disabled', key: 'disabled', enabled: false },
      { ...nativeType, id: 'foreign', key: 'foreign', scope: { cameraIds: ['camera-b'] } },
      { ...nativeType, id: 'watchlist', key: 'watchlist_match' },
    ]));
    const readCurrentScopeInSession = jest.fn().mockResolvedValue({ tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a' });
    const session = {};
    const transaction = jest.fn(async (work: (input: object) => Promise<unknown>) => work(session));
    const model = jest.fn((name: string) => name === AlertTypeEntity.name ? { find } :
      name === AlertTriageGenerationEntity.name ? { findOne } : undefined);
    const subject = new TicketingRoutingConfigureController({ model, transaction } as never, { readCurrentScopeInSession } as never);
    return { subject, session, transaction, readCurrentScopeInSession, find, findOne };
  }

  beforeAll(async () => {
    const generated = await generateKeyPair('RS256');
    key = generated.privateKey;
    mockKeySet.keys.push({ ...await exportJWK(generated.publicKey), kid: 'fixture-key', alg: 'RS256' });
  });
  beforeEach(() => {
    owner.mockReset();
    readiness.mockClear();
    publishSourceBinding.mockClear();
    owner.mockImplementation(() => ({ readiness, publishSourceBinding } as unknown as TicketingGroupRoutingPublicationOwner));
    jest.replaceProperty(process, 'env', {
      ...process.env,
      TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_GROUP_ROUTING_TENANTS: 'tenant-a',
      TICKETING_GATEWAY_ALERTS_WORKLOAD_SUBJECT: subject,
      INTERNAL_SERVICE_TOKEN: 'fixture-private-rpc',
      INTERNAL_SERVICE_TOKEN_FILE: '',
    });
  });
  afterEach(() => jest.restoreAllMocks());

  function sign(input = command, signer = subject, secondsAgo = 0) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
      .setIssuer('https://accounts.google.com').setSubject(signer)
      .setAudience(ticketingRoutingConfigureV3Audience(input)).setIssuedAt(now - secondsAgo)
      .setExpirationTime(now + 60).sign(key);
  }

  function signTypeChoice(input = typeChoice) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
      .setIssuer('https://accounts.google.com').setSubject(subject)
      .setAudience(ticketingRoutingNativeTypeChoicesV3Audience(input)).setIssuedAt(now).setExpirationTime(now + 60).sign(key);
  }

  it('reads one configured native type at the signed camera with its exact semantic revision', async () => {
    const fixture = typeChoiceFixture();
    await expect(fixture.subject.nativeTypeChoices({ command: typeChoice, workloadToken: await signTypeChoice(),
      internalToken: 'fixture-private-rpc' })).resolves.toEqual({
      version: 3, tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a',
      types: [{ alertTypeKey: 'intrusion', alertTypeRevision: typeSemanticRevision(nativeType), label: 'Native intrusion' }],
    });
    expect(fixture.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(fixture.readCurrentScopeInSession).toHaveBeenCalledWith(fixture.session, 'tenant-a', 'camera-a');
    expect(fixture.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });

  it('denies changed or unknown cameras, a wrong-purpose proof and native routing off', async () => {
    const fixture = typeChoiceFixture();
    const internalToken = 'fixture-private-rpc';
    const workloadToken = await signTypeChoice();
    await expect(fixture.subject.nativeTypeChoices({ command: { ...typeChoice, registryId: 'camera-b' },
      workloadToken, internalToken })).rejects.toMatchObject({ status: 403 });
    await expect(fixture.subject.nativeTypeChoices({ command: typeChoice, workloadToken: await sign(),
      internalToken })).rejects.toMatchObject({ status: 403 });
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'false';
    await expect(fixture.subject.nativeTypeChoices({ command: typeChoice, workloadToken,
      internalToken })).rejects.toMatchObject({ status: 403 });
    expect(fixture.transaction).not.toHaveBeenCalled();
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    fixture.readCurrentScopeInSession.mockResolvedValueOnce({ tenantId: 'tenant-a', siteId: 'other-site', registryId: 'camera-a' });
    await expect(fixture.subject.nativeTypeChoices({ command: typeChoice, workloadToken,
      internalToken })).rejects.toMatchObject({ status: 403 });
    fixture.readCurrentScopeInSession.mockRejectedValueOnce(new Error('generic_camera_scope_unavailable'));
    await expect(fixture.subject.nativeTypeChoices({ command: typeChoice, workloadToken,
      internalToken })).rejects.toMatchObject({ status: 503 });
    expect(fixture.find).not.toHaveBeenCalled();
  });

  it('dispatches only the exact verified actor and body to the existing publication owner', async () => {
    const workloadToken = await sign();
    await expect(controller.configure({ command, workloadToken, internalToken: 'fixture-private-rpc' }))
      .resolves.toEqual({ status: 'ready' });
    expect(readiness).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', actorId: 'owner' }, command.body.request);
    const authorize = owner.mock.calls[0][2]!.allowsConfigure;
    await expect(authorize({} as never, { tenantId: 'tenant-a', siteId: 'site-a', actorId: 'owner' })).resolves.toBe(true);
    await expect(authorize({} as never, { tenantId: 'tenant-a', siteId: 'site-b', actorId: 'owner' })).resolves.toBe(false);
  });

  it('binds the exact published camera with the same verified workload authority', async () => {
    const request = {
      tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', areaId: 'area-a', alertTypeKey: 'intrusion',
      published: { tenantId: 'tenant-a', siteId: 'site-a', policyId: 'policy-a', revision: 2, digest: '0'.repeat(64) },
      expectedBindingDigest: null,
    };
    const binding = TicketingRoutingConfigureV3CommandSchema.parse({ ...command, body: { operation: 'bindSource', request } });
    const workloadToken = await sign(binding);
    await expect(controller.configure({ command: binding, workloadToken, internalToken: 'fixture-private-rpc' }))
      .resolves.toEqual({ status: 'bound', bindingDigest: '9'.repeat(64) });
    expect(publishSourceBinding).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a', actorId: 'owner' }, request);
  });

  it('refuses a changed command, another workload, and stale authority before creating the owner', async () => {
    const internalToken = 'fixture-private-rpc';
    const workloadToken = await sign();
    for (const request of [
      { command: { ...command, actorId: 'other' }, workloadToken, internalToken },
      { command, workloadToken: await sign(command, '223233987570881431404'), internalToken },
      { command, workloadToken: await sign(command, subject, 60), internalToken },
      { command, workloadToken, internalToken: 'fixture-wrong-rpc' },
    ]) {
      await expect(controller.configure(request)).rejects.toMatchObject({ status: 403 });
    }
    process.env.TICKETING_GROUP_ROUTING_TENANTS = 'tenant-b';
    await expect(controller.configure({ command, workloadToken, internalToken })).rejects.toMatchObject({ status: 403 });
    expect(owner).not.toHaveBeenCalled();
  });
});
