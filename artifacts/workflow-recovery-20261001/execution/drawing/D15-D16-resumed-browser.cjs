'use strict';
const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

module.exports.run = async function run({ page, tenantId, registryId, ownerRead, readActiveRuleCount, ruleId, prefixProof }) {
  assert(page && tenantId && registryId && typeof ownerRead === 'function' && typeof readActiveRuleCount === 'function' && ruleId, 'resume_inputs_required');
  const api = `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
  const editor = page.getByTestId('drawing-rule-set-editor');
  const selector = editor.getByLabel('Select drawing rule');
  const nameField = editor.getByLabel('Rule name', { exact: true });
  const evidence = { phase: 'resumed_from_committed_D15_save', ruleId, routeResponses: [], checks: [], prefixProof };
  let mode = 'pass';

  const read = async () => {
    const state = await ownerRead(tenantId, registryId);
    const draft = state?.data?.draft ?? state?.draft;
    const published = state?.data?.published ?? state?.published;
    assert(draft && published, 'cold_owner_calibration_readback_required');
    const matches = (draft.drawingRuleSet?.rules ?? []).filter(row => row.ruleId === ruleId);
    assert.equal(matches.length, 1, 'stable_synthetic_rule_identity_once');
    const rule = matches[0];
    const activeCount = await readActiveRuleCount({ tenantId, registryId, ruleId, geometryId: rule.geometryId });
    assert(Number.isInteger(activeCount) && activeCount >= 0, 'cold_active_rule_count_required');
    return { draft, published, rule, activeCount };
  };
  const choose = async () => {
    await expect(editor).toBeVisible();
    await selector.selectOption(ruleId);
    await expect(selector).toHaveValue(ruleId);
  };
  const submit = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === api && r.request().method() === 'PUT', { timeout: 15000 });
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    return response;
  };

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
    evidence.routeResponses.push({ phase: active, fetchUsed: true, status: response.status(), method: request.method() });
    if (active === 'aftercommit-drop') {
      mode = 'pass';
      return route.abort('failed');
    }
    return route.fulfill({ response });
  });

  try {
    await page.goto(`/en/admin/tools/drawing?cameraId=${encodeURIComponent(registryId)}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await choose();
    const initial = await read();
    assert.equal(initial.rule.name ?? initial.rule.ruleName, 'D15 save request value', 'resume_from_prior_committed_owner_value');
    assert.equal(initial.published.calibrationVersion, 4, 'resume_baseline_published_version_4');
    evidence.baseline = { ruleId, geometryId: initial.rule.geometryId, activeCount: initial.activeCount, publishedVersion: initial.published.calibrationVersion, committedName: initial.rule.name ?? initial.rule.ruleName };

    // Resume only the missing tail: re-create the unsaved edit, dismiss the actual app warning before awaiting click completion.
    const laterEdit = 'D15 later dirty edit';
    await nameField.fill(laterEdit);
    await expect(nameField).toHaveValue(laterEdit);
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    const dialogPromise = page.waitForEvent('dialog').then(async dialog => {
      evidence.leaveWarning = { type: dialog.type(), message: dialog.message() };
      assert.equal(dialog.type(), 'confirm');
      assert.equal(dialog.message(), 'You have unsaved drawing changes. Leave this camera?');
      await dialog.dismiss();
    });
    const clickPromise = page.locator('a[href="/en"]').first().click();
    await Promise.all([clickPromise, dialogPromise]);
    await expect(page).toHaveURL(/\/en\/admin\/tools\/drawing/);
    await expect(nameField).toHaveValue(laterEdit);
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    const d15Response = await submit();
    assert.equal(d15Response.status(), 200, 'D15_final_owner_save_status');
    const d15Saved = await read();
    assert.equal(d15Saved.rule.name ?? d15Saved.rule.ruleName, laterEdit);
    assert.equal(d15Saved.activeCount, initial.activeCount, 'D15_same_identity_no_active_duplication');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
    await choose();
    await expect(nameField).toHaveValue(laterEdit);
    evidence.checks.push({ name: 'D15 unsaved edit warning, cancel preserves value, explicit actual save and reload readback', passed: true });

    const publishedBaseline = d15Saved.published;
    const activeBaseline = d15Saved.activeCount;
    const setAndSelect = async value => { await nameField.fill(value); await expect(nameField).toHaveValue(value); };
    const retry = async value => {
      const response = await submit();
      assert.equal(response.status(), 200, 'D16_same_identity_retry_status');
      const after = await read();
      assert.equal(after.rule.name ?? after.rule.ruleName, value);
      assert.equal(after.rule.geometryId, initial.rule.geometryId);
      assert.equal(after.activeCount, activeBaseline, 'D16_retry_preserves_active_owner_count');
      assert.equal((after.draft.drawingRuleSet.rules ?? []).filter(row => row.ruleId === ruleId).length, 1, 'D16_stable_identity_once');
      assert.deepEqual(after.published, publishedBaseline, 'D16_draft_retry_does_not_publish');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await choose();
      await expect(nameField).toHaveValue(value);
      return after;
    };

    const beforeCommitBase = await read();
    const beforeCommitName = 'D16 retry after precommit loss';
    await setAndSelect(beforeCommitName);
    mode = 'precommit-drop';
    const preFailed = page.waitForEvent('requestfailed');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    const preFailure = await preFailed;
    assert.equal(new URL(preFailure.url()).pathname, api);
    assert.equal(preFailure.method(), 'PUT');
    const beforeCommitCold = await read();
    assert.equal(beforeCommitCold.rule.name ?? beforeCommitCold.rule.ruleName, laterEdit, 'precommit_loss_owner_unchanged');
    assert.equal(beforeCommitCold.activeCount, beforeCommitBase.activeCount);
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    await retry(beforeCommitName);
    evidence.checks.push({ name: 'D16 precommit loss leaves owner unchanged then same identity retry/readback/reload', passed: true });

    const afterCommitBase = await read();
    const afterCommitName = 'D16 retry after postcommit response loss';
    await setAndSelect(afterCommitName);
    mode = 'aftercommit-drop';
    const postFailed = page.waitForEvent('requestfailed');
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
    const postFailure = await postFailed;
    assert.equal(new URL(postFailure.url()).pathname, api);
    assert.equal(postFailure.method(), 'PUT');
    const afterCommitCold = await read();
    assert.equal(afterCommitCold.rule.name ?? afterCommitCold.rule.ruleName, afterCommitName, 'postcommit_loss_owner_committed');
    assert.equal(afterCommitCold.activeCount, afterCommitBase.activeCount);
    await expect(page.getByText('Draft unsaved', { exact: true })).toBeVisible();
    await retry(afterCommitName);
    evidence.checks.push({ name: 'D16 postcommit response loss reconciled by cold owner read then same identity retry/reload', passed: true });

    const finalState = await read();
    assert.deepEqual(finalState.published, publishedBaseline, 'D15_D16_published_calibration_unchanged');
    evidence.final = { ruleId, geometryId: initial.rule.geometryId, activeCount: finalState.activeCount, publishedVersion: finalState.published.calibrationVersion, finalName: finalState.rule.name ?? finalState.rule.ruleName };
    await page.unroute('**/*');
    return evidence;
  } catch (error) {
    evidence.error = { name: error.name, code: error.code, message: error.message };
    throw error;
  }
};
