import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';

const scriptPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const source = readFileSync(scriptPath, 'utf8').replace(/\r\n/gu, '\n');

function buildsPreflight() {
  const start = source.indexOf(
    "if ($selectedPhases -contains 'Builds' -and -not $DerivedSupportImages) {",
  );
  assert.notEqual(start, -1, 'the web-build preflight must be gated on the Builds phase');

  const end = source.indexOf('\n}', start);
  assert.notEqual(end, -1, 'the Builds preflight guard must be closed');
  return { body: source.slice(start, end + 2), start };
}

// Matched by regex rather than by an exact string so that INDENTATION is not part of the
// contract. The calls are nested inside a Push-Location/try block, and re-pinning literal
// leading spaces means any future reflow reddens a gate that is still correct. Content stays
// exact: the package name, the pinned pnpm version and the script name are all still asserted.
function findCall(body, workspace) {
  const pattern = new RegExp(
    "Invoke-NativeCommand -Stage 'Preflight' -FilePath 'npx' -Arguments @\\(\\s*\\n\\s*" +
      "'pnpm@9\\.12\\.3', '--filter', '" +
      // Only `.` is a regex metacharacter here. Escaping `@` or `/` as well is an INVALID
      // escape under the `u` flag and throws SyntaxError at construction, which reads as a
      // failing gate rather than as a broken test.
      workspace.replace(/\./gu, '\\.') +
      "', 'run', 'build'",
    'u',
  );
  const match = pattern.exec(body);
  return match ? match.index : -1;
}

test('Builds preflight compiles contracts then shared then web through Invoke-NativeCommand', () => {
  const { body } = buildsPreflight();
  const contractsBuild = findCall(body, '@veyviz/contracts');
  const sharedBuild = findCall(body, '@veyviz/shared');
  const webBuild = findCall(body, '@veyviz/web');

  assert.notEqual(
    contractsBuild,
    -1,
    'Preflight must build @veyviz/contracts through Invoke-NativeCommand',
  );
  for (const workspace of ['@veyviz/contracts', '@veyviz/shared', '@veyviz/web']) {
    assert.equal(body.split(`'${workspace}'`).length - 1, 1, `${workspace} builds once`);
  }

  assert.notEqual(
    sharedBuild,
    -1,
    'Preflight must build @veyviz/shared through Invoke-NativeCommand',
  );
  assert.notEqual(
    webBuild,
    -1,
    'Preflight must run the real @veyviz/web build through Invoke-NativeCommand',
  );
  assert.ok(contractsBuild < sharedBuild, '@veyviz/contracts must build before @veyviz/shared');
  assert.ok(sharedBuild < webBuild, '@veyviz/shared must build before @veyviz/web');
  assert.doesNotMatch(
    body,
    /(?:^|\n)\s*&\s*(?:'npx'|"npx"|npx)\b/mu,
    'Preflight must not call npx with `&`; a bare call ignores the exit code and cannot block the deploy',
  );
});

test('Builds preflight runs from the repo root, not the caller directory', () => {
  // These builds are the ONLY commands in this script that resolve their target from the
  // process working directory; every other one is absolute from $repoRoot. Measured: invoked
  // by absolute path from C:\Users\rahul, pnpm walks that tree and exits 127. Without the
  // Push-Location the deploy starts depending on where it was launched from, silently.
  const { body } = buildsPreflight();
  const push = body.indexOf('Push-Location -LiteralPath $repoRoot');
  const pop = body.indexOf('Pop-Location');
  const contracts = findCall(body, '@veyviz/contracts');
  const web = findCall(body, '@veyviz/web');

  assert.notEqual(push, -1, 'Preflight must Push-Location to $repoRoot before building');
  assert.notEqual(pop, -1, 'Preflight must Pop-Location afterwards');
  assert.ok(push < contracts, 'Push-Location must come before every build');
  assert.ok(web < pop, 'Pop-Location must come after every build');
  assert.match(
    body,
    /finally\s*\{[^}]*Pop-Location/u,
    'Pop-Location must sit in a finally block, or a failed build leaves the caller in another directory',
  );
});

