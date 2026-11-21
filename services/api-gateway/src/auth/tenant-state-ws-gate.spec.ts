import { CAPABILITY_PACK_CATALOG } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { tenantCapabilityAccess } from './tenant-capability-access';
import type { WsTicketRecord } from '../ws/ws-ticket-store';
import { tenantState, type TenantStateVerdict } from './tenant-state';
import { authorizeWsTicket } from './tenant-state-ws-gate';

/**
 * `/ws/alerts` — the REAL websocket door, and the one a review found unenforced while every other
 * door in this lane was covered.
 *
 * It upgrades in the raw `ws` `verifyClient` callback during `main.ts` bootstrap, so `OidcGuard`
 * never runs on it. Nothing here is inherited from the guard chain and the ticket it consumes was
 * minted BEFORE the suspension — tickets live up to five minutes.
 */
describe('a websocket ticket cannot open a socket for a stopped customer', () => {
  const ticket: WsTicketRecord = {
    sub: 'user-1',
    tenantId: 'acme',
    roles: ['viewer'],
    sid: 'session-1',
    jti: 'jti-1',
    scope: 'alerts',
    expiresAt: Date.now() + 60_000,
  };

  const notRevoked = jest.fn().mockResolvedValue(false);
  let verdict: jest.SpyInstance;

  beforeEach(() => {
    notRevoked.mockClear().mockResolvedValue(false);
    verdict = jest.spyOn(tenantState, 'verdictFor');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function verdictOf(
    decision: TenantStateVerdict['decision'],
    reason = 'ACTIVE',
  ) {
    return { decision, reason } as TenantStateVerdict;
  }

  it('refuses a ticket minted before the suspension landed', async () => {
    verdict.mockResolvedValue(verdictOf('stop', 'SUSPENDED'));

    const result = await authorizeWsTicket(ticket, notRevoked);

    expect(result).toEqual({
      ok: false,
      code: 403,
      reason: 'tenant suspended',
    });
    expect(verdict).toHaveBeenCalledWith('acme');
  });

  it('403 and not 401, because a fresh token would not help', async () => {
    verdict.mockResolvedValue(verdictOf('stop', 'SUSPENDED'));
    const result = await authorizeWsTicket(ticket, notRevoked);
    expect(result.ok === false && result.code).toBe(403);
  });

  it('lets an active customer open the socket', async () => {
    verdict.mockResolvedValue(verdictOf('serve'));
    expect(await authorizeWsTicket(ticket, notRevoked)).toEqual({
      ok: true,
      tenantId: 'acme',
    });
  });

  it('lets a customer through when the catalog cannot be read', async () => {
    verdict.mockResolvedValue(verdictOf('unresolved', 'catalog_unavailable'));
    expect(await authorizeWsTicket(ticket, notRevoked)).toEqual({
      ok: true,
      tenantId: 'acme',
    });
  });

  it('still refuses a revoked session, and does not ask about the tenant', async () => {
    notRevoked.mockResolvedValue(true);
    verdict.mockResolvedValue(verdictOf('serve'));

    const result = await authorizeWsTicket(ticket, notRevoked);

    expect(result).toEqual({ ok: false, code: 401, reason: 'session revoked' });
    expect(verdict).not.toHaveBeenCalled();
  });

  it('refuses a ticket with no tenant before asking about one', async () => {
    verdict.mockResolvedValue(verdictOf('serve'));

    const result = await authorizeWsTicket(
      { ...ticket, tenantId: '   ' },
      notRevoked,
    );

    expect(result).toEqual({ ok: false, code: 401, reason: 'tenant required' });
    expect(verdict).not.toHaveBeenCalled();
  });
});

beforeEach(() => {
  jest.spyOn(tenantCapabilityAccess, 'current').mockImplementation(async (realm) => ({
    realm,
    moduleRevision: 1,
    capabilities: CAPABILITY_PACK_CATALOG.map((pack) => pack.id),
  }));
});
afterEach(() => {
  jest.restoreAllMocks();
});
