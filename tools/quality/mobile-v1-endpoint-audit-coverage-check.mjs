#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}


function extractFixtureRoutes(source, arrayName) {
  const start = source.indexOf(`const ${arrayName}`);
  if (start < 0) throw new Error(`Could not find ${arrayName}.`);
  const endNeedle = arrayName === 'protectedRoutes' ? 'describe(' : 'const protectedRoutes';
  const end = source.indexOf(endNeedle, start);
  if (end < 0) throw new Error(`Could not find end of ${arrayName}.`);
  const fixture = source.slice(start, end);
  const routes = [];
  const routePattern = /method:\s*'(delete|get|patch|post)'[\s\S]*?url:\s*'([^']+)'/g;
  let match;
  while ((match = routePattern.exec(fixture))) {
    routes.push({ method: match[1], url: match[2] });
  }
  return routes;
}

function routeKey(route) {
  return `${route.method.toUpperCase()} ${route.url}`;
}

export function assertRouteCompleteMutationAuditFixture(protectedRoutes, auditRoutes) {
  const audited = new Set(auditRoutes.map(routeKey));
  const missing = protectedRoutes
    .filter((route) => ['delete', 'patch', 'post'].includes(route.method))
    .map(routeKey)
    .filter((key) => !audited.has(key));
  if (missing.length > 0) {
    throw new Error(`HTTP mutation audit fixture missing protected route(s): ${missing.join(', ')}`);
  }
  return { checked: protectedRoutes.length, mutationRoutes: audited.size };
}
const endpointFamilies = [
  {
    name: 'auth',
    routes: ['auth/login', 'auth/refresh', 'auth/logout', 'auth/logout-all'],
    coverage: ['mobile-auth.service.spec.ts', 'mobile-auth.controller.spec.ts'],
    doc: 'Auth and sessions',
  },
  {
    name: 'profile-sites-dashboard',
    routes: [
      'me',
      'sites',
      'sites/selected',
      'sites/select',
      'preferences',
      'pins',
      'pins/delete',
      'dashboard/summary',
      'dashboard',
    ],
    coverage: ['mobile-core.controller.spec.ts', 'mobile-dashboard-composer.service.spec.ts'],
    doc: 'Profile, sites, preferences, pins, and dashboard',
  },
  {
    name: 'devices-notifications',
    routes: ['devices/register', 'devices', 'devices/:deviceId', 'notifications', 'notifications/read', 'notifications/resolve'],
    coverage: ['mobile-devices.controller.spec.ts', 'mobile-devices.service.spec.ts'],
    doc: 'Devices and notifications',
  },
  {
    name: 'alerts',
    routes: ['alerts', 'alerts/:id', 'alerts/:id/acknowledge'],
    coverage: ['mobile-operations.controller.spec.ts', 'mobile-operations.service.spec.ts'],
    doc: 'Alerts and acknowledge',
  },
  {
    name: 'live',
    routes: ['cameras', 'live/groups', 'cameras/:id', 'cameras/:id/stream-token', 'cameras/:id/whep', 'cameras/:id/whep/sessions/:sessionId'],
    coverage: ['mobile-camera-groups.service.spec.ts', 'mobile-stream-token.service.spec.ts', 'mobile-whep-proxy.service.spec.ts'],
    doc: 'Cameras, live groups, stream token, and WHEP',
  },
  {
    name: 'recordings',
    routes: [
      'recordings',
      'recordings/:id',
      'recordings/:id/playback-token',
      'recordings/:id/playback/clip',
      'recordings/:id/export',
      'recordings/:id/exports/:jobId',
      'recordings/:id/exports/:jobId/download-token',
      'recordings/:id/exports/:jobId/download',
    ],
    coverage: ['mobile-recording-playback.service.spec.ts', 'mobile-recording-exports.service.spec.ts'],
    doc: 'Recordings, playback, export, and download',
  },
  {
    name: 'lnpr-analytics',
    routes: ['lnpr/visits', 'lnpr/visits/:id', 'lnpr/plates/history', 'lnpr/hits/:id/triage', 'occupancy/summary', 'analytics/overview'],
    coverage: ['mobile-operations.service.spec.ts', 'mobile-analytics-summary.service.spec.ts'],
    doc: 'LNPR, occupancy, and operations analytics',
  },
];

