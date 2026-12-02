import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// This offline verifier compares supplied synthetic evidence. It does not execute a product request.
const LIMIT = 10000;
const idPattern = /^synthetic-[a-z0-9-]{1,60}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const boundaries = ['wrong-role', 'wrong-camera', 'wrong-area', 'wrong-customer', 'revoked-writer'];
const same = (a, b) => JSON.stringify(a, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value) ===
  JSON.stringify(b, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value);
const validId = value => typeof value === 'string' && idPattern.test(value);
const keys = (value, expected) => {
  assert(value && typeof value === 'object' && !Array.isArray(value));
  assert(same(Object.keys(value).sort(), [...expected].sort()), 'Unexpected or missing field');
};
const safeTime = n => Number.isSafeInteger(n) && n >= 0;

function identity(record) {
  for (const field of ['id', 'customer', 'camera', 'area']) assert(validId(record[field]), `Invalid synthetic ${field}`);
  assert(hashPattern.test(record.digest), 'digest must be a lowercase SHA-256 hash');
}

function checkAction(action) {
  keys(action, ['actor', 'target', 'result']);
  keys(action.actor, ['role', 'customer', 'camera', 'area', 'revoked']);
  keys(action.target, ['customer', 'camera', 'area']);
  keys(action.result, ['status', 'disclosed']);
  assert(['operator', 'viewer'].includes(action.actor.role));
  assert(typeof action.actor.revoked === 'boolean');
  for (const field of ['customer', 'camera', 'area']) {
    assert(validId(action.actor[field]) && validId(action.target[field]), `Invalid synthetic ${field}`);
  }
  assert(['allowed', 'denied'].includes(action.result.status));
  assert(Array.isArray(action.result.disclosed) && action.result.disclosed.length <= LIMIT);
  assert(action.result.disclosed.every(validId));
}

function verifyIsolation(cases, expected) {
  assert(Array.isArray(cases) && cases.length === boundaries.length);
  assert(same(cases.map(item => item.kind).sort(), [...boundaries].sort()), 'Missing or duplicate isolation boundary');
  return cases.map(item => {
    keys(item, ['kind', 'positive', 'negative', 'targetControl']);
    const { positive: p, negative: n, targetControl: c } = item;
    checkAction(p); checkAction(n); checkAction(c);
    assert(p.actor.role === 'operator' && !p.actor.revoked && same(p.target, {
      customer: p.actor.customer, camera: p.actor.camera, area: p.actor.area,
    }), 'Positive action must be inside the actor grant');
    const actor = { ...p.actor };
    const target = { ...p.target };
    if (item.kind === 'wrong-role') actor.role = 'viewer';
    if (item.kind === 'revoked-writer') actor.revoked = true;
    if (item.kind === 'wrong-camera') target.camera = n.target.camera;
    if (item.kind === 'wrong-area') target.area = n.target.area;
    if (item.kind === 'wrong-customer') Object.assign(target, n.target);
    assert(same(actor, n.actor) && same(target, n.target), 'Negative case must change only its named boundary');
    if (['wrong-camera', 'wrong-area', 'wrong-customer'].includes(item.kind)) {
      const field = item.kind.slice('wrong-'.length);
      assert.notEqual(n.target[field], p.target[field], 'Negative target must differ');
    }
    assert([...expected.values()].some(row => ['customer', 'camera', 'area'].every(field => row[field] === n.target[field])),
      'Negative target needs known synthetic records');
    assert(c.actor.role === 'operator' && !c.actor.revoked && same(c.target, n.target) &&
      ['customer', 'camera', 'area'].every(field => c.actor[field] === c.target[field]),
      'Control actor must be authorized for the exact negative target');
    const correctScope = p.result.disclosed.every(id => {
      const row = expected.get(id);
      return row && ['customer', 'camera', 'area'].every(field => row[field] === p.target[field]);
    });
    const controlScope = c.result.disclosed.length > 0 && c.result.disclosed.every(id => {
      const row = expected.get(id);
      return row && ['customer', 'camera', 'area'].every(field => row[field] === c.target[field]);
    });
    const passed = p.result.status === 'allowed' && p.result.disclosed.length > 0 && correctScope &&
      c.result.status === 'allowed' && controlScope &&
      n.result.status === 'denied' && n.result.disclosed.length === 0;
    return { kind: item.kind, passed };
  });
}

