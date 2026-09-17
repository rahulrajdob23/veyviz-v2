import { type NextRequest, type NextResponse } from 'next/server';
import { requestId } from '@/app/web-api/_shared';
import { handleTenantLifecycleAction } from '@/app/web-api/platform/_upstream';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * `POST /web-api/platform/tenants/:id/purge` — destroy a customer's data.
 *
 * THE SECOND HALF OF A DELETION, AND THE ONLY ROUTE IN THIS CONSOLE THAT DESTROYS ANYTHING. `delete`
 * one directory over requests the deletion: it drives one edge to `DELETION_REQUESTED`, drops the
 * customer out of the published allowlist and stops their people. Their data survives it. This one
 * walks every owner service, deletes their Keycloak realm — users, passwords, sessions and client
 * secrets in one call — and lands the tenant in `DELETED`. There is no undo and no route that puts any
 * of it back.
 *
 * IT ADDS NO POSTURE OF ITS OWN, which is the whole reason it is four lines. Realm check, CSRF,
 * operator session, id grammar, per-action body schema, 202 contract and failure mapping are all
 * `handleTenantLifecycleAction`'s, shared with the other six writes. A private copy for the most
 * destructive one would be the copy where a guard is missing, and nobody would look for it here.
 *
 * THE SEGMENT IS `purge` BECAUSE THE GATEWAY'S IS. `platform-tenants.controller.ts` declares
 * `@Post('tenants/:id/purge')` and the shared handler interpolates the segment verbatim. The delete
 * route's own header records what a mismatch cost last time: it was called `withdraw`, every press met
 * Nest's unknown-route 404, this area maps that to a deployment fault, and the operator was told the
 * feature is not on this cell — permanently, for a request they got right.
 *
 * THE TWO REFUSALS THIS ROUTE EXISTS TO CARRY, both relayed by code and neither re-implemented here:
 *
 *  - `tenancy_purge_second_person_required` (403). The owner refuses a purge whose actor requested any
 *    of this tenant's deletions. It is the refusal an operator will really meet, because the person who
 *    asked for the deletion is the person most likely to come back and finish it.
 *  - `tenancy_purge_deletion_not_requested` (409). Nothing on record asked for this deletion.
 *
 * Answering either one here would mean reading this tenant's delete operations — rows no layer this
 * side of the owner holds — and would produce a second copy of the rule, able to disagree with the one
 * that enforces it. The same argument the delete route makes about the typed confirmation.
 *
 * WHAT THIS ROUTE DOES NOT MAKE TRUE. A purge started on a cell whose tenancy Deployment carries no
 * `<OWNER>_SERVICE_HOST` keys parks on `purge_target_not_configured` at the first owner — no attempt
 * spent, re-driven every 30 s — and `PURGING`'s only edge is `-> DELETED`, so there is no abandon. The
 * chart wiring and the owner handlers land before this door is worth pressing; the door existing is not
 * the claim that they have.
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const rid = requestId(req);
  const { id } = await ctx.params;
  return handleTenantLifecycleAction(req, id, 'purge', rid);
}
