import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import yaml from 'js-yaml';

test('release evidence uses immutable exact-object uploads with create-only bucket access', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.sign-image.yaml', 'utf8'));
  const expectations = new Map([
    ['export-release-evidence', '${_SBOM_PREDICATE}'],
    ['export-provenance-evidence', '${_PROVENANCE_PREDICATE}'],
    ['export-vulnerability-evidence', '${_VULNERABILITY_REPORT}'],
  ]);

  for (const [id, source] of expectations) {
    const step = config.steps.find((candidate) => candidate.id === id);
    assert.ok(step, id + ' must exist');
    assert.equal(step.entrypoint, 'gcloud');
    assert.deepEqual(step.args.slice(0, 3), ['storage', 'cp', source]);
    assert.match(step.args[3], /^gs:\/\/\$\{_EVIDENCE_BUCKET\}\/\$\{_EVIDENCE_PREFIX\}\/image-/);
    assert.ok(step.args.includes('--if-generation-match=0'));
  }

  // Chained, not fanned out. When all three uploads waited on
  // cosign-attest-provenance they started together, and one run had
  // export-vulnerability-evidence fail with "You do not currently have an active
  // account selected" while the other two, same image and same second, succeeded:
  // three gcloud processes racing the metadata server for a token.
  const waitFor = (id) => config.steps.find((candidate) => candidate.id === id).waitFor;
  assert.deepEqual(waitFor('export-provenance-evidence'), ['export-release-evidence']);
  assert.deepEqual(waitFor('export-vulnerability-evidence'), ['export-provenance-evidence']);
});
