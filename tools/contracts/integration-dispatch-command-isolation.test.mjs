#!/usr/bin/env node
// `integration.subscriptions.list-enabled` returns every tenant's sync configuration in one
// reply. It is guarded by the device-identity internal token alone (no tenant scoping is
// possible — the dispatcher cannot know the tenant list first), so it must never become
// reachable from the api-gateway, where a browser/mobile principal could steer it.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalogPath = path.join(repoRoot, 'libs/contracts/src/generated/internal-command-catalog.ts');
const gatewaySrc = path.join(repoRoot, 'services/api-gateway/src');
const CROSS_TENANT_COMMAND = 'integration.subscriptions.list-enabled';
const DISPATCH_COMMANDS = [CROSS_TENANT_COMMAND, 'integration.subscriptions.report-delivery-state'];

function catalogEntry(source, command) {
  const marker = `command: '${command}',`;
  const start = source.indexOf(marker);
  if (start === -1) return null;
  const rest = source.slice(start);
  return rest.slice(0, rest.indexOf('},'));
}

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(child)));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

test('dispatcher config commands are handled by device-identity and sent by no gateway', async () => {
  const source = await readFile(catalogPath, 'utf8');
  for (const command of DISPATCH_COMMANDS) {
    const entry = catalogEntry(source, command);
    assert.ok(entry, `${command} is missing from the internal command catalog`);
    assert.match(
      entry,
      /handlers: \['services\/device-identity\/src\/domain\/device-identity\.controller\.ts'\]/,
      `${command} must be owned by device-identity only`,
    );
    assert.match(
      entry,
      /gatewaySenders: \[\]/,
      `${command} must have no api-gateway sender; it is an internal dispatcher command`,
    );
  }
});

test('the cross-tenant config dump is not referenced anywhere in the api-gateway source', async () => {
  const offenders = [];
  for (const file of await walk(gatewaySrc)) {
    const contents = await readFile(file, 'utf8');
    if (contents.includes(CROSS_TENANT_COMMAND)) {
      offenders.push(path.relative(repoRoot, file).split(path.sep).join('/'));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `${CROSS_TENANT_COMMAND} dumps every tenant's sync config and must stay unreachable from the gateway`,
  );
});
