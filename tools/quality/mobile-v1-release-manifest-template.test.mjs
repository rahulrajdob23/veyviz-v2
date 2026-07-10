import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildMobileV1ReleaseManifestTemplate,
  validateMobileV1ReleaseManifestTemplate,
  validateCommittedMobileV1ReleaseManifestTemplate,
} from './mobile-v1-release-manifest-template.mjs';
import { validateMobileV1ReleaseEvidenceManifest } from './mobile-v1-release-evidence-finalizer.mjs';

test('mobile v1 release manifest template is structurally valid and held', () => {
  const template = buildMobileV1ReleaseManifestTemplate();
  const finalizerResult = validateMobileV1ReleaseEvidenceManifest(template, { requireArtifacts: false });
  assert.equal(finalizerResult.ok, true);
  const templateResult = validateMobileV1ReleaseManifestTemplate(template);
  assert.equal(templateResult.ok, true);
  assert.equal(template.decision, 'hold');
  assert.equal(template.dodRows.length, 13);
  assert.match(template.templateNotice, /Template only/);
});

test('mobile v1 release manifest template validator rejects advance decision', () => {
  const template = buildMobileV1ReleaseManifestTemplate({ decision: 'advance' });
  const result = validateMobileV1ReleaseManifestTemplate(template);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /decision must remain hold/);
});
test('release manifest committed template check rejects drift from generated scaffold', () => {
  const template = buildMobileV1ReleaseManifestTemplate();
  const target = path.join(os.tmpdir(), `veyviz-release-manifest-${Date.now()}.json`);
  fs.writeFileSync(target, `${JSON.stringify({ ...template, decision: 'advance' }, null, 2)}\n`);
  try {
    const result = validateCommittedMobileV1ReleaseManifestTemplate(target);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /template decision must remain hold|must match the generated release manifest template/);
  } finally {
    fs.rmSync(target, { force: true });
  }
});
