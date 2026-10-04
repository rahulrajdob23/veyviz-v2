'use strict';
// Browser-only additions. Caller supplies the running D06 same-DB owner instance and page.
const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

module.exports.run = async function run({ page, tenantId, registryId, ownerRead, readActiveRuleCount, ruleId }) {
  assert(page && tenantId && registryId && typeof ownerRead === 'function' && typeof readActiveRuleCount === 'function', 'd15_d16_parent_inputs_required');
  const api = `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
  const editor = page.getByTestId('drawing-rule-set-editor');
  const ruleSelect = editor.getByLabel('Select drawing rule');
  const ruleName = editor.getByLabel('Rule name', { exact: true });
  const evidence = { tenantId, registryId, routeResponses: [], checks: [] };
  let mode = 'pass';
  let heldResolve;
  let heldRelease;
  let heldReady = new Promise(resolve => { heldResolve = resolve; });
  let heldGate = new Promise(resolve => { heldRelease = resolve; });

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== api || request.method() !== 'PUT') return route.continue();
    const active = mode;
    if (active === 'precommit-drop') {
      evidence.routeResponses.push({ phase: active, fetchUsed: false, method: request.method() });
      mode = 'pass';
      return route.abort('failed');
    }
    const response = await route.fetch();
    const row = { phase: active, fetchUsed: true, status: response.status(), method: request.method() };
    evidence.routeResponses.push(row);
    if (active === 'aftercommit-drop') {
      mode = 'pass';
      return route.abort('failed');
    }
    if (active === 'hold') {
      heldResolve({ route, response, row });
      await heldGate;
      return route.fulfill({ response });
    }
    return route.fulfill({ response });
  });

  const readDraft = async () => {
    const state = await ownerRead(tenantId, registryId);
    const draft = state?.data?.draft ?? state?.draft;
    assert(draft, 'owner_draft_readback_missing');
    const rules = draft.drawingRuleSet?.rules ?? [];
    const id = ruleId ?? await ruleSelect.inputValue();
    const matches = rules.filter(row => row.ruleId === id);
    assert.equal(matches.length, 1, 'stable_rule_identity_must_exist_once');
    const activeCount = await readActiveRuleCount({ tenantId, registryId, ruleId: id, geometryId: matches[0].geometryId });
    assert(Number.isInteger(activeCount) && activeCount >= 0, 'active_rule_owner_count_required');
    return { draft, rule: matches[0], ruleId: id, geometryId: matches[0].geometryId, activeCount };
  };
  const chooseRule = async () => {
    await expect(editor).toBeVisible();
    const value = ruleId ?? await ruleSelect.inputValue();
    if (value) await ruleSelect.selectOption(value);
    else {
      const available = await ruleSelect.locator('option').evaluateAll(options => options.map(o => o.value).filter(Boolean));
      assert(available.length > 0, 'existing_rule_required');
      await ruleSelect.selectOption(available[0]);
    }
    return ruleSelect.inputValue();
  };
  const setName = async value => { await ruleName.fill(value); await expect(ruleName).toHaveValue(value); };
  const save = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === 'PUT', { timeout: 15000 });
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    return response;
  };
  const retryAndCheck = async (name, baseline) => {
    mode = 'pass';
    const response = await save();
    assert.equal(response.status(), 200, `owner retry status ${response.status()}`);
    const after = await readDraft();
    assert.equal(after.rule.ruleName ?? after.rule.name, name);
    assert.equal(after.ruleId, baseline.ruleId);
    assert.equal(after.geometryId, baseline.geometryId);
    assert.equal((after.draft.drawingRuleSet.rules ?? []).filter(row => row.ruleId === baseline.ruleId).length, 1);
    assert.equal(after.activeCount, baseline.activeCount, 'retry must not duplicate or lose active owner rule');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await chooseRule();
    await expect(ruleName).toHaveValue(name);
    evidence.checks.push({ name: `retry/readback/reload:${name}`, passed: true, stableRuleId: baseline.ruleId, stableGeometryId: baseline.geometryId });
    return after;
  };

  await page.goto(`/en/admin/tools/drawing?cameraId=${encodeURIComponent(registryId)}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
  await chooseRule();

  // D15: actual owner response is fetched, held, then fulfilled unchanged after a newer edit.
  const beforeD15 = await readDraft();
  const publishedBefore = await ownerRead(tenantId, registryId);
  const publishedSnapshot = publishedBefore?.data?.published ?? publishedBefore?.published;
  assert(publishedSnapshot, 'owner_published_readback_missing');
  const d15Intent = 'D15 save request value';
  const d15LaterEdit = 'D15 later dirty edit';
  mode = 'hold'; heldReady = new Promise(resolve => { heldResolve = resolve; }); heldGate = new Promise(resolve => { heldRelease = resolve; });
  await setName(d15Intent);
  const d15Response = save();
  const held = await heldReady;
  assert.equal(held.row.status, 200, 'D15 actual owner response must succeed');
  const committedBeforeReply = await readDraft();
  assert.equal(committedBeforeReply.rule.ruleName ?? committedBeforeReply.rule.name, d15Intent);
  await setName(d15LaterEdit);
  heldRelease();
  assert.equal((await d15Response).status(), 200);
  await expect(ruleName).toHaveValue(d15LaterEdit);
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  const dashboard = page.locator('a[href="/en"]').first();
  await expect(dashboard).toBeVisible();
  const leaveDialog = page.waitForEvent('dialog');
  await dashboard.click();
  const dialog = await leaveDialog;
  evidence.leaveWarning = dialog.message();
  await dialog.dismiss();
  await expect(page).toHaveURL(/\/en\/admin\/tools\/drawing/);
  await expect(ruleName).toHaveValue(d15LaterEdit);
  const d15Final = await retryAndCheck(d15LaterEdit, beforeD15);
  evidence.checks.push({ name: 'D15 dirty edit survives real held response; Next anchor cancel; explicit save and reload', passed: true });

  // D16a: abort before route.fetch so owner sees no save, then retry same stable rule/geometry IDs.
  const precommitBase = await readDraft();
  const precommitName = 'D16 retry after precommit loss';
  await setName(precommitName);
  mode = 'precommit-drop';
  const beforeFailure = page.waitForEvent('requestfailed');
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  const beforeFailureRequest = await beforeFailure;
  assert.equal(new URL(beforeFailureRequest.url()).pathname, api);
  assert.equal(beforeFailureRequest.method(), 'PUT');
  const precommitReadback = await readDraft();
  assert.equal(precommitReadback.rule.ruleName ?? precommitReadback.rule.name, d15LaterEdit, 'precommit drop must leave owner unchanged');
  assert.equal(precommitReadback.activeCount, precommitBase.activeCount, 'precommit drop must leave active owner count unchanged');
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  const precommitRetry = await retryAndCheck(precommitName, precommitBase);

  // D16b: route.fetch commits at the actual owner, but drop the response; retry the same identity.
  const postcommitBase = await readDraft();
  const postcommitName = 'D16 retry after postcommit response loss';
  await setName(postcommitName);
  mode = 'aftercommit-drop';
  const postFailure = page.waitForEvent('requestfailed');
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  const postFailureRequest = await postFailure;
  assert.equal(new URL(postFailureRequest.url()).pathname, api);
  assert.equal(postFailureRequest.method(), 'PUT');
  const postcommitReadback = await readDraft();
  assert.equal(postcommitReadback.rule.ruleName ?? postcommitReadback.rule.name, postcommitName, 'postcommit lost response must be reconciled by owner readback');
  assert.equal((postcommitReadback.draft.drawingRuleSet.rules ?? []).filter(row => row.ruleId === postcommitBase.ruleId).length, 1);
  assert.equal(postcommitReadback.activeCount, postcommitBase.activeCount, 'postcommit retry identity must not duplicate active owner rule');
  await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
  const postcommitRetry = await retryAndCheck(postcommitName, postcommitBase);
  const publishedAfter = await ownerRead(tenantId, registryId);
  assert.deepEqual(publishedAfter?.data?.published ?? publishedAfter?.published, publishedSnapshot, 'D15_D16_must_not_change_published_calibration');

  evidence.checks.push({ name: 'D16 precommit loss leaves owner unchanged; postcommit response loss is owner-read reconciled; retries preserve one stable active identity', passed: true });
  evidence.final = { d15RuleId: d15Final.ruleId, d16PrecommitRuleId: precommitRetry.ruleId, d16PostcommitRuleId: postcommitRetry.ruleId, writes: evidence.routeResponses };
  await page.unroute('**/*');
  return evidence;
};
