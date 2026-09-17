import { StaffWorkspace } from '@/components/platform/staff-workspace';
import { requirePlatformOperatorSession } from '@/lib/platform/operator-portal.server';

export const dynamic = 'force-dynamic';

/**
 * Staff — Veyviz's own colleagues, on the realm this cell calls its operator realm.
 *
 * The realm is checked HERE, before anything renders, and again on `/web-api/platform/operators`.
 * A session that is not on the operator realm gets a real Next 404 — see
 * `requirePlatformOperatorSession` for why the page needs its own check rather than trusting the
 * route beneath it.
 *
 * The PERMISSION is not checked here and deliberately so: an operator who may reach the console but
 * holds no `platform.operators.view` is REFUSED by the gateway and told which permission they are
 * missing, which is an answer they can act on. Hiding the screen from them would leave them with a
 * missing menu item and nothing to ask for.
 */
export default async function PlatformStaffPage() {
  await requirePlatformOperatorSession();

  return <StaffWorkspace />;
}
