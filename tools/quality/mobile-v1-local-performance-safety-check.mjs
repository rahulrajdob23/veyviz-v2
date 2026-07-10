#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) {
    throw new Error(message);
  }
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) {
    throw new Error(message);
  }
}

function assertBefore(source, beforeNeedle, afterNeedle, message) {
  const beforeIndex = source.indexOf(beforeNeedle);
  const afterIndex = source.indexOf(afterNeedle);
  if (beforeIndex < 0 || afterIndex < 0 || beforeIndex > afterIndex) {
    throw new Error(message);
  }
}

export function runMobileV1LocalPerformanceSafetyCheck() {
  const foundation = read('services/api-gateway/src/api/mobile/mobile-api-foundation.ts');
  const operations = read('services/api-gateway/src/api/mobile/mobile-operations.service.ts');
  const authController = read('services/api-gateway/src/api/mobile/mobile-auth.controller.ts');
  const operationsController = read('services/api-gateway/src/api/mobile/mobile-operations.controller.ts');
  const whepProxy = read('services/api-gateway/src/api/mobile/mobile-whep-proxy.service.ts');
  const devices = read('services/api-gateway/src/api/mobile/mobile-devices.service.ts');
  const cameraGroupSchemas = read(
    'services/api-gateway/src/api/mobile/mobile-camera-groups.schemas.ts',
  );
  const cameraGroups = read('services/api-gateway/src/api/mobile/mobile-camera-groups.service.ts');
  const dashboard = read('services/api-gateway/src/api/mobile/mobile-dashboard-composer.service.ts');
  const analytics = read('services/api-gateway/src/api/mobile/mobile-analytics-summary.service.ts');
  const screenState = read('apps/mobile/src/services/mobileScreenState.ts');
  const topologySessions = read('services/topology/src/services/mobile-sessions.service.ts');
  const pushJob = read('services/topology/src/models/mobile-push-delivery-job.model.ts');
  const pushWorker = read('services/api-gateway/src/api/mobile/mobile-push-delivery-worker.service.ts');
  const recordingWorker = read('services/recordings/src/workers/recording-export-worker.service.ts');
  const performanceReport = read('docs/mobile-v1/performance-report.md');
  const loadEvidencePlan = read('docs/mobile-v1/load-evidence-plan.md');

  assertMatches(
    foundation,
    /parseCursorLimit[\s\S]*Math\.min\(Math\.max\(Math\.floor\(limit\), 1\), 100\)/,
    'parseCursorLimit must clamp list limits to 1..100.',
  );
  assertMatches(
    operations,
    /function pageQuery[\s\S]*limit:\s*Math\.min\(numberFrom\(query\.limit,\s*25\),\s*100\)/,
    'Mobile operations list queries must clamp limits to <=100.',
  );
  assertMatches(
    devices,
    /function clampMobileListLimit[\s\S]*Math\.max\(1,\s*Math\.min\(100,\s*Math\.floor\(parsed\)\)\)/,
    'Mobile devices and notifications must clamp raw list limits before topology calls.',
  );
  assertMatches(
    devices,
    /mobile\.devices\.list[\s\S]*limit:\s*clampMobileListLimit\(limit,\s*25\)/,
    'Mobile device list must use the clamp before topology calls.',
  );
  assertMatches(
    devices,
    /mobile\.notifications\.list[\s\S]*limit:\s*clampMobileListLimit\(query\.limit,\s*25\)/,
    'Mobile notifications list must use the clamp before topology calls.',
  );
  assertMatches(
    cameraGroupSchemas,
    /z\.number\(\)\.finite\(\)\.int\(\)\.min\(1\)\.max\(200\)[\s\S]*\.default\(200\)/,
    'Mobile live groups must clamp the request limit to 1..200 with a bounded default.',
  );
  assertMatches(
    cameraGroups,
    /MobileCameraGroupsQuerySchema\.parse\(rawQuery\)[\s\S]*page:\s*1,[\s\S]*limit,[\s\S]*const railLimit = Math\.min\(12,\s*limit\)[\s\S]*\.slice\(0,\s*railLimit\)/,
    'Mobile live groups must parse the bounded schema, force page 1, and cap priority rails at 12.',
  );
  assertMatches(
    dashboard,
    /alerts\.list\(\s*\{\s*page:\s*1,\s*limit:\s*10,\s*\.\.\.baseScopeQuery\s*\}/,
    'Mobile dashboard alerts fanout must stay scoped and bounded at 10.',
  );
  assertMatches(
    dashboard,
    /cameras\.list\(\s*\{\s*page:\s*1,\s*limit:\s*100,[\s\S]{0,160}siteId:\s*scope\.siteId,[\s\S]{0,80}agentId:\s*scope\.floorId/,
    'Mobile dashboard camera fanout must stay scoped and bounded at 100.',
  );
  assertMatches(
    dashboard,
    /getLprVisitSessions\([\s\S]{0,100}\{\s*page:\s*'1',\s*limit:\s*'10',[\s\S]{0,160}siteId:\s*scope\.siteId,[\s\S]{0,80}agentId:\s*scope\.floorId/,
    'Mobile dashboard LNPR fanout must stay scoped and bounded at 10.',
  );
  assertMatches(
    dashboard,
    /activeAlerts:[\s\S]*\.slice\(0,\s*5\)[\s\S]*quickLive:[\s\S]*\.slice\(0,\s*6\)/,
    'Mobile dashboard rails must stay small for phone UX.',
  );
  assertMatches(
    dashboard,
    /listNotifications\([\s\S]*\{ limit: 25, unreadOnly: true \}/,
    'Mobile dashboard notification summary must use a bounded unread notification read.',
  );
  assertIncludes(
    dashboard,
    "settledWarning(notifications, 'notifications_unavailable')",
    'Mobile dashboard notification summary failures must degrade through warnings.',
  );
  if (dashboard.includes("status: 'backend_pending'")) {
    throw new Error('Mobile dashboard notifications must not stay hardcoded as backend_pending.');
  }
  assertMatches(
    analytics,
    /hotColdZones:[\s\S]*\.slice\(0,\s*10\)/,
    'Mobile occupancy hot/cold zone summaries must cap rows at 10.',
  );
  assertMatches(
    analytics,
    /queueBreaches:[\s\S]*\.slice\(0,\s*10\)/,
    'Mobile operations queue breach summaries must cap rows at 10.',
  );
  assertIncludes(
    analytics,
    "'analytics.hot_cold_zones.read'",
    'Optional hot/cold zone analytics must remain permission gated.',
  );
  assertMatches(
    analytics,
    /hotColdZonesAllowed\s*\?\s*this\.analytics\.getHotColdZones/,
    'Hot/cold zone analytics calls must remain conditional on the permission gate.',
  );
  assertMatches(
    analytics,
    /hasPermission\(\s*user,\s*'analytics\.trends\.read'\s*\)/,
    'Optional trends analytics must remain permission gated.',
  );
  assertMatches(
    authController,
    /route: 'auth\.login',[\s\S]*limit:\s*10,[\s\S]*windowMs:\s*60_000/,
    'Mobile auth login must retain a route-specific 10/minute rate limit.',
  );
  assertMatches(
    authController,
    /route: 'auth\.refresh',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile auth refresh must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    authController,
    /route: 'auth\.logout',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile auth logout must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    authController,
    /route: 'auth\.logoutAll',[\s\S]*limit:\s*10,[\s\S]*windowMs:\s*60_000/,
    'Mobile auth logout-all must retain a route-specific 10/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'alerts\.acknowledge',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile alert acknowledge must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'cameras\.streamToken',[\s\S]*limit:\s*60,[\s\S]*windowMs:\s*60_000/,
    'Mobile stream-token route must retain a route-specific 60/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'recordings\.playbackToken',[\s\S]*limit:\s*60,[\s\S]*windowMs:\s*60_000/,
    'Mobile recording playback-token must retain a route-specific 60/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'recordings\.export',[\s\S]*limit:\s*10,[\s\S]*windowMs:\s*60_000/,
    'Mobile recording export must retain a route-specific 10/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'recordings\.exportDownloadToken',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile recording export download-token must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'recordings\.playbackClip',[\s\S]*limit:\s*60,[\s\S]*windowMs:\s*60_000/,
    'Mobile recording playback clip stream must retain a route-specific 60/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'recordings\.exportDownload',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile recording export download stream must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'lnpr\.triage',[\s\S]*limit:\s*30,[\s\S]*windowMs:\s*60_000/,
    'Mobile LNPR triage must retain a route-specific 30/minute rate limit.',
  );
  assertMatches(
    operationsController,
    /route: 'cameras\.whep',[\s\S]*limit:\s*60,[\s\S]*windowMs:\s*60_000/,
    'Mobile WHEP proxy must retain a route-specific 60/minute rate limit.',
  );
  assertBefore(
    authController,
    "route: 'auth.login'",
    'await this.mobileAuth.login',
    'Mobile auth login limiter must run before the auth service call.',
  );
  assertBefore(
    operationsController,
    "route: 'alerts.acknowledge'",
    'await this.mobileOps.acknowledgeAlert',
    'Mobile alert acknowledge limiter must run before the alert service call.',
  );
  assertBefore(
    operationsController,
    "route: 'cameras.streamToken'",
    'await this.mobileStreamTokens.issue',
    'Mobile stream-token limiter must run before token issuance.',
  );
  assertBefore(
    operationsController,
    "route: 'recordings.export'",
    'await this.mobileRecordingExports.requestExport',
    'Mobile recording export limiter must run before export job creation.',
  );
  assertBefore(
    operationsController,
    "route: 'recordings.playbackClip'",
    'await this.mobileRecordingPlayback.streamPlaybackClip',
    'Mobile recording playback clip limiter must run before media streaming.',
  );
  assertBefore(
    operationsController,
    "route: 'recordings.exportDownload'",
    'await this.mobileRecordingExports.streamCompletedExport',
    'Mobile recording export download limiter must run before export media streaming.',
  );
  assertMatches(
    operationsController,
    /@Header\('Cache-Control', 'no-store'\)[\s\S]*async streamToken/,
    'Stream-token route must stay no-store.',
  );
  assertMatches(
    operationsController,
    /@Header\('Cache-Control', 'no-store'\)[\s\S]*async recordingExportDownload/,
    'Recording export download route must stay no-store.',
  );
  assertIncludes(
    whepProxy,
    'DEFAULT_WHEP_REQUEST_MAX_BYTES = 64 * 1024',
    'Mobile WHEP request payloads must keep a small default cap.',
  );
  assertIncludes(
    whepProxy,
    'DEFAULT_WHEP_RESPONSE_MAX_BYTES = 64 * 1024',
    'Mobile WHEP upstream responses must keep a small default cap.',
  );
  assertIncludes(
    whepProxy,
    'ABSOLUTE_WHEP_BODY_MAX_BYTES = 1024 * 1024',
    'Mobile WHEP body caps must keep an absolute upper bound.',
  );
  assertMatches(
    whepProxy,
    /readBody\(req, whepRequestBodyMaxBytes\(\)\)/,
    'Mobile WHEP proxy must cap request bodies before upstream fetch.',
  );
  assertMatches(
    whepProxy,
    /readUpstreamBody\(upstream, whepResponseBodyMaxBytes\(\), input\.req\)/,
    'Mobile WHEP proxy must cap upstream response bodies before returning them.',
  );
  assertMatches(
    screenState,
    /value\.slice\(0,\s*200\)\.map/,
    'Native WebView screen-state arrays must remain capped before injection.',
  );
  assertIncludes(
    topologySessions,
    'recentCount >= 20',
    'Recording export queue must retain a local rate-limit guard.',
  );
  assertIncludes(
    topologySessions,
    'clampPositiveInteger(input.leaseSeconds, 300, 30, 3600)',
    'Recording export worker leases must stay bounded.',
  );
  assertIncludes(
    topologySessions,
    'clampPositiveInteger(input.leaseSeconds, 120, 30, 900)',
    'Push delivery worker leases must stay bounded.',
  );
  assertMatches(
    recordingWorker,
    /MOBILE_RECORDING_EXPORT_WORKER_ENABLED/,
    'Recording export worker must remain disabled unless explicitly enabled.',
  );
  assertMatches(
    pushWorker,
    /MOBILE_PUSH_DELIVERY_WORKER_ENABLED/,
    'Mobile push delivery worker must remain disabled unless explicitly enabled.',
  );
  assertMatches(
    pushWorker,
    /MOBILE_PUSH_DELIVERY_WORKER_INTERVAL_MS[\s\S]*5000[\s\S]*1000[\s\S]*60000/,
    'Mobile push delivery worker interval must stay bounded.',
  );
  for (const forbidden of ['pushToken', 'encryptedPushToken', 'pushTokenHash']) {
    if (pushJob.includes(forbidden)) {
      throw new Error(`Push delivery jobs must not persist ${forbidden}.`);
    }
  }
  assertIncludes(
    performanceReport,
    'Local Performance Safety Gate',
    'Performance report must document the local Pack 17 safety gate.',
  );
  assertIncludes(
    performanceReport,
    'does not replace real tenant load proof',
    'Performance report must keep real pilot-volume load proof as a release blocker.',
  );
  assertIncludes(
    performanceReport,
    'check:mobile-v1:load-evidence-plan',
    'Performance report must reference the load evidence plan gate.',
  );
  assertIncludes(
    loadEvidencePlan,
    'Status: executable locally; blocked pending pilot tenant inputs for the real run.',
    'Load evidence plan must keep pilot-volume proof blocked on external inputs.',
  );
  assertIncludes(
    loadEvidencePlan,
    'artifacts/mobile-v1/load-evidence/',
    'Load evidence plan must require safe artifact output under artifacts/mobile-v1/load-evidence/.',
  );

  return {
    checks: 57,
    status: 'passed',
  };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1LocalPerformanceSafetyCheck();
    console.log(
      `mobile-v1-local-performance-safety PASSED (${result.checks} checks)`,
    );
  } catch (error) {
    console.error(`mobile-v1-local-performance-safety FAILED: ${error.message}`);
    process.exit(1);
  }
}
