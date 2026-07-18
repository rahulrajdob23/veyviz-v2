#!/usr/bin/env node

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const DEFAULT_PATHS = {
  currentTask: 'context/CURRENT_TASK.md',
  certificateIssuance: 'artifacts/product-readiness/service-client-puk-final-proof.json',
  hdAi: 'artifacts/product-proof/service-client-hd-ai-stream-proof.BLOCKED.json',
  browserSd: 'artifacts/product-proof/live-tab-sd-stream-proof.BLOCKED.json',
  simultaneous: 'artifacts/product-proof/simultaneous-sd-hdai-stream-proof.BLOCKED.json',
  provider: 'artifacts/product-readiness/tpc-provider-canaries-final.BLOCKED.json',
  delivery: 'artifacts/product-readiness/tpc-notification-report-delivery-final-proof.json',
  smtpAuth: 'artifacts/product-readiness/reports-smtp-auth-preflight.json',
  webhook: 'artifacts/product-readiness/webhook-receiver-unblock-packet-20260707.json',
  strictGate: 'artifacts/product-readiness/vendor-live-canary-strict-gate.json',
};

function readJson(root, relativePath) {
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}

function evidence(path, fact) {
  return { path, fact };
}

export function buildCurrentProof(inputs, paths = DEFAULT_PATHS) {
  const currentCertificateInactive =
    /Pukalakkatt `test` has no active\s+certificate/iu.test(inputs.currentTask) ||
    /Pukalakkatt device `test`.*certificate is not active/iu.test(inputs.currentTask);
  const issuedCertificate = inputs.certificateIssuance?.serviceClient?.certificate || {};
  const certificateWasIssued =
    inputs.certificateIssuance?.serviceClient?.materialIssued === true &&
    issuedCertificate.hasPukalakkattSan === true;

  const streamArtifacts = [inputs.hdAi, inputs.browserSd, inputs.simultaneous];
  const streamProofPassed = streamArtifacts.every(
    (item) => item?.status === 'PASSED' || item?.passed === true,
  );
  const providerCorrelationPassed =
    inputs.provider?.providerCanariesPassed === true &&
    inputs.delivery?.liveAlertEmailProviderIdCaptured === true &&
    inputs.delivery?.liveWhatsAppProviderIdCaptured === true &&
    inputs.delivery?.liveReportEmailProviderIdCaptured === true;
  const webhookCallbackPassed =
    inputs.provider?.watchlistWebhookCanaryPassed === true &&
    inputs.provider?.topologyWebhookCanaryPassed === true &&
    inputs.webhook?.productionGoBlocked === false;
  const forensicsActivationCheck = inputs.strictGate?.checks?.find(
    (check) => check.name === 'forensics processor activation',
  );
  const forensicsCallbackCheck = inputs.strictGate?.checks?.find(
    (check) => check.name === 'Forensics processor callback evidence',
  );
  const forensicsCallbackPassed =
    forensicsActivationCheck?.ok === true && forensicsCallbackCheck?.ok === true;

  const blockers = [];
  if (currentCertificateInactive) {
    blockers.push({
      id: 'PUKALAKKATT_ACTIVE_CERTIFICATE_MISSING',
      owner: 'Product / Device Identity enrollment owner',
      evidence: evidence(
        paths.currentTask,
        'The latest Device Identity readback says Pukalakkatt device test has no active certificate.',
      ),
      nextAction:
        'Re-enroll the mapped Pukalakkatt device through the Product-owned path, then capture a fresh authority readback without certificate or key material.',
    });
  }
  if (!streamProofPassed) {
    blockers.push({
      id: 'SD_HD_AI_FINAL_RUNTIME_PROOF_MISSING',
      owner: 'TPC stream proof lane',
      evidence: evidence(
        paths.simultaneous,
        'Checked-in SD, HD_AI, and simultaneous proof artifacts remain BLOCKED and contain no final-deployment camera samples.',
      ),
      nextAction:
        'Run the existing read-only stream proof against the approved final deployment with operator-provided session and service-client material; retain only redacted per-camera results.',
    });
  }
  if (!providerCorrelationPassed) {
    blockers.push({
      id: 'PROVIDER_END_TO_END_CORRELATION_MISSING',
      owner: 'TPC provider canary lane and provider/recipient evidence owner',
      evidence: evidence(
        paths.delivery,
        'Durable provider ID storage is source-proven, but no final live alert email, WhatsApp, or report email provider IDs were captured.',
      ),
      nextAction:
        'After explicit send approval, correlate a product delivery attempt ID to a sanitized provider message ID and recipient-side delivery evidence for each channel.',
    });
  }
  if (!webhookCallbackPassed) {
    blockers.push({
      id: 'WEBHOOK_RECEIVER_CORRELATION_MISSING',
      owner: 'External webhook receiver owner',
      evidence: evidence(
        paths.webhook,
        'Latest canaries were rejected (watchlist 400 signature invalid; topology 401 wrong auth contract), with no 2xx receiver request ID or matching receiver log event ID.',
      ),
      nextAction:
        'Repair receiver verification/routing, return a request ID on 2xx, and match it with the Veyviz event ID in receiver logs before rerunning canaries.',
    });
  }
  if (!forensicsCallbackPassed) {
    blockers.push({
      id: 'FORENSICS_CALLBACK_NOT_ACTIVE_OR_CORRELATED',
      owner: 'Forensics processor and callback integration owner',
      evidence: evidence(
        paths.strictGate,
        'The strict gate reports processor activation false and callback evidence missing; route configuration and mock contract do not prove a callback occurred.',
      ),
      nextAction:
        'Configure the real processor through the approved secret-backed path, then correlate submission and callback IDs after explicit activation approval.',
    });
  }

  return {
    schemaVersion: 'veyviz.tpcExternalIntegrationCurrentProof.v1',
    generatedAtUtc: new Date().toISOString(),
    mode: 'read-only-evidence-reconciliation',
    finalStatus: blockers.length === 0 ? 'PASSED' : 'BLOCKED',
    certificate: {
      currentStatus: currentCertificateInactive ? 'INACTIVE' : 'UNCONFIRMED',
      priorIssuanceProven: certificateWasIssued,
      priorTenantScopedSanProven: issuedCertificate.hasPukalakkattSan === true,
      currentActivationProven: false,
      interpretation:
        'Prior issuance and ingest success do not prove that the currently mapped Device Identity record has an active certificate.',
      evidence: [
        evidence(
          paths.certificateIssuance,
          'A Pukalakkatt-scoped certificate was issued on 2026-07-05.',
        ),
        evidence(
          paths.currentTask,
          'The latest 2026-07-10 authority readback reports no active certificate for device test.',
        ),
      ],
    },
    streams: {
      toolingPresent: true,
      hdAiProofPassed: inputs.hdAi?.serviceClientHdAiProof === true,
      browserSdProofPassed: inputs.browserSd?.liveTabSdProof === true,
      simultaneousProofPassed: inputs.simultaneous?.simultaneousSdHdAiProof === true,
      finalRuntimeProofPassed: streamProofPassed,
      evidence: [paths.hdAi, paths.browserSd, paths.simultaneous],
    },
    providerCorrelation: {
      toolingPresent: inputs.provider?.providerToolingPresent === true,
      smtpNonSendingAuthPassed: inputs.smtpAuth?.ok === true,
      durableProviderIdStorageSourceProven:
        inputs.delivery?.providerMessageIdStorageSupported === true,
      liveAlertEmailProviderIdCaptured: inputs.delivery?.liveAlertEmailProviderIdCaptured === true,
      liveWhatsAppProviderIdCaptured: inputs.delivery?.liveWhatsAppProviderIdCaptured === true,
      liveReportEmailProviderIdCaptured:
        inputs.delivery?.liveReportEmailProviderIdCaptured === true,
      endToEndCorrelationPassed: providerCorrelationPassed,
      evidence: [paths.provider, paths.delivery, paths.smtpAuth],
    },
    webhookCallbacks: {
      senderContractConfigured: inputs.webhook?.veyvizSenderState?.requiredHeadersPresent === true,
      watchlistLatestHttpStatus:
        inputs.webhook?.latestFailedEvidence?.watchlist?.httpStatus ?? null,
      topologyLatestHttpStatus: inputs.webhook?.latestFailedEvidence?.topology?.httpStatus ?? null,
      receiverRequestIdCaptured: false,
      receiverLogEventIdMatched: false,
      receiverCorrelationPassed: webhookCallbackPassed,
      forensicsProcessorActive: forensicsActivationCheck?.ok === true,
      forensicsCallbackEvidencePresent: forensicsCallbackCheck?.ok === true,
      forensicsCallbackCorrelationPassed: forensicsCallbackPassed,
      evidence: [paths.webhook, paths.strictGate],
    },
    blockers,
    safety: {
      providerSendsPerformed: false,
      infrastructureMutationPerformed: false,
      secretValuesReadOrEmitted: false,
    },
  };
}

export function loadCurrentProofInputs(root = ROOT, paths = DEFAULT_PATHS) {
  return {
    currentTask: readFileSync(resolve(root, paths.currentTask), 'utf8'),
    certificateIssuance: readJson(root, paths.certificateIssuance),
    hdAi: readJson(root, paths.hdAi),
    browserSd: readJson(root, paths.browserSd),
    simultaneous: readJson(root, paths.simultaneous),
    provider: readJson(root, paths.provider),
    delivery: readJson(root, paths.delivery),
    smtpAuth: readJson(root, paths.smtpAuth),
    webhook: readJson(root, paths.webhook),
    strictGate: readJson(root, paths.strictGate),
  };
}

function main(argv) {
  const outputIndex = argv.indexOf('--output');
  const output = outputIndex >= 0 ? argv[outputIndex + 1] : '';
  const proof = buildCurrentProof(loadCurrentProofInputs());
  const serialized = `${JSON.stringify(proof, null, 2)}\n`;
  if (output) {
    const target = resolve(ROOT, output);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, serialized);
  } else {
    process.stdout.write(serialized);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
