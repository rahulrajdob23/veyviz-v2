import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bootstrapRoot = path.join(repoRoot, 'deploy/terraform/bootstrap-project');

const readBootstrapFile = (name) =>
  readFile(path.join(bootstrapRoot, name), 'utf8');

test('project bootstrap is billing-linked and protected from deletion', async () => {
  const source = await readBootstrapFile('main.tf');

  assert.match(source, /resource "google_project" "this"/u);
  assert.match(source, /billing_account\s*=\s*upper\(var\.billing_account_id\)/u);
  assert.match(source, /deletion_policy\s*=\s*"PREVENT"/u);
  assert.match(source, /prevent_destroy\s*=\s*true/u);
  assert.match(source, /local\.has_organization != local\.has_folder/u);
});

test('project bootstrap enables only the state-bucket prerequisite APIs', async () => {
  const source = await readBootstrapFile('main.tf');
  const services = [...source.matchAll(/service\s*=\s*"([a-z0-9.-]+\.googleapis\.com)"/gu)].map(
    ([, service]) => service,
  );

  assert.deepEqual(services.sort(), [
    'serviceusage.googleapis.com',
    'storage.googleapis.com',
  ]);
  assert.match(source, /disable_on_destroy\s*=\s*false/gu);
  assert.doesNotMatch(source, /secret|credential|private_key/iu);
});

test('project bootstrap declares validated organization, folder, and billing inputs', async () => {
  const source = await readBootstrapFile('variables.tf');

  for (const variable of [
    'project_id',
    'project_name',
    'billing_account_id',
    'organization_id',
    'folder_id',
  ]) {
    assert.match(source, new RegExp(`variable "${variable}"`, 'u'));
  }

  assert.match(source, /billing_account_id must use the XXXXXX-XXXXXX-XXXXXX format/u);
  assert.match(source, /organization_id must contain digits only/u);
  assert.match(source, /folder_id must contain digits only/u);
});
test('state bucket authority uses an explicit durable local backend outside worktrees', async () => {
  const versions = await readFile('deploy/terraform/bootstrap-state/versions.tf', 'utf8');
  const main = await readFile('deploy/terraform/bootstrap-state/main.tf', 'utf8');
  assert.match(versions, /backend\s+"local"\s*\{\}/u);
  assert.match(main, /prevent_destroy\s*=\s*true/u);
});