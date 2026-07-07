import fs from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();
const failures = [];

function read(file) {
  return fs.readFileSync(path.join(repoRoot, file), 'utf8');
}

function assert(condition, message) {
  if (!condition) failures.push(message);
}

const routeSource = read('apps/web/app/web-api/[...path]/route.ts');

assert(
  routeSource.includes('const CORE_API_BASE = ('),
  'web-api route must define CORE_API_BASE',
);
assert(
  routeSource.includes('const upstreamUrl = `${apiBase}/api/${path.join(\'/\')}${req.nextUrl.search}`;'),
  'web-api route must forward all /web-api paths to /api/* on core gateway',
);
assert(
  routeSource.includes('query token parameters are not allowed'),
  'web-api route must reject token query params',
);
assert(
  routeSource.includes("upstreamHeaders.set('Authorization', `Bearer ${accessToken}`);"),
  'web-api route must inject bearer token server-side',
);

const envFiles = ['.env.local.vm', '.env.vm', '.env.vm.example'];
for (const env of envFiles) {
  const source = read(env);
  const expectedKeys = [
    'API_BASE_INTERNAL=',
    'API_BASE_CORE=',
  ];
  for (const key of expectedKeys) {
    assert(source.includes(key), `${env} missing ${key}`);
  }
}

const alertsSource = read('services/alerts/src/app.service.ts');
assert(
  !alertsSource.includes('WatchlistStore'),
  'alerts service must not import WatchlistStore directly',
);

const watchlistController = read(
  'services/watchlist/src/domains/watchlist/watchlist.controller.ts',
);
assert(
  watchlistController.includes("cmd: 'watchlist.ingest_alert_match'"),
  'watchlist service must expose watchlist.ingest_alert_match message pattern',
);

if (failures.length) {
  console.error('domain-boundary-regression FAILED');
  for (const failure of failures) {
    console.error(` - ${failure}`);
  }
  process.exit(1);
}

console.log('domain-boundary-regression PASSED');
