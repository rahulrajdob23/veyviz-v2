import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const scriptPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const source = readFileSync(scriptPath, 'utf8').replace(/\r\n/gu, '\n');

function buildsPreflight() {
  const start = source.indexOf("if ($selectedPhases -contains 'Builds') {");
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

test('Builds preflight compiles shared then web through Invoke-NativeCommand', () => {
  const { body } = buildsPreflight();
  const sharedBuild = findCall(body, '@veyviz/shared');
  const webBuild = findCall(body, '@veyviz/web');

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
  assert.ok(sharedBuild < webBuild, '@veyviz/shared must build before @veyviz/web');
  assert.doesNotMatch(
    body,
    /(?:^|\n)\s*&\s*(?:'npx'|"npx"|npx)\b/mu,
    'Preflight must not call npx with `&`; a bare call ignores the exit code and cannot block the deploy',
  );
});

test('Builds preflight runs from the repo root, not the caller directory', () => {
  // These two calls are the ONLY commands in this script that resolve their target from the
  // process working directory; every other one is absolute from $repoRoot. Measured: invoked
  // by absolute path from C:\Users\rahul, pnpm walks that tree and exits 127. Without the
  // Push-Location the deploy starts depending on where it was launched from, silently.
  const { body } = buildsPreflight();
  const push = body.indexOf('Push-Location -LiteralPath $repoRoot');
  const pop = body.indexOf('Pop-Location');
  const shared = findCall(body, '@veyviz/shared');

  assert.notEqual(push, -1, 'Preflight must Push-Location to $repoRoot before building');
  assert.notEqual(pop, -1, 'Preflight must Pop-Location afterwards');
  assert.ok(push < shared, 'Push-Location must come before the builds');
  assert.ok(shared < pop, 'Pop-Location must come after the builds');
  assert.match(
    body,
    /finally\s*\{[^}]*Pop-Location/u,
    'Pop-Location must sit in a finally block, or a failed build leaves the caller in another directory',
  );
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