export function reconcileSynthetic(input) {
  keys(input, ['fixture', 'expected', 'observed', 'isolation', 'overload']);
  assert.equal(input.fixture, 'synthetic-only-v1');
  assert(Array.isArray(input.expected) && input.expected.length > 0 && input.expected.length <= LIMIT);
  assert(Array.isArray(input.observed) && input.observed.length <= LIMIT);
  const expected = new Map();
  for (const row of input.expected) {
    keys(row, ['id', 'customer', 'camera', 'area', 'digest', 'deadlineMs', 'expectedReplays']);
    identity(row); assert(safeTime(row.deadlineMs)); assert(safeTime(row.expectedReplays) && row.expectedReplays <= LIMIT);
    assert(!expected.has(row.id), 'Duplicate expected identity');
    expected.set(row.id, row);
  }
  const seen = new Set();
  const replayCounts = new Map();
  const counts = { missing: 0, applied: 0, exactReplays: 0, missingReplays: 0, unexpectedReplays: 0, conflicts: 0, delayed: 0, rejected: 0, unexpected: 0 };
  for (const row of [...input.observed].sort((left, right) => left.atMs - right.atMs)) {
    keys(row, ['id', 'customer', 'camera', 'area', 'digest', 'atMs', 'status']);
    identity(row); assert(safeTime(row.atMs));
    assert(['applied', 'replayed', 'rejected'].includes(row.status));
    const wanted = expected.get(row.id);
    if (!wanted) { counts.unexpected++; continue; }
    if (['customer', 'camera', 'area', 'digest'].some(field => row[field] !== wanted[field])) {
      counts.conflicts++; continue;
    }
    if (row.status === 'rejected') { counts.rejected++; continue; }
    if (row.status === 'replayed') {
      if (seen.has(row.id)) { counts.exactReplays++; replayCounts.set(row.id, (replayCounts.get(row.id) || 0) + 1); }
      else counts.conflicts++;
    } else if (seen.has(row.id)) {
      counts.conflicts++;
    } else {
      seen.add(row.id); counts.applied++;
      if (row.atMs > wanted.deadlineMs) counts.delayed++;
    }
  }
  counts.missing = expected.size - seen.size;
  for (const row of expected.values()) {
    const delta = (replayCounts.get(row.id) || 0) - row.expectedReplays;
    if (delta < 0) counts.missingReplays -= delta;
    else counts.unexpectedReplays += delta;
  }
  const isolation = verifyIsolation(input.isolation, expected);
  const overload = input.overload;
  keys(overload, ['busyCamera', 'offeredBusyFrames', 'minimumBusyFrames', 'quietBefore', 'quietDuring', 'maxLatencyMs', 'duringLatencyMs']);
  assert(Array.isArray(overload.quietBefore) && overload.quietBefore.length > 0 && overload.quietBefore.length <= LIMIT);
  assert(Array.isArray(overload.quietDuring) && overload.quietDuring.length <= LIMIT);
  assert([...overload.quietBefore, ...overload.quietDuring].every(validId));
  const busyCustomer = input.isolation[0].positive.actor.customer;
  assert(validId(overload.busyCamera) && safeTime(overload.offeredBusyFrames) && safeTime(overload.minimumBusyFrames));
  assert(overload.minimumBusyFrames > 0 && [...expected.values()].some(row => row.customer === busyCustomer && row.camera === overload.busyCamera),
    'Overload case needs a synthetic busy camera');
  assert(overload.quietBefore.every(id => expected.has(id) && expected.get(id).customer !== busyCustomer),
    'Quiet observations must belong to another synthetic customer');
  assert(new Set(overload.quietBefore).size === overload.quietBefore.length && new Set(overload.quietDuring).size === overload.quietDuring.length);
  assert(safeTime(overload.maxLatencyMs) && safeTime(overload.duringLatencyMs));
  const overloadPassed = overload.offeredBusyFrames >= overload.minimumBusyFrames &&
    same([...overload.quietBefore].sort(), [...overload.quietDuring].sort()) &&
    overload.duringLatencyMs <= overload.maxLatencyMs;
  return {
    mode: 'offline-synthetic-evidence-comparison', counts, isolation, overloadPassed,
    ok: counts.missing === 0 && counts.missingReplays === 0 && counts.unexpectedReplays === 0 && counts.conflicts === 0 && counts.delayed === 0 &&
      counts.rejected === 0 && counts.unexpected === 0 && isolation.every(item => item.passed) && overloadPassed,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert.equal(process.argv.length, 3, 'Usage: node synthetic-reconciliation.mjs <synthetic-evidence.json>');
    const raw = readFileSync(process.argv[2]);
    assert(raw.length <= 8 * 1024 * 1024, 'Fixture exceeds 8 MiB');
    const result = reconcileSynthetic(JSON.parse(raw.toString('utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`Invalid synthetic evidence: ${error.message}`);
    process.exitCode = 2;
  }
}
