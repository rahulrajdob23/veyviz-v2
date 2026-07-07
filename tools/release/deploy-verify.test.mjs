import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const script = fs.readFileSync('tools/release/deploy-verify.ps1', 'utf8');

test('deploy verifier signs Docker E2E sessions with the selected env-file NextAuth secret', () => {
  assert.match(script, /function Get-EnvFileValue/);
  assert.match(script, /\$envFileNextAuthSecret = Get-EnvFileValue -Path \$EnvFile -Name "NEXTAUTH_SECRET"/);
  assert.match(
    script,
    /if \(-not \$env:NEXTAUTH_SECRET -and \$envFileNextAuthSecret\) \{ \$env:NEXTAUTH_SECRET = \$envFileNextAuthSecret \}/,
  );
  assert.match(script, /if \(-not \$env:NEXTAUTH_SECRET\) \{ \$env:NEXTAUTH_SECRET = "local-dev-secret" \}/);
});
