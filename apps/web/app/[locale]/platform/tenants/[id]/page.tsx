import { TenantDetailWorkspace } from '@/components/platform/tenant-detail-workspace';
import { requirePlatformOperatorSession } from '@/lib/platform/operator-portal.server';

export const dynamic = 'force-dynamic';

/**
 * One customer, and why they are stuck (operator playbook § 13).
 *
 * The realm is checked HERE, before anything renders, and again on every `/web-api/platform/**`
 * route this screen calls. Fencing only the API would still serve the console shell, its copy and
 * its layout to a customer-realm session, which answers "does Veyviz run a cross-tenant console?"
 * without a single API call.
 *
 * The id is NOT validated here. It is a caller-controlled path segment, and the place that must
 * refuse a malformed one is the place that puts it in a URL — `_upstream.ts`'s `TENANT_ID_PATTERN`,
 * on every route that takes it. A second check here would be a second thing to keep in step with
 * `services/tenancy` and would add nothing: the screen's answer for an id that names nobody is the
 * same either way.
 */
export default async function PlatformTenantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePlatformOperatorSession();
  const { id } = await params;

  return <TenantDetailWorkspace tenantId={id} />;
}
