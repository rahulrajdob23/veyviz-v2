import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {NARROW_RUNTIME_OPERATION_BUDGET as policy, NARROW_RUNTIME_MINIMUM_RESERVE_SECONDS as reserve,
  assertNarrowRuntimeOperationBudget, narrowRuntimeReserveForInput} from './narrow-runtime-operation-budget.mjs';
import {HELD_OPERATION_BUDGET, assertHeldReportsOperationBudget} from './topology-analytics-component-reuse.mjs';

function fixture(owner = 'currentApplicationImageReuse', now = Date.now(), seconds = 5000) {
  const executorCommit = 'a'.repeat(40);
  const budget = {...policy, attempt: 'stg133-20261010-00000000-0000-4000-8000-000000000001', executorCommit,
    issuedAtUtc: new Date(now - 1000).toISOString(), hardDeadlineUtc: new Date(now + seconds * 1000).toISOString()};
  const selection = {rootReviewed: true, sourceControl: {executorCommit}, expiresAt: budget.hardDeadlineUtc, [owner]: {operationBudget: budget}};
  const iteration = {attempt: budget.attempt, executorCommit, [owner]: structuredClone(selection[owner])};
  return {now, owner, budget, selection, iteration};
}

test('new narrow lanes reserve thirty-minute upgrade plus thirty-minute rollback and bounded readback', () => {
  assert.equal(policy.helmTimeoutSeconds, 1800); assert.equal(policy.rollbackTimeoutSeconds, 1800);
  assert.equal(reserve, 4290); assert.equal(policy.maximumLeaseSeconds, 5400);
  for (const owner of ['dashboardRuntimeActivation', 'currentApplicationImageReuse']) {
    const f = fixture(owner); assert.deepEqual(assertNarrowRuntimeOperationBudget(f.selection, {iteration: f.iteration, atFirstEffect: true, now: f.now}), f.budget);
  }
});

test('narrow lease rejects shortened timeout, missing reserves, rebinding, expiry and mixed authorities', () => {
  const cases = [f => f.budget.helmTimeoutSeconds = 600, f => f.budget.rollbackTimeoutSeconds = 600,
    f => f.budget.maximumLeaseSeconds = 5401, f => f.budget.extra = true, f => f.iteration.attempt += 'x',
    f => f.iteration.currentApplicationImageReuse.operationBudget.hardDeadlineUtc = new Date(f.now + 4900000).toISOString(),
    f => f.selection.reportsContainmentHold = {}, f => f.selection.dashboardRuntimeActivation = {},
    f => f.selection.expiresAt = new Date(f.now + 4999000).toISOString(),
    f => f.budget.issuedAtUtc = new Date(f.now + 1000).toISOString()];
  for (const mutate of cases) {const f = fixture(); mutate(f); assert.throws(() => assertNarrowRuntimeOperationBudget(f.selection, {iteration: f.iteration, now: f.now}));}
  for (const seconds of [-1, 4289, 5401]) {const f = fixture(undefined, Date.now(), seconds); assert.throws(() => assertNarrowRuntimeOperationBudget(f.selection, {iteration: f.iteration, now: f.now, atFirstEffect: true}));}
});

test('historical policies remain exact and cannot absorb new thirty-minute authority', () => {
  assert.equal(HELD_OPERATION_BUDGET.helmTimeoutSeconds, 600); assert.equal(HELD_OPERATION_BUDGET.rollbackTimeoutSeconds, 600);
  assert.equal(HELD_OPERATION_BUDGET.maximumLeaseSeconds, 3600);
  const f = fixture('reportsContainmentHold', Date.now(), 3000);
  Object.assign(f.budget, HELD_OPERATION_BUDGET); f.iteration.reportsContainmentHold.operationBudget = structuredClone(f.budget);
  assertHeldReportsOperationBudget(f.selection, {iteration: f.iteration, now: f.now, atFirstEffect: true});
  assert.equal(assertNarrowRuntimeOperationBudget(f.selection), null);
  const changed = fixture('reportsContainmentHold');
  assert.throws(() => assertHeldReportsOperationBudget(changed.selection, {iteration: changed.iteration, now: changed.now}));
});

