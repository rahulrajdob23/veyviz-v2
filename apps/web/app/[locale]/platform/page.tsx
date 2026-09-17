import { TenantInventoryWorkspace } from '@/components/platform/tenant-inventory-workspace';
import { requirePlatformOperatorSession } from '@/lib/platform/operator-portal.server';

export const dynamic = 'force-dynamic';

/**
 * The Veyviz operator console (pack 02 WI-3).
 *
 * No longer read-only, and the comment that said so is deleted rather than left to mislead: the
 * list creates, approves, suspends and reactivates, and each customer's name opens their detail.
 *
 * Deliberately outside the tenant navigation: this is a different audience signed into a
 * different realm, not a menu entry a customer admin could be granted.
 *
 * The realm is checked here, before anything renders, and again on every `/web-api/platform/**`
 * route. A session that is not on the operator realm gets a real Next 404 — see
 * `requirePlatformOperatorSession` for why the page needs its own check.
 */
export default async function PlatformOperatorPage() {
  await requirePlatformOperatorSession();

  return <TenantInventoryWorkspace />;
}
