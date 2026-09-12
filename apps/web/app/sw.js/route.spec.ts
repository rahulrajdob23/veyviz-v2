import { GET } from './route';

describe('PWA service worker update activation', () => {
  it('does not activate an update until the customer chooses the existing Update action', async () => {
    const response = GET();
    const source = await response.text();
    const installHandler = source.match(/self\.addEventListener\('install',[\s\S]*?\n}\);/)?.[0];

    expect(installHandler).toBeDefined();
    expect(installHandler).not.toContain('skipWaiting');
    expect(source).toContain("if (type === 'SKIP_WAITING')");
    expect(source).toContain('self.skipWaiting()');
  });

  it('continues to keep authentication requests outside service-worker fetch handling', async () => {
    const source = await GET().text();

    expect(source).toContain("pathname.startsWith('/api/auth')");
    expect(source).toContain('if (isProtectedPath(url.pathname)) return;');
    expect(source).toContain('if (isAuthNavigationPath(url.pathname)) return;');
  });
});
