import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { resolveAlertDisplayLabel, displayResourceName, operatorTerm, isTestReplay,
  withTestReplay, detectionCountLabel } = require('../../dist/domain/operator-presentation.js');

test('configured labels win, including code-like labels; unknown keys stay internal', () => {
  assert.equal(resolveAlertDisplayLabel({key:'ai_rule_restricted_presence'}), 'Restricted zone presence');
  assert.equal(resolveAlertDisplayLabel({key:'custom', configuredLabel:'custom_key',locale:'en'}), 'custom_key');
  assert.equal(resolveAlertDisplayLabel({key:'unknown_internal_key'}), 'Alert type unavailable');
  assert.equal(displayResourceName('parking-north-1','zone'), 'parking-north-1');
  assert.equal(displayResourceName('  Parking-North-1  ','zone'), '  Parking-North-1  ');
  assert.equal(resolveAlertDisplayLabel({key:'custom', configuredLabel:'  rule_code-like  ',locale:'en'}), '  rule_code-like  ');
  assert.equal(displayResourceName(undefined,'camera'), 'Camera name unavailable');
  assert.equal(operatorTerm('unmapped_internal_status'), 'Status unavailable');
});

test('positive replay provenance is retained without interpreting camera names or transport replay', () => {
  for (const event of [{presentation:{testReplay:true}}, {payload:{alertTags:['test-replay']}},
    {payload:{title:'TEST REPLAY - Parking'}}, {message:'TEST REPLAY — one person'},
    {testContext:{kind:'replay'}}]) assert.equal(isTestReplay(event), true);
  assert.equal(isTestReplay({cameraName:'TEST REPLAY - Camera', replay:true}),false);
  assert.equal(isTestReplay({testReplay:false,payload:{title:'TEST REPLAY - Incident'}}),true);
  assert.equal(withTestReplay('Restricted zone presence',true),'TEST REPLAY — Restricted zone presence');
  assert.equal(withTestReplay('TEST REPLAY — Alert',true),'TEST REPLAY — Alert');
});

test('detection counts use English plural rules', () => {
  assert.equal(detectionCountLabel(1),'1 detection');
  assert.equal(detectionCountLabel(2),'2 detections');
});

test('Arabic built-in labels and plural rules preserve configured labels', () => {
  assert.equal(resolveAlertDisplayLabel({key:'ai_rule_restricted_presence',locale:'ar'}), 'وجود في منطقة محظورة');
  assert.equal(resolveAlertDisplayLabel({key:'ai_rule_restricted_presence',configuredLabel:'Restricted zone presence',locale:'ar'}), 'وجود في منطقة محظورة');
  assert.equal(resolveAlertDisplayLabel({key:'ai_rule_restricted_presence',configuredLabel:'North entrance restriction',locale:'ar'}), 'North entrance restriction');
  assert.equal(resolveAlertDisplayLabel({key:'ai_rule_restricted_presence',configuredLabel:'Starter label',defaultLabel:'Starter label',locale:'ar'}), 'وجود في منطقة محظورة');
  assert.equal(detectionCountLabel(0,'ar'),'لا توجد عمليات رصد');
  assert.equal(detectionCountLabel(1,'ar'),'عملية رصد واحدة');
  assert.equal(detectionCountLabel(2,'ar'),'عمليتا رصد');
  assert.match(detectionCountLabel(3,'ar'),/عمليات رصد/);
});
