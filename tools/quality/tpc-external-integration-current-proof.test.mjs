import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildCurrentProof } from './tpc-external-integration-current-proof.mjs';

function blockedInputs() {
  return {
    currentTask: 'Pukalakkatt `test` has no active certificate in the extracted authority.',
    certificateIssuance: {
      serviceClient: { materialIssued: true, certificate: { hasPukalakkattSan: true } },
    },
    hdAi: { status: 'BLOCKED', serviceClientHdAiProof: false },
    browserSd: { status: 'BLOCKED', liveTabSdProof: false },
    simultaneous: { status: 'BLOCKED', simultaneousSdHdAiProof: false },
    provider: {
      providerToolingPresent: true,
      providerCanariesPassed: false,
      watchlistWebhookCanaryPassed: false,
      topologyWebhookCanaryPassed: false,
    },
    delivery: {
      providerMessageIdStorageSupported: true,
      liveAlertEmailProviderIdCaptured: false,
      liveWhatsAppProviderIdCaptured: false,
      liveReportEmailProviderIdCaptured: false,
    },
    smtpAuth: { ok: true },
    webhook: {
      productionGoBlocked: true,
      veyvizSenderState: { requiredHeadersPresent: true },
      latestFailedEvidence: {
        watchlist: { httpStatus: 400 },
        topology: { httpStatus: 401 },
      },
    },
    strictGate: {
      checks: [
        { name: 'forensics processor activation', ok: false },
        { name: 'Forensics processor callback evidence', ok: false },
      ],
    },
  };
}

test('ranks the latest inactive authority state over prior certificate issuance', () => {
  const proof = buildCurrentProof(blockedInputs());

  assert.equal(proof.certificate.priorIssuanceProven, true);
  assert.equal(proof.certificate.currentStatus, 'INACTIVE');
  assert.equal(proof.certificate.currentActivationProven, false);
  assert.ok(proof.blockers.some((item) => item.id === 'PUKALAKKATT_ACTIVE_CERTIFICATE_MISSING'));
});

test('separates tooling and SMTP auth from live provider and callback correlation', () => {
  const proof = buildCurrentProof(blockedInputs());

  assert.equal(proof.streams.toolingPresent, true);
  assert.equal(proof.streams.finalRuntimeProofPassed, false);
  assert.equal(proof.providerCorrelation.smtpNonSendingAuthPassed, true);
  assert.equal(proof.providerCorrelation.durableProviderIdStorageSourceProven, true);
  assert.equal(proof.providerCorrelation.endToEndCorrelationPassed, false);
  assert.equal(proof.webhookCallbacks.senderContractConfigured, true);
  assert.equal(proof.webhookCallbacks.receiverCorrelationPassed, false);
  assert.equal(proof.webhookCallbacks.forensicsCallbackCorrelationPassed, false);
  assert.equal(proof.finalStatus, 'BLOCKED');
});

test('never includes credential-shaped source data in reconciled evidence', () => {
  const inputs = blockedInputs();
  inputs.delivery.password = 'do-not-emit';
  inputs.webhook.authorization = 'Bearer do-not-emit';

  const serialized = JSON.stringify(buildCurrentProof(inputs));

  assert.doesNotMatch(serialized, /do-not-emit/u);
  assert.equal(JSON.parse(serialized).safety.secretValuesReadOrEmitted, false);
});
