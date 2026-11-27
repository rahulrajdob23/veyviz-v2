jest.mock('jose', () => ({ createRemoteJWKSet: jest.fn(() => jest.fn()), jwtVerify: jest.fn() }));
jest.mock('../ticketing-ledger-transport', () => ({ isLedgerTicketingTlsContext: jest.fn() }));
import { jwtVerify } from 'jose';
import { isLedgerTicketingTlsContext } from '../ticketing-ledger-transport';
import { readTicketActionFactsTransport, ticketActionFactsAudience } from './ticketing-action-facts-read';

const request = { tenantId:'tenant-a', siteId:'site-a', registryId:'camera-a', actorId:'actor-a',
  eventId:'event-a', incidentId:'incident-a', cycleId:'cycle-a', expectedVersion:2,
  action:'claim' as const, commandId:'command-a', nonce:'8d91d55c-642f-4377-a56e-f2313cd49dd7' };
const env = { TICKETING_ACTION_FACTS_READ_ENABLED:'true', TICKETING_GROUP_ROUTING_ENABLED:'true',
  TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT:'123456789012', TICKETING_STAFF_GROUPS_TENANT_ID:'tenant-a' };
const facts = { tenantId:'tenant-a', siteId:'site-a', registryId:'camera-a', actorId:'actor-a', eventId:'event-a',
  incidentId:'incident-a', cycleId:'cycle-a', eventVersion:2, groupId:'group-a', groupRevision:1, workflowId:'workflow-a',
  policyRevision:'revision-a', state:'unclaimed' as const, assigneeId:null, acceptRoleIds:['guard'] };

beforeEach(() => { jest.resetAllMocks(); jest.mocked(isLedgerTicketingTlsContext).mockReturnValue(true); });

it('binds the complete request and nonce to a short-lived workload proof and bounded owner receipt', async () => {
  const now = Math.floor(Date.now()/1000);
  jest.mocked(jwtVerify).mockResolvedValue({ payload:{ aud:ticketActionFactsAudience(request), iat:now, exp:now+60 }, protectedHeader:{} } as never);
  const owner = { readTicketActionFactsV3:jest.fn().mockResolvedValue(facts) };
  const receipt = await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env);
  expect(receipt).toMatchObject({ version:3, facts });
  expect(owner.readTicketActionFactsV3).toHaveBeenCalledWith(
    { tenantId:request.tenantId, siteId:request.siteId, registryId:request.registryId, actorId:request.actorId },
    { eventId:request.eventId, incidentId:request.incidentId, cycleId:request.cycleId, expectedVersion:request.expectedVersion },
    { action:request.action, commandId:request.commandId });
  expect(ticketActionFactsAudience({...request,nonce:'00a0678c-f9f0-4a36-86b1-a765a1b2a838'})).not.toBe(ticketActionFactsAudience(request));
  expect(ticketActionFactsAudience({...request,action:'release'})).not.toBe(ticketActionFactsAudience(request));
  expect(ticketActionFactsAudience({...request,commandId:'command-b'})).not.toBe(ticketActionFactsAudience(request));
  expect(jwtVerify).toHaveBeenCalledWith('fixture',expect.anything(),expect.objectContaining({ subject:env.TICKETING_ACTION_FACTS_GATEWAY_WORKLOAD_SUBJECT, audience:ticketActionFactsAudience(request) }));
});

it('fails closed on disabled access, wrong tenant, missing TLS, altered audience or owner scope', async () => {
  const now = Math.floor(Date.now()/1000);
  const owner = { readTicketActionFactsV3:jest.fn().mockResolvedValue({...facts,registryId:'other'}) };
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,{...env,TICKETING_ACTION_FACTS_READ_ENABLED:'false'})).toBeNull();
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,{...env,TICKETING_STAFF_GROUPS_TENANT_ID:'other'})).toBeNull();
  jest.mocked(isLedgerTicketingTlsContext).mockReturnValueOnce(false);
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:'other', iat:now, exp:now+60 }, protectedHeader:{} } as never);
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:ticketActionFactsAudience(request), iat:now, exp:now+60 }, protectedHeader:{} } as never);
  expect(await readTicketActionFactsTransport({request:{...request,action:'release'},workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:ticketActionFactsAudience(request), iat:now, exp:now+60 }, protectedHeader:{} } as never);
  expect(await readTicketActionFactsTransport({request:{...request,commandId:'command-b'},workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:ticketActionFactsAudience(request), iat:now, exp:now+60 }, protectedHeader:{} } as never);
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
});

it('refuses invalid or expired workload proofs before reading owner facts', async () => {
  const now = Math.floor(Date.now()/1000);
  const owner = { readTicketActionFactsV3:jest.fn().mockResolvedValue(facts) };
  jest.mocked(jwtVerify).mockRejectedValueOnce(new Error('invalid signature or subject'));
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:ticketActionFactsAudience(request), iat:now-31, exp:now+60 }, protectedHeader:{} } as never);
  expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  expect(owner.readTicketActionFactsV3).not.toHaveBeenCalled();
});

it('withholds owner facts if the workload proof expires during the read', async () => {
  const now = Math.floor(Date.now()/1000);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
  try {
    jest.mocked(jwtVerify).mockResolvedValueOnce({ payload:{ aud:ticketActionFactsAudience(request), iat:now, exp:now+1 }, protectedHeader:{} } as never);
    const owner = { readTicketActionFactsV3:jest.fn(async () => { clock.mockReturnValue((now+1)*1000); return facts; }) };
    expect(await readTicketActionFactsTransport({request,workloadToken:'fixture'},undefined,owner,env)).toBeNull();
  } finally { clock.mockRestore(); }
});

it('binds closure facts to the requested action and returns only the enabled response shape', async () => {
  const now = Math.floor(Date.now()/1000);
  const attendance = { ...request, action: 'attend' as const };
  const enabled = { ...env, TICKETING_LEDGER_CLOSE_ENABLED: 'true' };
  const { acceptRoleIds, ...common } = facts;
  const closure = { ...common, action: 'attend', state: 'accepted', assigneeId: request.actorId,
    actionRoleIds: acceptRoleIds, evidenceRefs: { recordingId: 'evidence-a' }, evidenceRequired: false, verificationRequired: true };
  const owner = { readTicketActionFactsV3: jest.fn().mockResolvedValue(closure) };
  const raw = { request: attendance, workloadToken: 'fixture' };
  await expect(readTicketActionFactsTransport(raw, undefined, owner, env)).resolves.toBeNull();
  expect(owner.readTicketActionFactsV3).not.toHaveBeenCalled();
  const verified = { payload: { aud:ticketActionFactsAudience(attendance), iat:now, exp:now+60 }, protectedHeader:{} } as never;
  jest.mocked(jwtVerify).mockResolvedValue(verified);
  await expect(readTicketActionFactsTransport(raw, undefined, owner, enabled)).resolves.toMatchObject({ facts: closure });
  owner.readTicketActionFactsV3.mockResolvedValueOnce({ ...closure, action: 'resolve' });
  await expect(readTicketActionFactsTransport(raw, undefined, owner, enabled)).resolves.toBeNull();
  owner.readTicketActionFactsV3.mockResolvedValueOnce(facts);
  await expect(readTicketActionFactsTransport(raw, undefined, owner, enabled)).resolves.toBeNull();
});
