import {
  resolveAuthenticatedDashboardWorkspaceTitle,
  resolveDashboardWorkspaceTitle,
  resolveInitialDashboardWorkspaceTitle,
} from './dashboard-workspace-title';

describe('authenticated workspace title', () => {
  it('uses the selected tenant business name, including a name equal to its realm', () => {
    expect(resolveAuthenticatedDashboardWorkspaceTitle({ realm: 'tenant-a', displayName: 'Client A' }, 'tenant-a')).toBe('Client A');
    expect(resolveAuthenticatedDashboardWorkspaceTitle({ realm: 'realmtesting', displayName: 'realmtesting' }, 'realmtesting')).toBe('realmtesting');
  });

  it('never shows another tenant name or substitutes a page title for an unavailable name', () => {
    expect(resolveAuthenticatedDashboardWorkspaceTitle({ realm: 'tenant-b', displayName: 'Client B' }, 'tenant-a')).toBe('tenant-a');
    expect(resolveAuthenticatedDashboardWorkspaceTitle(undefined, 'tenant-a')).toBe('tenant-a');
    expect(resolveAuthenticatedDashboardWorkspaceTitle({ realm: 'tenant-a', displayName: ' ' }, 'tenant-a')).toBe('tenant-a');
    expect(resolveAuthenticatedDashboardWorkspaceTitle({ realm: 'tenant-a', displayName: 'Client A' }, undefined)).toBe('');
  });
});

describe('resolveDashboardWorkspaceTitle', () => {
  it('prefers tenant workspaceName over the legacy mallName', () => {
    expect(
      resolveDashboardWorkspaceTitle({
        workspaceName: 'Veyviz Production B',
        mallName: 'Veyviz Mall',
      }),
    ).toBe('Veyviz Production B');
  });

  it('keeps a configured mallName as the backward-compatible fallback', () => {
    expect(resolveDashboardWorkspaceTitle({ mallName: 'Full Screen Cinemas' })).toBe(
      'Full Screen Cinemas',
    );
  });

  // THE HEADING OVER A CUSTOMER'S DASHBOARD IS THEIR NAME, NEVER OURS.
  //
  // This suite used to assert the opposite: that an unnamed workspace renders 'Veyviz Hub'. That was
  // the defect written down as the specification. The configured name comes from a DEPLOY-TIME list
  // naming four legacy tenants, which nothing adds a console-created customer to, so every customer
  // the console creates fell through to it and saw OUR brand as the title of THEIR dashboard.
  // Measured on the cell and reported by the owner with the word circled in a screenshot.
  it('falls back to the signed-in workspace, never to the product name', () => {
    expect(resolveInitialDashboardWorkspaceTitle(undefined, 'kgf-studio')).toBe('kgf-studio');
    expect(resolveInitialDashboardWorkspaceTitle('', 'test1')).toBe('test1');
    expect(resolveDashboardWorkspaceTitle({}, 'mangoplantation')).toBe('mangoplantation');
    expect(resolveDashboardWorkspaceTitle({ workspaceName: '', mallName: '' }, 'sparemate')).toBe(
      'sparemate',
    );
  });

  it('prefers a configured name over the workspace slug', () => {
    expect(resolveInitialDashboardWorkspaceTitle('Full Screen Cinemas', 'kgf-studio')).toBe(
      'Full Screen Cinemas',
    );
    expect(
      resolveDashboardWorkspaceTitle({ workspaceName: 'Full Screen Cinemas' }, 'kgf-studio'),
    ).toBe('Full Screen Cinemas');
  });

  // 'Veyviz Mall' is the local demo fixture's value. Letting it through would put a demo mall's name
  // over a real customer's data, so it is discarded wherever it appears. Predates this change.
  it('discards the demo fixture name in favour of the real workspace', () => {
    expect(resolveInitialDashboardWorkspaceTitle('Veyviz Mall', 'test1')).toBe('test1');
    expect(resolveDashboardWorkspaceTitle({ mallName: 'Veyviz Mall' }, 'test1')).toBe('test1');
  });

  // An empty heading is visibly wrong and gets fixed. 'Veyviz Hub' looks intentional, which is
  // exactly why it survived this long.
  it('renders nothing rather than a product name when the workspace is unknown', () => {
    expect(resolveInitialDashboardWorkspaceTitle('Veyviz Mall', undefined)).toBe('');
    expect(resolveDashboardWorkspaceTitle({ mallName: 'Veyviz Mall' })).toBe('');
  });
});
