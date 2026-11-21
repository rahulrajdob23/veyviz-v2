import type { WsTicketRecord } from '../ws/ws-ticket-store';
import { tenantState } from './tenant-state';
import { tenantCapabilityAccess } from './tenant-capability-access';

export type WsTicketAuthorization =
  | { ok: true; tenantId: string }
  | { ok: false; code: 401 | 403; reason: string };

/**
 * Everything that must be true AFTER a websocket ticket has been consumed and BEFORE the socket is
 * allowed to open.
 *
 * IT IS A FUNCTION BECAUSE IT WAS OTHERWISE UNTESTABLE. These three refusals lived inline in
 * `main.ts`, inside the `ws` `verifyClient` callback created during `NestFactory` bootstrap, where
 * nothing could reach them — and a review found the suspension check missing from exactly there
 * while every other door was covered. A security decision with no possible test is unfinished.
 *
 * `/ws/alerts` DOES NOT PASS THROUGH `OidcGuard`. It is a raw HTTP upgrade handled by the `ws`
 * server, so the Nest guard chain never runs and none of this is inherited. That is the whole reason
 * the suspension check has to be repeated here rather than trusted from one layer up.
 *
 * `isRevoked` is injected rather than imported: `RevocationsResolverService` is a Nest provider that
 * opens a TCP client to IAM in its constructor, and a test of THIS logic must not.
 */
export async function authorizeWsTicket(
  consumed: WsTicketRecord,
  isRevoked: (tenantId: string, sid?: string, jti?: string) => Promise<boolean>,
): Promise<WsTicketAuthorization> {
  if (await isRevoked(consumed.tenantId, consumed.sid, consumed.jti)) {
    return { ok: false, code: 401, reason: 'session revoked' };
  }

  const tenantId = consumed.tenantId.trim();
  if (!tenantId) {
    return { ok: false, code: 401, reason: 'tenant required' };
  }

  if ((await tenantState.verdictFor(tenantId)).decision === 'stop') {
    return { ok: false, code: 403, reason: 'tenant suspended' };
  }
  if (!(await tenantCapabilityAccess.scopeAllowed(tenantId, consumed.scope).catch(() => false))) {
    return { ok: false, code: 403, reason: 'workspace feature disabled' };
  }

  return { ok: true, tenantId };
}
