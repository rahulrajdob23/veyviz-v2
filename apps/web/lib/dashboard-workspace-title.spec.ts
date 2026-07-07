import {
  resolveDashboardWorkspaceTitle,
  resolveInitialDashboardWorkspaceTitle,
} from './dashboard-workspace-title';

describe('resolveDashboardWorkspaceTitle', () => {
  it('prefers tenant workspaceName over the legacy mallName', () => {
    expect(
      resolveDashboardWorkspaceTitle({
        workspaceName: 'Veyviz Production B',
        mallName: 'Veyviz Mall',
      }),
    ).toBe('Veyviz Production B');
  });

  it('keeps mallName as the backward-compatible fallback', () => {
    expect(resolveDashboardWorkspaceTitle({ mallName: 'Veyviz Mall' })).toBe('Veyviz Mall');
  });

  it('uses a neutral initial title instead of the local demo mall fallback', () => {
    expect(resolveInitialDashboardWorkspaceTitle('Veyviz Mall')).toBe('Veyviz Hub');
    expect(resolveInitialDashboardWorkspaceTitle('Veyviz Production')).toBe('Veyviz Production');
  });
});
