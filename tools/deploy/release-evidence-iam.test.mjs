import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

test('release builder has create and read access only on the dedicated evidence bucket', async () => {
  const terraform = await fs.readFile('deploy/terraform/modules/gke-foundation/main.tf', 'utf8');

  for (const [name, role] of [
    ['release_build_evidence_writer', 'roles/storage.objectCreator'],
    ['release_build_evidence_reader', 'roles/storage.objectViewer'],
  ]) {
    const resource = new RegExp(
      'resource "google_storage_bucket_iam_member" "' + name + '" \\{[\\s\\S]*?\\n\\}',
    ).exec(terraform)?.[0];

    assert.ok(resource, name + ' must exist');
    assert.match(resource, /bucket = google_storage_bucket\.release_evidence\.name/);
    assert.ok(resource.includes(role));
    assert.match(resource, /member = local\.cloud_build_release_member/);
  }
});
