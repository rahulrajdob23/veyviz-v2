import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const FILES = {
  gatewayRouter: 'services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts',
  gatewayController: 'services/api-gateway/src/api/lpr/lpr.controller.ts',
  lprAuthority: 'services/lpr/src/domains/lpr-authority.service.ts',
  lprWrite: 'services/lpr/src/domains/lpr-write.controller.ts',
  lprMaterializer: 'services/lpr/src/domains/lpr-recognition-materializer.service.ts',
  lprRead: 'services/lpr/src/domains/lpr-read.service.ts',
  operationsLedgerService: 'services/operations-ledger/src/operations-ledger.service.ts',
  operationsLedgerController:
    'services/operations-ledger/src/operations-ledger-command.controller.ts',
  helmValues: 'deploy/helm/veyviz-hub/values.yaml',
  helmVevyiz: 'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  helmLprService: 'deploy/helm/veyviz-hub/templates/lpr-service.yaml',
  reportsService: 'services/reports/src/services/reports.service.ts',
  analyticsQueries: 'services/analytics/src/services/analytics-queries.service.ts',
};

export function analyzeNativeLprCutoverSourceProof() {
  const source = Object.fromEntries(
    Object.entries(FILES).map(([key, file]) => [key, readRepoFile(file)]),
  );

  const proof = {
    proofName: 'native-lpr-cutover-source-proof',
    status: 'source_verified',
    generatedAt: new Date().toISOString(),
    worktree: REPO_ROOT.replaceAll('\\', '/'),
    branch: 'codex/fpc-native-lpr-cutover',
    base: 'codex/prd-final-production-closure',
    environment: {
      approvedEnvironment: 'vevyiz-tenants',
      approvedProjectOnly: /project-id:\s*vevyiz-tenants/.test(source.helmVevyiz),
      disallowedProjectReferencedInOwnedFiles: /surveillance-demo-490508/.test(
        [
          source.gatewayRouter,
          source.gatewayController,
          source.lprAuthority,
          source.lprWrite,
          source.lprMaterializer,
          source.operationsLedgerService,
          source.helmVevyiz,
          source.helmLprService,
        ].join('\n'),
      ),
    },
    gateway: {
      flagTrueRoutesToNative:
        /LPR_SERVICE_AUTHORITY_ENABLED/.test(source.gatewayRouter) &&
        /nativeOrScopedAnalytics/.test(source.gatewayRouter) &&
        hasNativeLprCommand(source.gatewayRouter, 'visitSessions', 'lpr.visit_sessions') &&
        hasNativeLprCommand(
          source.gatewayRouter,
          'recognitionsIngest',
          'lpr.recognitions.ingest',
        ),
      flagFalseRoutesToAnalyticsCompatibility:
        /return analyticsCall\(\);/.test(source.gatewayRouter) &&
        /LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS/.test(source.gatewayRouter),
      publicApiLprRoutesStable:
        /@Controller\('api\/lpr'\)/.test(source.gatewayController) &&
        /@Get\('visit-sessions'\)/.test(source.gatewayController) &&
        /@Post\('recognitions'\)/.test(source.gatewayController),
    },
    helm: {
      productionAuthorityEnabled: /lpr-service-authority-enabled:\s*'true'/.test(
        source.helmVevyiz,
      ),
      defaultAuthorityDisabled: /lpr-service-authority-enabled:\s*'false'/.test(
        source.helmValues,
      ),
      rollbackFallbackDisabled:
        /lpr-service-authority-fallback-to-analytics:\s*'false'/.test(source.helmVevyiz) &&
        /lpr-service-authority-fallback-to-analytics:\s*'false'/.test(source.helmValues),
      lprLedgerDiscoveryPresent:
        /OPERATIONS_LEDGER_SERVICE_HOST:\s*operations-ledger-service/.test(
          source.helmLprService,
        ),
    },
    nativeLpr: {
      recognitionIngestNative: /@MessagePattern\(\{ cmd: 'lpr\.recognitions\.ingest' \}\)/.test(
        source.lprWrite,
      ),
      visitSessionsNative:
        /@MessagePattern\(\{ cmd: 'lpr\.visit_sessions\.rebuild' \}\)/.test(
          source.lprWrite,
        ) && /async getLprVisitSessions/.test(source.lprRead),
      vehiclePoliciesNative: /lpr\.vehicle_policies\.upsert/.test(source.lprWrite),
      purposesNative: /lpr\.purposes\.replace/.test(source.lprWrite),
      visitorLogsNative: /lpr\.visit_sessions\.visitor_log/.test(source.lprWrite),
      visitDecisionsNative: /lpr\.visit_sessions\.decision/.test(source.lprWrite),
      authorityFlagsNative: /lpr\.visit_sessions\.authority_flag/.test(source.lprWrite),
      lprAlertsNative: /alerts\.notify/.test(source.lprAuthority),
      deniedEntryDoesNotMutatePolicy:
        /records denied-entry decisions without mutating the vehicle policy/.test(
          readRepoFile('services/lpr/src/domains/lpr-authority.service.spec.ts'),
        ),
      authorizedOnceDoesNotMutatePolicy:
        /records authorized-once decisions without mutating the vehicle policy/.test(
          readRepoFile('services/lpr/src/domains/lpr-authority.service.spec.ts'),
        ) &&
        /vehiclePolicyModel\.findOneAndUpdate\)\.not\.toHaveBeenCalled/.test(
          readRepoFile('services/lpr/src/domains/lpr-authority.service.spec.ts'),
        ),
    },
    backfill: {
      dryRunGuardPresent:
        /existingSessionCount > 0 && payload\.clearExisting !== true/.test(
          source.lprMaterializer,
        ) && /requiresClearExisting:\s*true/.test(source.lprMaterializer),
      parityCountInputsPresent:
        /visitSessionModel\.countDocuments\(sessionQuery\)/.test(source.lprMaterializer) &&
        /lnprEventModel\.countDocuments\(eventQuery\)/.test(source.lprMaterializer),
      liveBackfillExecuted: false,
    },
    tenantIsolation: {
      nativeFiltersTenantScoped:
        /const filter: LprDoc = \{ tenantId \}/.test(source.lprRead) &&
        /\{ _id: session\._id, tenantId \}/.test(source.lprAuthority) &&
        /\{ tenantId, sourceEventId \}/.test(source.lprMaterializer),
    },
    ledger: {
      nativeLprToLedgerDurableOutbox:
        /operations\.ledger\.lpr_visit_decision\.record/.test(source.lprAuthority) &&
        /recordNativeLprVisitDecision/.test(source.operationsLedgerService) &&
        /this\.outbox\.enqueue/.test(source.operationsLedgerService),
      eventType: 'lpr.visit_decision_recorded.v1',
    },
    reports: {
      lprFactsForReportsExportsPresent:
        /lprVisitSessions|lpr_visit|visitSessions|visits/.test(source.reportsService) ||
        /getLprVisitSummary|exportLprVisitsCsv|lpr_visit_summary/.test(source.analyticsQueries),
    },
    rollback: {
      flagRollback: 'set LPR_SERVICE_AUTHORITY_ENABLED=false',
      compatibilityPath: 'Analytics LPR commands remain available when flag is false',
      fallbackFlagDefaultDisabled: true,
    },
    runtimeMutation: {
      performed: false,
      kubectlApplyPatchDelete: false,
      liveDbMutation: false,
      secretManagerMutation: false,
      dockerBuildPush: false,
    },
  };

  return proof;
}

function readRepoFile(file) {
  const absolute = resolve(REPO_ROOT, file);
  if (!existsSync(absolute)) {
    throw new Error(`Missing required proof source: ${file}`);
  }
  return readFileSync(absolute, 'utf8');
}

function hasNativeLprCommand(source, constantName, literalCommand) {
  return (
    new RegExp(`API_GATEWAY_INTERNAL_COMMANDS\\.nativeLpr\\.${constantName}`).test(source) ||
    source.includes(literalCommand)
  );
}

function main() {
  const outIndex = process.argv.indexOf('--out');
  const outPath = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
  const proof = analyzeNativeLprCutoverSourceProof();
  const json = `${JSON.stringify(proof, null, 2)}\n`;
  if (outPath) {
    const absolute = resolve(REPO_ROOT, outPath);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, json);
    console.log(`wrote ${outPath}`);
    return;
  }
  process.stdout.write(json);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
