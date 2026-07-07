import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12g-s-legal-service-source-traffic-switch.mjs';
const artifactPath = 'artifacts/architecture/phase-12g-s-legal-service-source-traffic-switch.json';
const reportPath = 'docs/architecture/phase-12g-s-legal-service-source-traffic-switch.md';

function fixture() {
  const dir = join(tmpdir(), `phase-12g-s-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function run(fix) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fix.artifact, '--report', fix.report],
    {
      encoding: 'utf8',
    },
  );
}

test('Phase 12G-S files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current legal-service source switch evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12G-S legal-service source traffic switch passed/);
});

test('checker rejects fake live rollout', () => {
  const fix = fixture();
  try {
    const artifact = JSON.parse(readFileSync(fix.artifact, 'utf8'));
    artifact.liveMutationPerformed = true;
    artifact.legalLiveRolloutPerformed = true;
    writeFileSync(fix.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = run(fix);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /liveMutationPerformed/);
  } finally {
    rmSync(fix.dir, { recursive: true, force: true });
  }
});
