type DashboardWorkspaceTitleSnapshot = {
  workspaceName?: string | null;
  mallName?: string | null;
};

type Discovery = {
  status?: string;
  tenant?: { realm?: string; displayName?: string };
  tenants?: { realm?: string; displayName?: string }[];
};

export function resolveAuthenticatedDashboardWorkspaceTitle(
  discovery: Discovery | null,
  sessionTenant: string | null | undefined,
): string {
  if (!sessionTenant?.trim()) return '';
  const match =
    discovery?.status === 'single'
      ? discovery.tenant
      : discovery?.status === 'multiple'
        ? discovery.tenants?.find((candidate) => candidate.realm === sessionTenant)
        : null;
  const name = match?.displayName?.trim();
  return match?.realm === sessionTenant && name && name.toLowerCase() !== match.realm?.toLowerCase()
    ? name
    : '';
}

/**
 * THE HEADING OVER A CUSTOMER'S DASHBOARD IS THEIR NAME, NEVER OURS.
 *
 * Both of these used to end at a product string — `'Veyviz Hub'` and `'Veyviz Mall'`. The real
 * workspace name comes from a DEPLOY-TIME list that names four legacy tenants (`kgf-studio` is
 * "Full Screen Cinemas" in it) and that nothing adds a console-created customer to. So every
 * customer the operator console creates fell straight through to the fallback and saw OUR brand as
 * the title of THEIR dashboard — measured on the cell, and reported by the owner with the word
 * circled in a screenshot.
 *
 * The fallback is now the workspace the session is actually in. A slug is not a pretty name, but it
 * is TRUE and it identifies whose data is on the screen, which is the entire job of this string. The
 * product name identifies nothing and is already on the sidebar logo.
 *
 * The empty fallback is deliberate over a product string: an empty heading is visibly wrong and gets
 * fixed, while "Veyviz Hub" looks intentional and is exactly what hid this for as long as it did.
 *
 * When a friendlier display name for console-created customers reaches the browser — it lives on the
 * tenancy record and has no route yet — it belongs ahead of the slug in this chain. What must never
 * come back is a product string.
 */
const DEMO_FIXTURE_NAME = 'Veyviz Mall';

function firstMeaningful(...candidates: Array<string | null | undefined>): string | undefined {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed !== DEMO_FIXTURE_NAME) return trimmed;
  }
  return undefined;
}

export function resolveInitialDashboardWorkspaceTitle(
  configuredName: string | null | undefined,
  workspace?: string | null,
): string {
  return firstMeaningful(configuredName, workspace) ?? '';
}

export function resolveDashboardWorkspaceTitle(
  snapshot: DashboardWorkspaceTitleSnapshot,
  workspace?: string | null,
): string {
  return firstMeaningful(snapshot.workspaceName, snapshot.mallName, workspace) ?? '';
}
