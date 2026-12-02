import assert from 'node:assert/strict';

const safeId = /^[a-z][a-z0-9-]{0,62}$/;
const readScenarios = ['alerts-focus', 'analytics-focus', 'high-concurrency-core-ops'];

function isName(value) {
  return typeof value === 'string' && safeId.test(value);
}

function count(value, field, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  assert(Number.isSafeInteger(value) && value >= minimum && value <= maximum,
    `${field} must be an integer from ${minimum} to ${maximum}`);
  return value;
}

function planGroup(group, windows) {
  assert(group && isName(group.name) && ['busy', 'control'].includes(group.tenantGroup),
    'Each group needs a safe name and a synthetic tenant group (busy or control)');
  const { name, tenantGroup, transport, pauseConsumer } = group;
  assert(['https', 'redis'].includes(transport), `${name}.transport must be https or redis`);
  assert(typeof pauseConsumer === 'boolean', `${name}.pauseConsumer must be true or false`);
  const cameraCount = count(group.cameraCount, `${name}.cameraCount`, 1);
  const senderSlots = count(group.senderSlots, `${name}.senderSlots`, 1);
  const intervalSeconds = count(group.intervalSeconds, `${name}.intervalSeconds`, 1, 86400);
  const bindingsPerFrame = count(group.bindingsPerFrame, `${name}.bindingsPerFrame`, 1, 128);
  const replayAttempts = count(group.replayAttempts, `${name}.replayAttempts`);
  const bytesPerFrame = group.bytesPerFrame == null ? null :
    count(group.bytesPerFrame, `${name}.bytesPerFrame`, 1);

  const frames = Object.entries(windows).map(([windowName, seconds]) => {
    assert(seconds % intervalSeconds === 0, `${name}.${windowName} must cover whole report intervals`);
    return count(seconds / intervalSeconds * cameraCount, `${name}.${windowName}Frames`);
  });
  const [steadyFrames, outageFrames, recoveryNewFrames] = frames;
  const backlogFrames = pauseConsumer ? outageFrames : 0;
  const recoveryUniqueFrames = count(recoveryNewFrames + backlogFrames, `${name}.recoveryUniqueFrames`);
  const uniqueFrames = count(steadyFrames + outageFrames + recoveryNewFrames, `${name}.uniqueFrames`);
  const expected = {
    steadyFrames,
    outageFrames,
    backlogFrames,
    recoveryNewFrames,
    replayAttempts,
    recoveryUniqueFrames,
    recoveryOfferedAttempts: count(recoveryUniqueFrames + replayAttempts, `${name}.recoveryOfferedAttempts`),
    uniqueFrames,
    appliedObservations: count(uniqueFrames * bindingsPerFrame, `${name}.appliedObservations`),
  };
  return {
    name, tenantGroup, transport, pauseConsumer, cameraCount, senderSlots, intervalSeconds, bindingsPerFrame,
    expected,
    estimatedUniquePayloadBytes: bytesPerFrame == null ? null :
      count(uniqueFrames * bytesPerFrame, `${name}.estimatedUniquePayloadBytes`),
  };
}

export function planCapacity(profile) {
  assert(profile && isName(profile.name) && profile.fixture === 'synthetic',
    'A named synthetic capacity plan is required');
  const windows = {
    steadySeconds: count(profile.steadySeconds, 'steadySeconds', 1),
    outageSeconds: count(profile.outageSeconds, 'outageSeconds'),
    recoverySeconds: count(profile.recoverySeconds, 'recoverySeconds', 1),
  };
  assert(Array.isArray(profile.groups) && profile.groups.length, 'At least one reporting group is required');
  const groups = profile.groups.map(group => planGroup(group, windows));
  assert(new Set(groups.map(group => group.name)).size === groups.length, 'Reporting group names must be unique');

  let readLoad = null;
  if (profile.readLoad != null) {
    const { scenario } = profile.readLoad;
    assert(readScenarios.includes(scenario), 'readLoad.scenario must be an existing read-only profile');
    const concurrentUsers = count(profile.readLoad.concurrentUsers, 'readLoad.concurrentUsers', 1);
    const authorizedAccounts = count(profile.readLoad.authorizedAccounts, 'readLoad.authorizedAccounts', 1, concurrentUsers);
    readLoad = { scenario, concurrentUsers, authorizedAccounts };
  }

  const sum = (values, field) => count(values.reduce((total, value) => total + value, 0), field);
  const expected = Object.fromEntries(Object.keys(groups[0].expected).map(field => [
    field, sum(groups.map(group => group.expected[field]), field),
  ]));
  const payloadEstimates = groups.map(group => group.estimatedUniquePayloadBytes);
  return {
    name: profile.name,
    mode: 'preparation-only',
    windows,
    readLoad,
    groups,
    expected,
    estimatedUniquePayloadBytes: payloadEstimates.includes(null) ? null : sum(payloadEstimates, 'estimatedUniquePayloadBytes'),
  };
}
