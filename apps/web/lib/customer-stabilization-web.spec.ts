import fs from 'node:fs';
import path from 'node:path';

const webRoot = path.resolve(__dirname, '..');
const read = (relativePath: string) => fs.readFileSync(path.join(webRoot, relativePath), 'utf8');

describe('customer stabilization Web lane contracts', () => {
  it('refreshes Watchlist only while visible and online within ten seconds', () => {
    const source = read('components/watchlist/watchlist-workspace.tsx');
    expect(source).toContain("document.visibilityState !== 'visible'");
    expect(source).toContain('!window.navigator.onLine');
    expect(source).toContain('8_000');
    expect(source).toContain("document.addEventListener('visibilitychange'");
  });

  it('keeps persistent installation entries in profile and Settings', () => {
    expect(read('components/layout/top-bar.tsx')).toContain('<PwaInstallEntry compact />');
    expect(read('app/[locale]/settings/page.tsx')).toContain('<PwaInstallEntry />');
    const entry = read('components/pwa/pwa-install-entry.tsx');
    expect(entry).toContain("installAvailability === 'installed'");
    expect(entry).toContain("installAvailability === 'browser-menu'");
    expect(entry).toContain("installAvailability === 'unavailable'");
    expect(entry).toContain('updateAvailable');
  });

  it('does not turn camera registry denial into empty inventory and verifies HD_AI readback', () => {
    const hook = read('hooks/use-mock-data.ts');
    const registry = hook.slice(
      hook.indexOf('const fetchRegistry'),
      hook.indexOf('const request', hook.indexOf('const fetchRegistry')),
    );
    expect(registry).not.toContain('status === 403');
    const inventory = read('app/[locale]/inventory/page.tsx');
    expect(inventory).toContain("fetch('/web-api/cameras/registry', { cache: 'no-store' })");
    expect(inventory).toContain('readCameraStreamPolicy');
    expect(inventory).toContain('{copy.cameras.unavailable} {camerasError}');
  });
});
