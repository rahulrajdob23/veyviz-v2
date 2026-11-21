import fs from 'node:fs';
import path from 'node:path';

const webRoot = path.resolve(__dirname, '..');
const read = (relativePath: string) => fs.readFileSync(path.join(webRoot, relativePath), 'utf8');

describe('customer stabilization Web lane contracts', () => {
  it('wires visible and online Watchlist refresh through the tested controller', () => {
    const source = read('components/watchlist/watchlist-workspace.tsx');
    expect(source).toContain("document.visibilityState === 'visible'");
    expect(source).toContain('window.navigator.onLine');
    expect(source).toContain('startWatchlistVisibleRefresh');
    expect(source).toContain("document.addEventListener('visibilitychange'");
  });

  it('keeps persistent installation entries and captures browser events before app providers', () => {
    expect(read('components/layout/top-bar.tsx')).toContain('<PwaInstallEntry compact />');
    expect(read('app/[locale]/settings/page.tsx')).toContain('<PwaInstallEntry />');
    const entry = read('components/pwa/pwa-install-entry.tsx');
    expect(entry).toContain("installAvailability === 'installed'");
    expect(entry).toContain("installAvailability === 'browser-menu'");
    expect(entry).toContain("installAvailability === 'unavailable'");
    expect(entry).toContain('updateAvailable');
    const layout = read('app/[locale]/layout.tsx');
    expect(layout).toContain(
      '<script id="veyviz-pwa-install" dangerouslySetInnerHTML={{ __html: PWA_INSTALL_PROMPT_SCRIPT }} />',
    );
    expect(layout.indexOf('id="veyviz-pwa-install"')).toBeLessThan(layout.indexOf('<AppProviders'));
    const bootstrap = read('lib/pwa/install-prompt.ts');
    expect(bootstrap).toContain("window.addEventListener('beforeinstallprompt'");
    expect(bootstrap).toContain("window.addEventListener('appinstalled'");
    const provider = read('components/providers/pwa-provider.tsx');
    expect(provider).toContain('window.addEventListener(PWA_INSTALL_STATE_EVENT, syncInstallState)');
    expect(provider).toContain('resolvePwaInstallAvailability');
  });

  it('keeps alert severity thresholds distinct from explicit notification severities', () => {
    const settings = read('app/[locale]/settings/page.tsx');
    expect(settings).toContain('normalizeNotificationSeverities');
    expect(settings).toContain('notifyOnSeverities');
    expect(settings).toContain("t('thresholdsNotConfigured')");
    expect(settings).not.toContain('<Input value={row.key}');
    expect(settings).not.toContain('const thresholdsFor');
    expect(settings).not.toContain('thresholds: sanitized.thresholds ??');
  });

  it('does not turn camera registry denial into empty inventory and uses tested state/readback helpers', () => {
    const hook = read('hooks/use-mock-data.ts');
    const registry = hook.slice(
      hook.indexOf('const fetchRegistry'),
      hook.indexOf('const request', hook.indexOf('const fetchRegistry')),
    );
    expect(registry).not.toContain('status === 403');
    const inventory = read('app/[locale]/inventory/page.tsx');
    expect(inventory).toContain('updateCameraAiHdPolicy');
    expect(inventory).toContain('resolveCameraInventoryPresentationState');
    expect(inventory).toContain('{copy.cameras.unavailable} {camerasError}');
    expect(inventory).toContain('camera.streamPolicy?.aiHdEnabled === true');
  });

  it('exposes owner-backed person recipient modes using named Settings recipients', () => {
    const workspace = read('components/watchlist/watchlist-workspace.tsx');
    const editor = read('components/watchlist/watchlist-person-editor-sheet.tsx');
    expect(workspace).toContain("'/web-api/alerts/notification-routing'");
    expect(workspace).toContain('normalizeRecipientOptions');
    expect(editor).toContain("'inherit' | 'add' | 'replace' | 'mute'");
    expect(editor).toContain('option.label');
    expect(editor).toContain('notifications:');
  });

  it('retries durable report delivery without regenerating the report', () => {
    const reports = read('app/[locale]/reports/page.tsx');
    const retry = reports.slice(
      reports.indexOf('const retryReport'),
      reports.indexOf('if (status ===', reports.indexOf('const retryReport')),
    );
    expect(retry).toContain("'/web-api/reports/' +");
    expect(retry).toContain("'/deliveries/retry'");
    expect(retry).not.toContain("post('/web-api/reports/run'");
    expect(retry).not.toContain('crypto.randomUUID()');
  });
});
