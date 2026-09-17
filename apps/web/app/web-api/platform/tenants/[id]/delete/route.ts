import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/delete` — request a customer's deletion.
 *
 * **THE SEGMENT IS `delete` BECAUSE THE GATEWAY'S IS**, and this file used to be called `withdraw`.
 * `platform-tenants.controller.ts` declares `@Post('tenants/:id/delete')`; `_upstream.ts` interpolates
 * the segment verbatim; so every press met Nest's unknown-route 404, which this area maps to a
 * deployment fault, and the operator was told the feature is not on this cell. Permanently, for a
 * request they got right. A route named for the thing it calls cannot drift like that again.
 *
 * IT REQUESTS AND DOES NOT PURGE, which is the honest reading of what the owner does. The command drives
 * one edge, to `DELETION_REQUESTED`, which drops the customer out of the published `ACTIVE`-only
 * allowlist and stops their people. Their DATA survives THIS route: the later stages are driven by
 * `tenancy.tenant.purge`, which has no route here at all — it takes a second operator's approval and is
 * not startable from this console. The dialog's copy (`noActionDeleting`) says exactly that.
 *
 * CORRECTED AT THE r3 INTEGRATION. This read "nothing drives `DELETION_REQUESTED -> FROZEN` or any later
 * stage, and the thirteen per-service purge commands in `libs/contracts` have no handler in any service".
 * The deep-purge lane falsified both and never touches `apps/web`, so nothing here moved. The clause
 * about the dialog had gone stale in the other direction too: the console lane REWROTE
 * `noActionDeleting` to describe the erasing as real machinery, so this header was claiming agreement
 * with copy that no longer said what it was agreeing with.
 *
 * `POST`, not method-`DELETE`, and the gateway gives the reason: the body carries an idempotency key, a
 * reason and the typed confirmation, and a `DELETE` with a required body is the one shape proxies, CDNs
 * and fetch wrappers are entitled to drop.
 *
 * THE TYPED CONFIRMATION IS THE OWNER'S RULE AND IS NOT RE-IMPLEMENTED HERE. `confirmSlug` is optional
 * on the wire and conditionally required by the owner, which reads the tenant and its identity-realm step
 * to decide. This route relays the field and nothing more; a BFF that judged when a confirmation was
 * needed would be a second copy of that rule, able to disagree with the one that enforces it.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'delete', rid);
}