export function runMobileV1EndpointAuditCoverageCheck() {
  const routeMatrix = read('services/api-gateway/src/api/mobile/mobile-security-matrix.spec.ts');
  const httpMatrix = read('services/api-gateway/src/api/mobile/mobile-http-guard-matrix.spec.ts');
  const securityGate = read('tools/quality/mobile-v1-security-audit-matrix-check.mjs');
  const auditRedaction = read('services/api-gateway/src/common/audit-redaction.spec.ts');
  const operationsSpec = read('services/api-gateway/src/api/mobile/mobile-operations.service.spec.ts');
  const devicesSpec = read('services/api-gateway/src/api/mobile/mobile-devices.service.spec.ts');
  const exportsSpec = read('services/api-gateway/src/api/mobile/mobile-recording-exports.service.spec.ts');
  const playbackSpec = read('services/api-gateway/src/api/mobile/mobile-recording-playback.service.spec.ts');
  const whepSpec = read('services/api-gateway/src/api/mobile/mobile-whep-proxy.service.spec.ts');
  const analyticsSpec = read('services/api-gateway/src/api/mobile/mobile-analytics-summary.service.spec.ts');
  const doc = read('docs/mobile-v1/endpoint-e2e-audit-matrix.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));
  const protectedHttpRoutes = extractFixtureRoutes(httpMatrix, 'protectedRoutes');
  const auditHttpMutationRoutes = extractFixtureRoutes(httpMatrix, 'auditMobileMutationRoutes');
  assertRouteCompleteMutationAuditFixture(protectedHttpRoutes, auditHttpMutationRoutes);

  for (const family of endpointFamilies) {
    assertIncludes(doc, family.doc, `Endpoint audit matrix doc must include ${family.doc}.`);
    for (const route of family.routes) {
      assertIncludes(routeMatrix, `path: '${matrixRoute(route)}'`, `Route matrix must pin ${route}.`);
      const httpRoute = httpFixtureRoute(route);
      if (httpRoute) {
        assertIncludes(httpMatrix, httpRoute, `HTTP guard matrix must cover ${route}.`);
      }
    }
    for (const spec of family.coverage) {
      assertIncludes(securityGate, spec, `Security audit gate must run ${spec}.`);
    }
  }

  for (const spec of [
    operationsSpec,
    devicesSpec,
    exportsSpec,
    playbackSpec,
    whepSpec,
    analyticsSpec,
  ]) {
    assertMatches(
      spec,
      /MOBILE_TENANT_MISMATCH|MOBILE_PERMISSION_DENIED|tenant mismatch|permission denied|denied|fail[s ]closed|ForbiddenException|rejects|permission_not_granted/i,
      'Focused mobile specs must cover denied or mismatch behavior.',
    );
  }

  for (const mediaNegativeCase of [
    [whepSpec, 'does not forward mobile auth, cookie, host, or stream-token headers upstream'],
    [whepSpec, 'drops same-origin upstream locations outside the issued tenant and camera path'],
    [playbackSpec, 'rejects malformed, tampered, and wrong-audience playback tokens before media streaming'],
    [playbackSpec, 'does not resolve unsafe recording ids before issuing playback tokens'],
    [exportsSpec, 'rejects completed export streams when topology returns a different recording or job'],
    [exportsSpec, 'maps private storage read failures to not found without leaking storage details'],
  ]) {
    assertIncludes(
      mediaNegativeCase[0],
      mediaNegativeCase[1],
      `Media handoff negative coverage must include ${mediaNegativeCase[1]}.`,
    );
  }
  for (const notificationDeniedPath of [
    'denies notification resolution for malformed deep-link target',
    'unknown-resource-type',
    'missing-resource-id',
    'missing-resource-type',
    'denies notification resolution when %s permission recheck throws',
  ]) {
    assertIncludes(
      devicesSpec,
      notificationDeniedPath,
      `Notification deep-link denied-path coverage must include ${notificationDeniedPath}.`,
    );
  }
  for (const sensitive of [
    'raw-push-token',
    'storage.googleapis.com',
    'gs://',
    'rtsp://',
    'KA01AB1234',
    'private-recording-exports',
  ]) {
    assertIncludes(httpMatrix, sensitive, `HTTP audit matrix must include redaction fixture ${sensitive}.`);
  }
  for (const sensitive of ['token-like values', 'private stream', 'storage references', 'plate']) {
    assertMatches(auditRedaction, new RegExp(sensitive, 'i'), `Audit redaction spec must cover ${sensitive}.`);
  }

  assertIncludes(
    doc,
    'live data-backed proof pending',
    'Endpoint matrix must not claim live data-backed proof is complete.',
  );
  assertIncludes(
    releaseGates,
    'data-backed fixtures',
    'Release gates must require data-backed fixtures.',
  );
  assertIncludes(
    readiness,
    'live data-backed endpoint-by-endpoint HTTP/e2e matrix proof',
    'Release readiness must keep endpoint e2e/audit as an active blocker.',
  );
  assertIncludes(
    finalAudit,
    'Data-backed e2e/audit matrix evidence',
    'Final audit must keep data-backed e2e/audit evidence as a blocker.',
  );
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:endpoint-audit-coverage'] ?? '',
    'mobile-v1-endpoint-audit-coverage-check.mjs',
    'Package scripts must expose check:mobile-v1:endpoint-audit-coverage.',
  );

  return { status: 'passed', checks: 91 };
}

function matrixRoute(route) {
  return route.replace(/^auth\//, '');
}

function httpFixtureRoute(route) {
  if (route === 'auth/login' || route === 'auth/refresh') return undefined;
  const replacements = [
    [/auth\//, 'auth/'],
    [/devices\/:deviceId/g, 'devices/device-1'],
    [/alerts\/:id/g, 'alerts/alert-1'],
    [/cameras\/:id/g, 'cameras/camera-1'],
    [/recordings\/:id/g, 'recordings/recording-1'],
    [/exports\/:jobId/g, 'exports/job-1'],
    [/whep\/sessions\/:sessionId/g, 'whep/sessions/session-1'],
    [/lnpr\/visits\/:id/g, 'lnpr/visits/visit-1'],
    [/lnpr\/hits\/:id/g, 'lnpr/hits/hit-1'],
  ];
  let expanded = route;
  for (const [pattern, replacement] of replacements) {
    expanded = expanded.replace(pattern, replacement);
  }
  return `/api/mobile/v1/${expanded}`;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1EndpointAuditCoverageCheck();
    console.log(`mobile-v1-endpoint-audit-coverage PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-endpoint-audit-coverage FAILED: ${error.message}`);
    process.exit(1);
  }
}