test('preflight builds the actual Contracts owner of both missing Web modules', () => {
  const contracts = JSON.parse(readFileSync('libs/contracts/package.json', 'utf8'));
  const config = JSON.parse(readFileSync('libs/contracts/tsconfig.json', 'utf8'));
  assert.equal(contracts.name, '@veyviz/contracts');
  assert.equal(contracts.scripts.build, 'tsc -p tsconfig.build.json');
  assert.equal(config.compilerOptions.rootDir, 'src');
  assert.equal(config.compilerOptions.outDir, 'dist');
  assert.deepEqual(config.include, ['src']);
  for (const module of ['report-artifact-access', 'operator-facts']) {
    assert(readFileSync(`libs/contracts/src/${module}.ts`, 'utf8').length > 0);
  }
  const docker = readFileSync('apps/web/Dockerfile', 'utf8');
  const builds = ['@veyviz/contracts', '@veyviz/shared', '@veyviz/web'].map((workspace) =>
    docker.indexOf(`pnpm --filter ${workspace} build`),
  );
  assert(builds.every((index) => index >= 0));
  assert(builds[0] < builds[1] && builds[1] < builds[2]);
});

test('actual PowerShell preflight stops on Contracts failure and preserves phase guards', () => {
  const { body } = buildsPreflight();
  const command = `
    $ErrorActionPreference='Stop'; $repoRoot=(Get-Location).Path
    function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments)
      if($Stage -cne 'Preflight' -or $FilePath -cne 'npx' -or $Arguments[0] -cne 'pnpm@9.12.3' -or $Arguments[1] -cne '--filter' -or $Arguments[3] -cne 'run' -or $Arguments[4] -cne 'build'){throw 'wrong native arguments'}
      $script:calls.Add($Arguments[2]); if($script:failContracts -and $Arguments[2] -ceq '@veyviz/contracts'){throw 'contracts compile failure'}
    }
    foreach($case in @('success','failure','derived','non-builds')){
      $script:calls=[Collections.Generic.List[string]]::new(); $script:failContracts=$case -ceq 'failure'
      $selectedPhases=if($case -ceq 'non-builds'){@('Runtime')}else{@('Builds')}; $DerivedSupportImages=$case -ceq 'derived'; $caught=$false
      try { ${body} } catch { if($_.Exception.Message -cne 'contracts compile failure'){throw}; $caught=$true }
      $expected=if($case -ceq 'success'){'@veyviz/contracts,@veyviz/shared,@veyviz/web'}elseif($case -ceq 'failure'){'@veyviz/contracts'}else{''}
      if(($script:calls -join ',') -cne $expected -or $caught -ne ($case -ceq 'failure') -or (Get-Location).Path -cne $repoRoot){throw ('preflight control failure:'+ $case)}
    }
    'actual-preflight-order-and-failure-guard-PASS'
  `;
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', timeout: 15000, windowsHide: true },
  );
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /actual-preflight-order-and-failure-guard-PASS/u);
});

test('web-build preflight runs before the first-party Cloud Build submission', () => {
  const { start } = buildsPreflight();
  const firstPartySubmit = source.indexOf(
    'Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments (@(',
  );

  assert.notEqual(
    firstPartySubmit,
    -1,
    'the first-party gcloud builds submit must remain discoverable',
  );
  assert.ok(start < firstPartySubmit, 'web-build preflight must run before gcloud builds submit');
});

test('web-build preflight cannot be weakened to tsc --noEmit', () => {
  // Scoped to the preflight block, not the whole script. Against `source` this reddened
  // on any text anywhere in a 2,669-line file — a comment explaining why tsc --noEmit is
  // insufficient was enough to block a deploy with the preflight fully intact.
  const { body } = buildsPreflight();
  assert.doesNotMatch(
    body,
    /\btsc\b[\s\S]{0,120}--noEmit|--noEmit[\s\S]{0,120}\btsc\b/u,
    'Preflight must run the real next build; tsc --noEmit does not enforce typedRoutes',
  );
});
