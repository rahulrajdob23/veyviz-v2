import test from 'node:test';
import assert from 'node:assert/strict';
import { ManualGuestCreateBodySchema as create, ManualGuestOwnerCreateBodySchema as owner,
  ManualGuestTransitionBodySchema as transition, ManualGuestMutationResultSchema as result, ManualGuestChoicesBodySchema as choices, ManualGuestChoicesResultSchema as choiceResult, ManualGuestExtendedChoicesResultSchema as extendedChoiceResult } from '../dist/manual-guest-v1.js';
const valid = { siteId: 'site', areaId: 'area', commandId: 'command', expectedVersion: 0,
  visitRef: 'v_' + 'a'.repeat(32), hostRef: 'h_' + 'b'.repeat(32),
  expectedFrom: '2026-11-03T20:00:00.000Z', expectedUntil: '2026-11-04T02:00:00.000Z' };
test('manual guest bodies bind opaque references and canonical windows without caller identity', () => {
  assert.deepEqual(create.parse(valid), valid);
  assert.deepEqual(create.parse({ ...valid, hostRef: null }), { ...valid, hostRef: null });
  assert.deepEqual(create.parse({ ...valid, cameraRegistryId:'camera' }), { ...valid, cameraRegistryId:'camera' });
  const { hostRef: _hostRef, ...missingHost } = valid;
  assert.equal(create.safeParse(missingHost).success, false);
  assert.equal(create.safeParse({ ...valid, hostRef: 'invented-host' }).success, false);
  assert.deepEqual(owner.parse({ ...valid, actorId: 'operator', actorRole: 'guard' }), { ...valid, actorId: 'operator', actorRole: 'guard' });
  for (const change of [{ actorId: 'forged' }, { tenantId: 'other' }, { expectedVersion: 1 },
    { visitRef: 'personal-name' }, { expectedUntil: valid.expectedFrom }, { expectedFrom: '2026-11-03T20:00:00Z' }])
    assert.equal(create.safeParse({ ...valid, ...change }).success, false);
});
test('manual guest transitions cannot declare automatic exit or carry private references in receipts', () => {
  const input = { siteId: 'site', areaId: 'area', visitId: 'visit:1', commandId: 'command', expectedVersion: 1, action: 'admit' };
  assert.deepEqual(transition.parse(input), input);
  assert.equal(transition.safeParse({ ...input, action: 'auto_depart' }).success, false);
  assert.equal(transition.safeParse({ ...input, action:'bind_camera' }).success, false);
  assert.equal(transition.safeParse({ ...input, cameraRegistryId:'camera' }).success, false);
  assert.deepEqual(transition.parse({ ...input, action:'bind_camera',cameraRegistryId:'camera' }),{...input,action:'bind_camera',cameraRegistryId:'camera'});
  assert.equal(transition.safeParse({ ...input, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }).success, false);
  const receipt = { id: 'visit:1', state: 'admitted', version: 3 };
  assert.deepEqual(result.parse(receipt), receipt);
  assert.equal(result.safeParse({ ...receipt, hostRef: valid.hostRef }).success, false);
});

test('manual guest choices expose only bounded named locations without caller identity', () => {
  const query = { siteId: 'site', limit: 10 };
  assert.deepEqual(choices.parse(query), query);
  assert.equal(choices.safeParse({ ...query, actorId: 'forged' }).success, false);
  assert.equal(choices.safeParse({ ...query, limit: 101 }).success, false);
  const named = { choices: [{ siteId: 'site', areaId: 'Gate', label: 'Gate' }], hasMore: false };
  assert.deepEqual(choiceResult.parse(named), named);
  const withCamera={choices:[{...named.choices[0],cameras:[{registryId:'camera',label:'Entrance',writable:true}]}],hasMore:false,cameraChoicesAvailable:true,cameraBindingAvailable:true};
  assert.equal(choiceResult.safeParse(withCamera).success,false);assert.deepEqual(extendedChoiceResult.parse(withCamera),withCamera);
  assert.equal(choiceResult.safeParse({ ...named, choices: [{ ...named.choices[0], label: '' }] }).success, false);
  assert.equal(choiceResult.safeParse({ ...named, hostRef: 'private' }).success, false);
});

test('arrival follow-up is explicit, camera bound and additive', () => {
  const follow = { deadlineAt: '2026-11-03T21:00:00.000Z' };
  const input = { ...valid, cameraRegistryId: 'camera', arrivalFollowUp: follow };
  assert.deepEqual(create.parse(input), input);
  assert.equal(create.safeParse({ ...valid, arrivalFollowUp: follow }).success, false);
  assert.equal(create.safeParse({ ...input, arrivalFollowUp: { ...follow, state: 'missed' } }).success, false);
  assert.equal(choiceResult.safeParse({ choices: [], hasMore: false, arrivalFollowUpAvailable: true }).success, false);
});