test('Cloud supervisor derives reserve from the pinned original template and denies omitted/rebound new authority', () => {
  const f = fixture(), template = {rootReviewed: true, lane: 'currentApplication5', executorCommit: f.budget.executorCommit,
    hardDeadlineUtc: f.budget.hardDeadlineUtc, lease: f.budget, selectedImages: f.selection};
  const input = {rootReviewed: true, executorCommit: f.budget.executorCommit, hardDeadlineUtc: f.budget.hardDeadlineUtc,
    lease: f.budget, issuanceInputs: {componentSelection: {path: 'pinned-template'}}};
  assert.equal(narrowRuntimeReserveForInput(input, () => JSON.stringify(template), f.now), 4290);
  assert.equal(narrowRuntimeReserveForInput({...input, issuanceInputs: {}}, () => {throw new Error('not read');}, f.now), 1890);
  for (const mutate of [value => value.lane = 'owner2', value => value.executorCommit = 'b'.repeat(40),
    value => value.lease = {...value.lease, hardDeadlineUtc: new Date(f.now + 3000000).toISOString()}]) {
    const bad = structuredClone(template); mutate(bad); assert.throws(() => narrowRuntimeReserveForInput(input, () => JSON.stringify(bad), f.now));
  }
});

test('actual canonical PowerShell timeout helper preserves30m for both new lanes and rejects10m or insufficient reserve', () => {
  assert.equal(process.platform, 'linux', 'Canonical helper execution runs in Cloud Build only');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'narrow-runtime-policy-'));
  const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const quote = text => "'" + text.replaceAll("'", "''") + "'";
  try {
    const source = path.resolve('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1');
    const policyRoot = path.dirname(source);
    for (const owner of ['dashboardRuntimeActivation', 'currentApplicationImageReuse']) {
      const f = fixture(owner), iterationPath = path.join(directory, owner + '-iteration.json');
      fs.writeFileSync(iterationPath, JSON.stringify(f.iteration));
      const custodyPath = path.join(directory, owner + '-custody.json');
      fs.writeFileSync(custodyPath, JSON.stringify({selectedImages: {...f.selection, unsignedIteration: {path: iterationPath, sha256: sha(iterationPath)}}}));
      const short = fixture(owner, Date.now(), 4280), shortIteration = path.join(directory, owner + '-short-iteration.json');
      fs.writeFileSync(shortIteration, JSON.stringify(short.iteration));
      const shortCustody = path.join(directory, owner + '-short-custody.json');
      fs.writeFileSync(shortCustody, JSON.stringify({selectedImages: {...short.selection, unsignedIteration: {path: shortIteration, sha256: sha(shortIteration)}}}));
      const script = [
        "$ErrorActionPreference='Stop'", "$tokens=$null;$errors=$null", `$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(source)},[ref]$tokens,[ref]$errors)`,
        "if($errors.Count){throw 'Canonical source must parse'}",
        "foreach($name in @('ConvertTo-SigningContinuationCanonicalJson','Assert-HeldReportsRuntimeOperationBudget')){$functions=@($ast.FindAll({param($node)$node-is[Management.Automation.Language.FunctionDefinitionAst]-and$node.Name-ceq$name},$true));if($functions.Count-ne1){throw 'Exact canonical function required'};Set-Item -LiteralPath ('Function:'+$name) -Value $functions[0].Body.GetScriptBlock()}",
        `$PSScriptRoot=${quote(policyRoot)}`, `$ReviewedRuntimeCustodyPath=${quote(custodyPath)}`, `$ReviewedRuntimeCustodySha256='${sha(custodyPath)}'`, '$DisableAtomicRollback=$false',
        "if((Assert-HeldReportsRuntimeOperationBudget)-cne'30m'){throw 'Thirty-minute timeout lost'}",
        "$refused=$false;try{Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 10m|Out-Null}catch{$refused=$true};if(-not$refused){throw 'Short timeout accepted'}",
        "$DisableAtomicRollback=$true;$refused=$false;try{Assert-HeldReportsRuntimeOperationBudget|Out-Null}catch{$refused=$true};if(-not$refused){throw 'Disabled rollback accepted'}",
        '$DisableAtomicRollback=$false', `$ReviewedRuntimeCustodyPath=${quote(shortCustody)}`, `$ReviewedRuntimeCustodySha256='${sha(shortCustody)}'`,
        "$refused=$false;try{Assert-HeldReportsRuntimeOperationBudget|Out-Null}catch{if($_.Exception.Message-cne'Narrow Runtime actual remaining upgrade rollback readback closure reserve is insufficient'){throw};$refused=$true};if(-not$refused){throw 'Insufficient reserve accepted'}",
        "Write-Output 'NARROW30_PASS'",
      ].join(';');
      assert.match(execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {encoding: 'utf8'}), /NARROW30_PASS/);
    }
  } finally {fs.rmSync(directory, {recursive: true, force: true});}
});
