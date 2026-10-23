'use strict';
const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

module.exports.run = async function run({ page, webUrl, tenantId, registryId, ruleId, geometryId, body, bodyKeys, priorExpectedDraftUpdatedAt, ownerRead, readActiveCount, rawRead, wholeNoopCompare, proof }) {
  const api = `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
  const evidence = {
    phase: 'D16_postcommit_stale_token_noop_only',
    requestProvenance: 'reconstructed normalized owner-content request; original wire body was not captured',
    requestFields: bodyKeys,
    expectedDraftUpdatedAt: priorExpectedDraftUpdatedAt,
    originalWireBodyCaptured: false,
  };
  const before = await ownerRead(tenantId, registryId);
  const beforeDraft = before?.data?.draft ?? before?.draft;
  const beforePublished = before?.data?.published ?? before?.published;
  assert(beforeDraft && beforePublished, 'pre_retry_fresh_native_owner_read');
  const beforeRule = beforeDraft.drawingRuleSet?.rules?.find(row => row.ruleId === ruleId);
  assert(beforeRule && beforeRule.geometryId === geometryId, 'same_existing_rule_and_geometry_before_retry');
  assert.equal(beforeRule.name ?? beforeRule.ruleName, 'D16 retry after postcommit response loss');
  assert.equal(beforePublished.calibrationVersion, 4);
  const beforeAuditUpdatedAt = beforeDraft.audit?.updatedAt;
  const beforeActiveCount = await readActiveCount({ tenantId, ruleId });
  const beforeRaw = await rawRead();
  evidence.before = { ruleId, geometryId, name: beforeRule.name ?? beforeRule.ruleName, auditUpdatedAt: beforeAuditUpdatedAt, activeCount: beforeActiveCount, publishedVersion: beforePublished.calibrationVersion };
  proof.D16Postcommit = evidence;

  const response = await page.request.put(`${webUrl}${api}`, { data: body, timeout: 20000 });
  let responseBody;
  try { responseBody = await response.json(); } catch { responseBody = { text: (await response.text()).slice(0, 500) }; }
  evidence.actualHttp = { method: 'PUT', path: api, status: response.status(), responseBody };
  proof.D16Postcommit = evidence;
  assert.equal(response.status(), 200, 'identical_content_stale_token_retry_is_idempotent_success');

  const after = await ownerRead(tenantId, registryId);
  const afterDraft = after?.data?.draft ?? after?.draft;
  const afterPublished = after?.data?.published ?? after?.published;
  assert.deepEqual(afterDraft, beforeDraft, 'idempotent_retry_preserves_exact_owner_draft_and_audit');
  assert.deepEqual(afterPublished, beforePublished, 'idempotent_retry_preserves_published_v4');
  assert.equal(await readActiveCount({ tenantId, ruleId }), beforeActiveCount, 'identical_retry_does_not_duplicate_active_rule');
  const afterRaw = await rawRead();
  evidence.rawDelta = wholeNoopCompare(beforeRaw, afterRaw);
  evidence.after = { auditUpdatedAt: afterDraft.audit?.updatedAt, activeCount: await readActiveCount({ tenantId, ruleId }), publishedVersion: afterPublished.calibrationVersion };
  proof.D16Postcommit = evidence;

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();
  const editor = page.getByTestId('drawing-rule-set-editor');
  const selector = editor.getByLabel('Select drawing rule');
  await selector.selectOption(ruleId);
  await expect(selector).toHaveValue(ruleId);
  await expect(editor.getByLabel('Rule name', { exact: true })).toHaveValue('D16 retry after postcommit response loss');
  const refreshed = await ownerRead(tenantId, registryId);
  const refreshedDraft = refreshed?.data?.draft ?? refreshed?.draft;
  const refreshedPublished = refreshed?.data?.published ?? refreshed?.published;
  assert.equal(refreshedDraft.drawingRuleSet.rules.filter(row => row.ruleId === ruleId).length, 1);
  assert.equal(refreshedDraft.drawingRuleSet.rules.find(row => row.ruleId === ruleId).geometryId, geometryId);
  assert.equal(refreshedDraft.audit.updatedAt, beforeAuditUpdatedAt, 'reload_keeps_original_commit_audit_timestamp');
  assert.equal(refreshedPublished.calibrationVersion, 4);
  evidence.reload = { selectedRuleId: ruleId, geometryId, name: 'D16 retry after postcommit response loss', auditUpdatedAt: refreshedDraft.audit.updatedAt, publishedVersion: refreshedPublished.calibrationVersion };
  evidence.completed = true;
  proof.D16Postcommit = evidence;
  return evidence;
};
