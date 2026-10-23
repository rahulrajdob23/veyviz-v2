const fs = require('node:fs');
const file = 'artifacts/workflow-recovery-20261001/execution/coverage-ledger.json';
const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
function evidence(id, item, failure = false) {
  const family = ledger.items.find((value) => value.id === id);
  if (!family) throw new Error(`Unknown family ${id}`);
  family.partialEvidence ??= [];
  if (!family.partialEvidence.some((value) => value.artifact === item.artifact && value.observation === item.observation)) family.partialEvidence.push(item);
  family.proofLayer.demonstrated = 'Partial connected evidence; complete family acceptance remains outstanding';
  if (failure) {
    family.status = 'Fail';
    family.reason = 'Required deployed-baseline behavior failed. Local repairs and narrower passing checks are separately recorded; staging remains unchanged.';
  }
}
const base = 'artifacts/workflow-recovery-20261001/execution/';
evidence('B02', { artifact: base + 'drawing/mobile-navigation-retry.log', observation: 'Local compiled Chromium mobile menu regression passed after AppShell navigation callback repair.', limitations: 'Deployed mobile menu still fails; desktop and keyboard subset do not accept the whole family.' }, true);
evidence('D01', { artifact: base + 'drawing/staging-fixture-journey.json', observation: 'Isolated staging camera reproduced fake rule ID and absent automatic selection. Local selection/editor and persisted full-set owner repairs are under connected validation.', limitations: 'Local source and owner passes are not a deployed browser workflow.' }, true);
evidence('R01', { artifact: base + 'reports/alerts-owner-reports-deadline.log', observation: 'Actual Reports five-second callback through authenticated Alerts owner and real Mongo returned 23,392 rows in 2,747ms after projection repair.', limitations: 'Other facts/render/signing and deployed report workflow require separate checks; staging mandatory read still failed.' }, true);
evidence('W01', { artifact: base + 'owners/staging-forensics.json', observation: 'Isolated muted synthetic Watchlist person saved, cold-read with one owned attachment, and appeared in the actual staging browser.', limitations: 'Worker configuration application and exact applied version remain unproved.' });
evidence('F01', { artifact: base + 'owners/staging-forensics.json', observation: 'Actual search submission with owned synthetic person and decoded recording returned staging HTTP 500. Facade sent IAM camera-permission command to Topology, which has no matching handler.', limitations: 'Local routing repair has real-owner evidence; PostgreSQL persistence and controlled worker completion remain outstanding.' }, true);
evidence('F01', { artifact: base + 'owners/forensics-real-routing.json', observation: 'Actual facade Nest TCP routing to actual IAM controller/domain, Mongo and Topology references passed; wrong dedicated/platform tokens and denied/foreign recording scopes refused.', limitations: 'Storage signing was a controlled adapter; this proves the prerequisite routing chain, not final search/worker acceptance.' });
evidence('V01', { artifact: base + 'owners/staging-machine-recording.json', observation: 'Run-owned service certificate obtained a real upload URL, uploaded 4,392,489 clip bytes to GCS, ingested the index and read identical bytes through authenticated BFF.', limitations: 'Complete index-list and metadata lifecycle assertions remain separate; local site DTO correction is not deployed.' });
evidence('V02', { artifact: base + 'owners/staging-machine-recording.json', observation: 'Actual Chromium decoded advancing frames and sought past eight seconds through the recording owner BFF.', limitations: 'All five product entry points and event-offset tolerance remain outstanding.' });
evidence('V06', { artifact: base + 'owners/staging-machine-recording.json', observation: 'Real decoded clip seek succeeded at eight seconds.', limitations: 'Beginning/end/bucket boundaries, overlap/gaps and exact range assertions remain outstanding.' });
fs.writeFileSync(file, JSON.stringify(ledger, null, 2) + '\n');
console.log(JSON.stringify({ families: ledger.items.length, failedBaselineFamilies: ledger.items.filter((item) => item.status === 'Fail').map((item) => item.id), completePasses: ledger.items.filter((item) => item.status === 'Pass').length }));
