jest.mock('jose', () => ({ decodeJwt:jest.fn() }));
jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient:jest.fn() }));
import { decodeJwt } from 'jose';
import { of } from 'rxjs';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { readTicketActionFacts } from './ticketing-action-facts-client';

const scope = {tenantId:'tenant-a',siteId:'site-a',registryId:'camera-a',actorId:'actor-a'};
const target = {eventId:'event-a',incidentId:'incident-a',cycleId:'cycle-a',expectedVersion:2};
const facts = {...scope,eventId:target.eventId,incidentId:target.incidentId,cycleId:target.cycleId,eventVersion:2,
  groupId:'group-a',groupRevision:1,workflowId:'workflow-a',policyRevision:'policy-a',state:'unclaimed',assigneeId:null,acceptRoleIds:['guard']};
const priorFetch = global.fetch;
beforeEach(() => { jest.resetAllMocks(); process.env.TICKETING_ACTION_FACTS_READ_ENABLED='true'; });
afterEach(() => { delete process.env.TICKETING_ACTION_FACTS_READ_ENABLED; global.fetch=priorFetch; });

it('binds the action and command to the metadata audience and verifies the exact receipt', async () => {
  const now = Math.floor(Date.now()/1000);
  let audience = '';
  global.fetch=jest.fn(async (input: string | URL | Request) => { audience = new URL(String(input)).searchParams.get('audience')!;
    return new Response('a.b.c',{headers:{'Metadata-Flavor':'Google'}}); }) as jest.Mock;
  jest.mocked(decodeJwt).mockImplementation(() => ({aud:audience,iat:now,exp:now+30}));
  const close=jest.fn();
  const send=jest.fn((_pattern:unknown, payload:{request:unknown}) => of({version:3,requestDigest:ruleEpisodeHash(payload.request),expiresAt:(now+30)*1000,facts}));
  jest.mocked(createInternalTcpClient).mockReturnValue({send,close} as never);
  await expect(readTicketActionFacts(scope,target,'claim','command-a')).resolves.toEqual(facts);
  expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.tickets.action-facts.read.v3'},
    expect.objectContaining({request:expect.objectContaining({...scope,...target,action:'claim',commandId:'command-a'}),workloadToken:'a.b.c'}));
  expect(audience).toBe('https://operations-ledger.veyviz.internal/ticketing/action-facts/v3/' + ruleEpisodeHash(send.mock.calls[0][1].request));
  expect(createInternalTcpClient).toHaveBeenCalledWith(expect.objectContaining({tlsRequired:true,tlsServername:'operations-ledger-service'}));
  expect(close).toHaveBeenCalledTimes(1);
});

it('fails closed for disabled access, altered receipt and mismatched owner facts', async () => {
  delete process.env.TICKETING_ACTION_FACTS_READ_ENABLED;
  expect(await readTicketActionFacts(scope,target,'claim','command-a')).toBeNull();
  process.env.TICKETING_ACTION_FACTS_READ_ENABLED='true';
  const now = Math.floor(Date.now()/1000);
  let audience = '';
  global.fetch=jest.fn(async (input: string | URL | Request) => { audience=new URL(String(input)).searchParams.get('audience')!;
    return new Response('a.b.c',{headers:{'Metadata-Flavor':'Google'}}); }) as jest.Mock;
  jest.mocked(decodeJwt).mockImplementation(() => ({aud:audience,iat:now,exp:now+30}));
  const close=jest.fn();
  const send=jest.fn((_pattern:unknown,payload:{request:unknown}) => of({version:3,requestDigest:ruleEpisodeHash(payload.request),expiresAt:(now+30)*1000,facts:{...facts,actorId:'other'}}));
  jest.mocked(createInternalTcpClient).mockReturnValue({send,close} as never);
  expect(await readTicketActionFacts(scope,target,'claim','command-a')).toBeNull();
  send.mockImplementationOnce(() => of({version:3,requestDigest:'0'.repeat(64),expiresAt:(now+30)*1000,facts}));
  expect(await readTicketActionFacts(scope,target,'release','command-b')).toBeNull();
  expect(close).toHaveBeenCalledTimes(2);
});
