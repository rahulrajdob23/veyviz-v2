const fs = require('node:fs');
const path = require('node:path');

const ledgerPath = path.resolve('artifacts/workflow-recovery-20261001/execution/coverage-ledger.json');
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));

function addPartial(id, evidence, demonstrated) {
  const item = ledger.items.find((entry) => entry.id === id);
  if (!item) throw new Error(`Missing ledger item ${id}`);
  item.status = 'Not run';
  item.proofLayer.demonstrated = demonstrated;
  item.partialEvidence ??= [];
  item.partialEvidence.push(evidence);
}

const drawingEvidence = {
  kind: 'gated-community synthetic Drawing fixture preparation',
  artifact: 'artifacts/workflow-recovery-20261001/execution/drawing/staging-fixture-journey.json',
  observation: 'Nine authenticated owner API calls completed: four GET 200, four POST 201, and one PUT 200. A synthetic site, agent, camera, 640x360 calibration frame, and persisted calibration draft were created/read back.',
  limitations: 'Fixture setup only. No browser polygon/rule editing, completed Drawing save/reload journey, publish, worker acknowledgement, or end-to-end scenario-family oracle is established.'
};

addPartial('D01', drawingEvidence, 'Synthetic owner fixture and calibration-draft setup only; Drawing family remains incomplete.');

const reportDataEvidence = {
  kind: 'authenticated staging reproduction against deployed pre-repair handlers',
  tenant: 'gated-community',
  artifact: 'artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json',
  observation: 'Site inventory returned 200. Data preview and paired HTML preview both returned 500; paired HTML was absent.',
  limitations: 'This records a live failure, not report acceptance or proof of the retry-key cause. No report artifact or email delivery was attempted.'
};

const reportRetryEvidence = {
  kind: 'authenticated staging delayed-retry reproduction against deployed pre-repair handlers',
  tenant: 'gated-community',
  artifact: 'artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json',
  observation: 'Initial and delayed report generation both returned 500; same-report identity was false and no scope-conflict response was observed.',
  limitations: 'The runtime failed before proving retry identity or persistence behavior. No report artifact or email delivery was attempted.'
};

const reportArtifactEvidence = {
  kind: 'staging flow blocked before artifact and delivery stages',
  tenant: 'gated-community',
  artifact: 'artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json',
  observation: 'Preview and report generation returned 500 before stored-PDF/download/email steps could be evaluated.',
  limitations: 'No PDF, signed link, email, provider, recipient, or artifact-reopen proof. Email delivery was not attempted.'
};

addPartial('R01', reportDataEvidence, 'Site inventory only; preview response reproduced HTTP 500 and paired HTML was missing.');
addPartial('R02', reportRetryEvidence, 'Initial and delayed staging generation both failed HTTP 500; idempotent retry behavior remains unknown.');
addPartial('R03', reportArtifactEvidence, 'Report flow failed before stored-artifact and delivery stages; those stages remain untested.');

fs.writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
