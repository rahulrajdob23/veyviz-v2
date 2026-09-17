// The gate that says "a test nobody runs is not a gate" had no test of its own, so none of its
// rules was pinned. Every case here drives sweep() against a fixture repo root.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sweep, stripYamlComments } from './check-tools-test-registration.mjs';

function fixture({ scripts = {}, workflow = '', tests: testFiles = [] }) {
  const root = mkdtempSync(join(tmpdir(), 'tools-test-registration-'));
  mkdirSync(join(root, 'tools', 'fixture'), { recursive: true });
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts }, null, 2));
  writeFileSync(join(root, '.github', 'workflows', 'ci.yml'), workflow);
  for (const name of testFiles) {
    writeFileSync(join(root, 'tools', 'fixture', name), '// fixture\n');
  }
  return root;
}

const CI = `jobs:
  gates:
    steps:
      - run: pnpm run gates:tools:test
`;

test('a test wired to a script CI actually reaches is registered', () => {
  const root = fixture({
    tests: ['wired.test.mjs'],
    workflow: CI,
    scripts: {
      'gates:tools:test': 'pnpm run fixture:tools:test',
      'fixture:tools:test': 'node --test tools/fixture/wired.test.mjs',
    },
  });

  try {
    const result = sweep({ root, closedRegister: new Map() });
    assert.equal(result.total, 1);
    assert.equal(result.unregistered.length, 0);
    assert.deepEqual(result.registered[0].hits, ['package.json#scripts.fixture:tools:test']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Mutation (a) from the review: the test was moved out of a chained group script into a new
// script that nothing calls. Substring matching over every script body called this registered.
test('a script nobody runs does not register the test it names', () => {
  const root = fixture({
    tests: ['orphan.test.mjs'],
    workflow: CI,
    scripts: {
      'gates:tools:test': 'echo nothing',
      'zz:orphan:never:run': 'node --test tools/fixture/orphan.test.mjs',
    },
  });

  try {
    const result = sweep({ root, closedRegister: new Map() });
    assert.deepEqual(result.unregistered, ['tools/fixture/orphan.test.mjs']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Mutation (b): the only surviving reference was a YAML comment.
test('a filename inside a YAML comment does not register the test', () => {
  const root = fixture({
    tests: ['commented.test.mjs'],
    workflow: `${CI}      # TODO(someday): wire up tools/fixture/commented.test.mjs\n`,
    scripts: { 'gates:tools:test': 'echo nothing' },
  });

  try {
    const result = sweep({ root, closedRegister: new Map() });
    assert.deepEqual(result.unregistered, ['tools/fixture/commented.test.mjs']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a workflow step naming the test directly registers it', () => {
  const root = fixture({
    tests: ['direct.test.mjs'],
    workflow: `jobs:\n  gates:\n    steps:\n      - run: node --test tools/fixture/direct.test.mjs\n`,
    scripts: {},
  });

  try {
    const result = sweep({ root, closedRegister: new Map() });
    assert.equal(result.unregistered.length, 0);
    assert.deepEqual(result.registered[0].hits, ['.github/workflows/ci.yml']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the closed register can only shrink: missing file, stub reason, already registered', () => {
  const root = fixture({
    tests: ['wired.test.mjs', 'genuinely-broken.test.mjs', 'stub-reason.test.mjs'],
    workflow: CI,
    scripts: {
      'gates:tools:test': 'pnpm run fixture:tools:test',
      'fixture:tools:test': 'node --test tools/fixture/wired.test.mjs',
    },
  });

  try {
    const closedRegister = new Map([
      ['tools/fixture/deleted.test.mjs', 'a reason long enough to pass the length rule'],
      ['tools/fixture/wired.test.mjs', 'a reason long enough to pass the length rule'],
      ['tools/fixture/stub-reason.test.mjs', 'later'],
      [
        'tools/fixture/genuinely-broken.test.mjs',
        'legitimately closed: the fix lives outside tools/ and this reason is long enough',
      ],
    ]);
    const result = sweep({ root, closedRegister });

    assert.deepEqual(result.closed, [
      'tools/fixture/genuinely-broken.test.mjs',
      'tools/fixture/stub-reason.test.mjs',
    ]);
    assert.deepEqual(result.staleRegister, [
      'tools/fixture/deleted.test.mjs - listed as closed but the file does not exist',
      'tools/fixture/wired.test.mjs - listed as closed but it is registered and running; drop it',
      'tools/fixture/stub-reason.test.mjs - closed-register entries need a reason naming the real fix',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('comment stripping leaves the command on a line that also carries a comment', () => {
  assert.equal(
    stripYamlComments('      - run: node --test tools/x/a.test.mjs # why\n'),
    '      - run: node --test tools/x/a.test.mjs \n',
  );
  assert.equal(stripYamlComments('  # tools/x/b.test.mjs\n'), '  \n');
});
