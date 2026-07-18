#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(scriptDir, '../..');

const SOURCE_ROOT = 'services/api-gateway/src';

const DIRECT_DB_PATTERNS = [
  { id: 'mongoose-module', pattern: /\bMongooseModule\b/ },
  { id: 'inject-model', pattern: /\bInjectModel\b/ },
  { id: 'mongoose-model-type', pattern: /\bModel\s*</ },
  { id: 'mongoose-import', pattern: /from\s+['"]mongoose['"]/ },
];

const CRITICAL_COMMAND_LITERALS = [
  'analytics.queue_breaches',
  'analytics.lnpr_events',
  'analytics.lnpr_stats',
  'analytics.lpr_visit_sessions',
  'analytics.lpr_visit_session',
  'analytics.lpr_visit_summary',
  'analytics.lpr_vehicle_policies.list',
  'analytics.lpr_vehicle_policies.upsert',
  'analytics.lpr_vehicle_policies.delete',
  'analytics.lpr_recognitions.ingest',
  'analytics.lpr_visit_sessions.visitor_log',
  'analytics.lpr_visit_sessions.decision',
  'analytics.lpr_visit_sessions.authority_flag',
  'analytics.lpr_visit_sessions.rebuild',
  'lpr.lnpr_events',
  'lpr.lnpr_stats',
  'lpr.visit_sessions',
  'lpr.visit_session',
  'lpr.visit_summary',
  'lpr.vehicle_policies.list',
  'lpr.vehicle_policies.upsert',
  'lpr.vehicle_policies.delete',
  'lpr.purposes.list',
  'lpr.purposes.replace',
  'lpr.recognitions.ingest',
  'lpr.visit_sessions.visitor_log',
  'lpr.visit_sessions.decision',
  'lpr.visit_sessions.authority_flag',
  'lpr.visit_sessions.rebuild',
  'operations.ledger.exceptions.decision',
  'operations.ledger.events',
  'operations.ledger.events.review',
  'operations.ledger.calibration_published',
  'forensics.searches.start',
  'forensics.searches.get',
  'forensics.callbacks.ingest',
  'reports.run',
  'reports.send_attachment',
  'alerts.create',
  'alerts.notify',
  'notification-deliveries.list',
  'notification-deliveries.retry',
  'notification-deliveries.resend',
];

const KNOWN_THINNESS_BLOCKERS = [
  {
    id: 'GATEWAY_IAM_BOOTSTRAP_ORCHESTRATION',
    file: 'services/api-gateway/src/api/internal/iam-bootstrap.controller.ts',
    owner: 'iam-service',
    issue: 'Gateway still decides or coordinates IAM bootstrap mutations.',
    nextAction:
      'Move bootstrap policy and mutation orchestration to iam-service; keep only authenticated forwarding in Gateway.',
    forbiddenPatterns: [
      /allowPermissionCatalogMutation/,
      /ensurePermissionCatalog/,
      /iamService\.upsertPermission/,
      /iamService\.upsertRole/,
      /iamService\.upsertBinding/,
      /for\s*\([^)]*permissions/,
      /for\s*\([^)]*roles/,
      /for\s*\([^)]*bindings/,
    ],
  },
  {
    id: 'TOPOLOGY_STREAM_POLICY_ORCHESTRATION',
    file: 'services/topology/src/services/cameras.service.ts',
    owner: 'runtime-config-controller',
    issue: 'Topology still persists and executes operational camera stream policy.',
    nextAction:
      'Move stream-policy versioning, registry updates, runtime refresh, MQTT publication, and retries to Runtime Config.',
    forbiddenPatterns: [
      /setStreamPolicy/,
      /publishStreamPolicy/,
      /scheduleStreamPolicyRetry/,
      /streamPolicyVersion/,
    ],
  },
  {
    id: 'RUNTIME_CONFIG_GENERIC_TOKEN_FALLBACK',
    file: 'services/runtime-config-controller/src/startup.ts',
    owner: 'runtime-config-controller',
    issue: 'Runtime Config owner authentication still accepts a shared generic token.',
    nextAction:
      'Require the dedicated Runtime Config owner token and fail closed when it is absent.',
    forbiddenPatterns: [
      /RUNTIME_CONFIG_INTERNAL_TOKEN\?\.trim\(\)\s*\|\|\s*env\.INTERNAL_SERVICE_TOKEN/,
      /RUNTIME_CONFIG_INTERNAL_TOKEN_FILE\?\.trim\(\)\s*\|\|\s*env\.INTERNAL_SERVICE_TOKEN_FILE/,
    ],
  },
  {
    id: 'FORENSICS_GENERIC_TOKEN_FALLBACK',
    file: 'services/api-gateway/src/common/internal-service-jwt.ts',
    owner: 'forensics-service',
    issue: 'Forensics owner JWT signing still accepts shared generic secrets or tokens.',
    nextAction:
      'Require the dedicated Forensics owner JWT secret and remove production generic fallbacks.',
    forbiddenPatterns: [
      /process\.env\.INTERNAL_SERVICE_JWT_SECRET/,
      /process\.env\.INTERNAL_SERVICE_TOKEN/,
    ],
  },
  {
    id: 'GATEWAY_FORENSICS_ORCHESTRATION',
    file: 'services/api-gateway/src/api/forensics/forensics.service.ts',
    owner: 'forensics-service',
    issue:
      'Gateway still shapes processor job/callback orchestration instead of delegating to a service-owned facade.',
    nextAction:
      'Move job orchestration and callback state to forensics-service; keep gateway as auth/validation/translation.',
    forbiddenPatterns: [
      /from ['"]\.\.\/cameras\/cameras\.service['"]/,
      /from ['"]\.\.\/recordings\/recordings\.service['"]/,
      /from ['"]\.\.\/watchlist\/watchlist\.service['"]/,
      /PermissionsResolverService/,
      /RealtimeWsService/,
      /resolveTenantForensicsConfig/,
      /TOPOLOGY_SERVICE_HOST/,
      /WATCHLIST_SERVICE_HOST/,
      /RECORDINGS_SERVICE_HOST/,
    ],
  },
  {
    id: 'GATEWAY_LIVE_HD_LEASE_STATE',
    file: 'services/api-gateway/src/api/live/live-hd-lease.service.ts',
    owner: 'live-media-control-service',
    issue: 'Gateway still owns HD AI lease behavior for service-client stream reads.',
    nextAction:
      'Move lease state and publisher/readiness classification behind a live/media-control facade.',
    forbiddenPatterns: [/\bRedis\b/, /new\s+Map\s*</, /live-hd-lease-redis/],
  },
  {
    id: 'GATEWAY_LIVE_SD_TRANSCODE_STATE',
    file: 'services/api-gateway/src/api/live/live-sd-transcode-lease.service.ts',
    owner: 'live-media-control-service',
    issue: 'Gateway still owns browser SD transcode lease behavior.',
    nextAction:
      'Move SD lease orchestration behind the same live/media-control facade while preserving public routes.',
    forbiddenPatterns: [/\bRedis\b/, /new\s+Map\s*</, /live-sd-transcode-lease-redis/],
  },
  {
    id: 'GATEWAY_LIVE_HD_REDIS_STORE',
    file: 'services/api-gateway/src/services/live-hd-lease-redis.store.ts',
    owner: 'live-media-control-service',
    issue: 'Gateway still contains Redis-backed stream lease state implementation.',
    nextAction:
      'Relocate lease persistence to the live/media-control service or wrap it behind that service boundary.',
    presenceIsBlocker: true,
  },
  {
    id: 'GATEWAY_LIVE_SD_REDIS_STORE',
    file: 'services/api-gateway/src/services/live-sd-transcode-lease-redis.store.ts',
    owner: 'live-media-control-service',
    issue: 'Gateway still contains Redis-backed SD transcode lease state implementation.',
    nextAction:
      'Relocate lease persistence to the live/media-control service or wrap it behind that service boundary.',
    presenceIsBlocker: true,
  },
  {
    id: 'GATEWAY_LIVE_READINESS_ORCHESTRATION',
    file: 'services/api-gateway/src/api/live/live.service.ts',
    owner: 'live-media-control-service',
    issue: 'Gateway still reads MediaMTX path state and classifies codec/playback readiness.',
    nextAction:
      'Move MediaMTX readiness and codec classification behind the Signaling live-control facade.',
    forbiddenPatterns: [
      /listReadyPublishPathDetails/,
      /listReadyPublishPaths/,
      /isBrowserPlayableWhepCodec/,
    ],
  },
  {
    id: 'GATEWAY_REPORT_RECIPIENT_POLICY',
    file: 'services/api-gateway/src/api/reports/reports.controller.ts',
    owner: 'reports-service',
    issue:
      'Gateway still enforces report recipient policy instead of asking reports-service for policy/recipient decisions.',
    nextAction:
      'Move recipient policy resolution into reports-service; gateway should pass authenticated actor/tenant context.',
    forbiddenPatterns: [
      /assertRecipientsAllowed/,
      /configuredRecipientSet/,
      /resolveRecipients\s*\(/,
    ],
  },
  {
    id: 'GATEWAY_SERVICE_CLIENT_LIFECYCLE',
    file: 'services/api-gateway/src/api/service-clients/service-clients.service.ts',
    owner: 'device-identity-service',
    issue:
      'Gateway still coordinates service-client bootstrap, certificates, subscriptions, and runtime bundle shape.',
    nextAction:
      'Move lifecycle orchestration behind device-identity/service-client facade and keep gateway route-compatible.',
    forbiddenPatterns: [
      /INTEGRATION_SYNC_EVENTS_BY_DOMAIN/,
      /normalizeIntegrationSyncBody/,
      /assertServiceClientScopedSelfRequest/,
      /resolveWebhookPolicy/,
      /private readonly topologyClient/,
      /private readonly watchlistClient/,
      /resolveIngestApiBase/,
      /INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS/,
      /FORENSICS_PROCESSOR_BASE_URL/,
    ],
  },
  {
    id: 'GATEWAY_DEVICE_LIFECYCLE',
    file: 'services/api-gateway/src/api/device/device.service.ts',
    owner: 'device-identity-service',
    issue: 'Gateway still coordinates device bootstrap/certificate lifecycle.',
    nextAction:
      'Move device lifecycle orchestration behind device-identity facade with route-compatible gateway forwarding.',
    forbiddenPatterns: [
      /deviceHasActiveCertificate/,
      /getMappings\(tenantId, deviceId\)/,
      /rtspAuth\.kickPublishersForPaths/,
      /RtspAuthService/,
      /issuePublishTicket/,
      /requirePublishGrantPath/,
    ],
  },
  {
    id: 'GATEWAY_REDIS_PUBLISHER_LIFECYCLE',
    file: 'services/api-gateway/src/api/redis-publishers/redis-publishers.service.ts',
    owner: 'runtime-config-service',
    issue: 'Gateway still coordinates Redis publisher access lifecycle.',
    nextAction:
      'Move publisher lifecycle and ACL material orchestration behind runtime-config/device-identity ownership.',
    forbiddenPatterns: [
      /from ['"]ioredis['"]/,
      /\bnew\s+Redis\s*\(/,
      /ACL\s+SETUSER/,
      /passwordHash/,
    ],
  },
];

function normalizePath(value) {
  return value.split(path.sep).join('/');
}

function listSourceFiles(root) {
  if (!existsSync(root)) return [];
  const results = [];
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith('.ts')) continue;
      if (entry.name.endsWith('.spec.ts') || entry.name.endsWith('.test.ts')) {
        continue;
      }
      if (entry.name.endsWith('.d.ts')) continue;
      results.push(fullPath);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function commandFieldLiteralPattern(value) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b(?:cmd|command)\\s*:\\s*(['"\`])${escaped}\\1`);
}

function scanDirectDbOwnership(files, repoRoot) {
  const violations = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const { id, pattern } of DIRECT_DB_PATTERNS) {
      if (!pattern.test(text)) continue;
      violations.push({
        id,
        file: normalizePath(path.relative(repoRoot, file)),
      });
    }
  }
  return violations;
}

function scanRawCriticalCommands(files, repoRoot) {
  const violations = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const command of CRITICAL_COMMAND_LITERALS) {
      if (!commandFieldLiteralPattern(command).test(text)) continue;
      violations.push({
        command,
        file: normalizePath(path.relative(repoRoot, file)),
      });
    }
  }
  return violations;
}

function scanKnownBlockers(repoRoot) {
  return KNOWN_THINNESS_BLOCKERS.map((blocker) => {
    const { forbiddenPatterns = [], presenceIsBlocker = false, ...publicBlocker } = blocker;
    const absolute = path.join(repoRoot, ...blocker.file.split('/'));
    const present = existsSync(absolute) && statSync(absolute).isFile();
    const matchedPatterns = present
      ? forbiddenPatterns
          .filter((pattern) => pattern.test(readFileSync(absolute, 'utf8')))
          .map((pattern) => pattern.source)
      : [];
    const active = present && (presenceIsBlocker || matchedPatterns.length > 0);
    return {
      ...publicBlocker,
      present,
      matchedPatterns,
      status: active ? 'BLOCKED' : 'RESOLVED',
    };
  });
}

export function scanApiGatewayThinness(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? defaultRepoRoot);
  const sourceRoot = path.join(repoRoot, SOURCE_ROOT);
  const files = listSourceFiles(sourceRoot);
  const directDbViolations = scanDirectDbOwnership(files, repoRoot);
  const rawCriticalCommandViolations = scanRawCriticalCommands(files, repoRoot);
  const knownThinnessBlockers = scanKnownBlockers(repoRoot);
  const activeKnownBlockers = knownThinnessBlockers.filter(
    (blocker) => blocker.status === 'BLOCKED',
  );
  const guardrailsPassed =
    directDbViolations.length === 0 && rawCriticalCommandViolations.length === 0;
  const fullThinnessPassed = guardrailsPassed && activeKnownBlockers.length === 0;

  return {
    scanner: 'check-api-gateway-thinness',
    scannerVersion: 1,
    sourceRoot: SOURCE_ROOT,
    scannedFiles: files.length,
    directDbOwnership: {
      passed: directDbViolations.length === 0,
      violations: directDbViolations,
    },
    rawCriticalCommandStrings: {
      passed: rawCriticalCommandViolations.length === 0,
      violations: rawCriticalCommandViolations,
    },
    knownThinnessBlockers,
    guardrailsPassed,
    fullThinnessPassed,
    finalStatus: fullThinnessPassed ? 'PASS' : 'BLOCKED',
  };
}

function printHuman(result) {
  console.log(`API Gateway thinness guardrail: ${result.finalStatus}`);
  console.log(`- scanned files: ${result.scannedFiles}`);
  console.log(`- direct DB ownership: ${result.directDbOwnership.passed ? 'PASS' : 'FAIL'}`);
  console.log(
    `- raw critical command strings: ${result.rawCriticalCommandStrings.passed ? 'PASS' : 'FAIL'}`,
  );
  const blockers = result.knownThinnessBlockers.filter((item) => item.status === 'BLOCKED');
  console.log(`- known architecture blockers: ${blockers.length}`);
  for (const blocker of blockers) {
    console.log(`  - ${blocker.id}: ${blocker.file}`);
  }
}

function parseArgs(argv) {
  return {
    json: argv.includes('--json'),
    failOnKnownBlockers: argv.includes('--fail-on-known-blockers'),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = parseArgs(process.argv.slice(2));
  const result = scanApiGatewayThinness();
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }
  if (!result.guardrailsPassed) {
    process.exitCode = 1;
  } else if (args.failOnKnownBlockers && !result.fullThinnessPassed) {
    process.exitCode = 2;
  }
}
