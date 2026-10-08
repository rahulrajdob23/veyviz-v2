import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { groupLintFiles, lintWorkspaces } from './lint-workspaces.mjs';

test('workspace lint preserves every file and warning gate in sequential child launches', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'veyviz-lint-'));
  try {
    for (const workspace of ['services/alerts', 'services/reports', 'libs/shared']) {
      mkdirSync(path.join(root, workspace, 'src'), { recursive: true });
      writeFileSync(path.join(root, workspace, 'tsconfig.json'), '{}');
    }
    const files = [
      'services/reports/src/report with spaces.ts',
      'tools/fixture.ts',
      'services/alerts/src/alert.ts',
      'libs/shared/src/contract.ts',
      'services/reports/src/$(literal).ts',
      '--fix.ts',
      'services/alerts/test/check.mjs',
    ];
    const groups = groupLintFiles(files, root);
    assert.deepEqual(groups, [
      [files[0], files[4]],
      [files[1], files[5], files[6]],
      [files[2]],
      [files[3]],
    ]);
    const calls = [];
    const spawn = (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0 };
    };
    assert.equal(lintWorkspaces(files, { root, spawn, eslintBin: 'installed-eslint.cjs' }), 0);
    assert.equal(calls.length, groups.length);
    calls.forEach((call, index) => {
      assert.equal(call.command, process.execPath);
      assert.deepEqual(call.args, [
        ...process.execArgv,
        'installed-eslint.cjs',
        '--max-warnings=0',
        '--',
        ...groups[index],
      ]);
      assert.deepEqual(call.options, { cwd: root, stdio: 'inherit', shell: false });
    });
    let attempts = 0;
    assert.equal(
      lintWorkspaces(files, {
        root,
        eslintBin: 'installed-eslint.cjs',
        spawn: () => ({ status: ++attempts === 2 ? 7 : 0 }),
      }),
      7,
    );
    assert.equal(attempts, 2);
    assert.equal(
      lintWorkspaces(files, {
        root,
        eslintBin: 'installed-eslint.cjs',
        spawn: () => ({ status: null, signal: 'SIGTERM' }),
      }),
      1,
    );
    assert.throws(
      () =>
        lintWorkspaces(files, {
          root,
          eslintBin: 'installed-eslint.cjs',
          spawn: () => ({ error: new Error('launch failed') }),
        }),
      /launch failed/,
    );
    assert.throws(
      () => groupLintFiles([path.join(root, '..', 'outside.ts')], root),
      /outside the repository/,
    );
    assert.throws(() => groupLintFiles([root], root), /outside the repository/);
    assert.equal(
      lintWorkspaces([], { root, spawn: () => assert.fail('empty set must not launch') }),
      0,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
