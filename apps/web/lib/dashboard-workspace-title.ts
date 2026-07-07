type DashboardWorkspaceTitleSnapshot = {
  workspaceName?: string | null;
  mallName?: string | null;
};

export function resolveInitialDashboardWorkspaceTitle(
  configuredName: string | null | undefined,
): string {
  const normalizedName = configuredName?.trim();
  if (normalizedName && normalizedName !== 'Veyviz Mall') {
    return normalizedName;
  }
  return 'Veyviz Hub';
}

export function resolveDashboardWorkspaceTitle(snapshot: DashboardWorkspaceTitleSnapshot): string {
  const workspaceName = snapshot.workspaceName?.trim();
  if (workspaceName) {
    return workspaceName;
  }

  const mallName = snapshot.mallName?.trim();
  return mallName || 'Veyviz Mall';
}
