import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const script = fs.readFileSync('tools/release/deploy-verify.ps1', 'utf8');

test('NoBuild refuses implicit Compose builds while the default still builds', () => {
  const start = script.indexOf('$composeUpArgs = $composeArgs');
  const end = script.indexOf('$runId =', start);
  assert.ok(start >= 0 && end > start);
  const block = script.slice(start, end);
  for (const noBuild of [false, true]) {
    const code = `& { param([switch]$NoBuild) $composeArgs=@('-f','fixture.yml'); ${block} ConvertTo-Json -Compress -InputObject $composeUpArgs } ${noBuild ? '-NoBuild' : ''}`;
    const output = execFileSync('pwsh', ['-NoProfile', '-Command', code], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.deepEqual(JSON.parse(output), [
      '-f',
      'fixture.yml',
      'up',
      '-d',
      noBuild ? '--no-build' : '--build',
    ]);
  }
});

test('deploy verifier signs Docker E2E sessions with the selected env-file NextAuth secret', () => {
  assert.match(script, /function Get-EnvFileValue/);
  assert.match(
    script,
    /\$envFileNextAuthSecret = Get-EnvFileValue -Path \$EnvFile -Name "NEXTAUTH_SECRET"/,
  );
  assert.match(
    script,
    /if \(-not \$env:NEXTAUTH_SECRET -and \$envFileNextAuthSecret\) \{ \$env:NEXTAUTH_SECRET = \$envFileNextAuthSecret \}/,
  );
  assert.match(
    script,
    /if \(-not \$env:NEXTAUTH_SECRET\) \{ \$env:NEXTAUTH_SECRET = "local-dev-secret" \}/,
  );
});
