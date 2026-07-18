import * as fs from 'node:fs';
import * as path from 'node:path';

describe('alerts service boundary', () => {
  const root = path.resolve(__dirname, '..', '..');
  const appServicePath = path.join(root, 'app.service.ts');
  const modulePath = path.join(root, 'modules', 'alerts-core.module.ts');
  const controllerPath = path.join(
    root,
    'domains',
    'alerts',
    'alerts.controller.ts',
  );

  it('does not directly persist watchlist state in alerts service', () => {
    const appServiceSource = fs.readFileSync(appServicePath, 'utf8');
    const moduleSource = fs.readFileSync(modulePath, 'utf8');

    expect(appServiceSource.includes('WatchlistStore')).toBe(false);
    expect(moduleSource.includes('WatchlistStore')).toBe(false);
  });

  it('exposes only Alerts-owned message patterns', () => {
    const source = fs.readFileSync(controllerPath, 'utf8');
    const cmdRegex = /cmd:\s*'([^']+)'/g;
    const commands: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = cmdRegex.exec(source)) !== null) {
      commands.push(match[1]);
    }
    const invalid = commands.filter(
      (cmd) =>
        !cmd.startsWith('alerts.') &&
        !cmd.startsWith('alert-types.') &&
        !cmd.startsWith('notification-routing.') &&
        !cmd.startsWith('notification-deliveries.') &&
        !cmd.startsWith('mobile.push-devices.'),
    );
    expect(invalid).toEqual([]);
  });
});
