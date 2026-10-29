import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readHistoricalPin} from './cloud-runtime/resolve-historical-pin.mjs';

export const NARROW_RUNTIME_OPERATION_BUDGET = Object.freeze(JSON.parse(fs.readFileSync(new URL('./narrow-runtime-operation-budget.json', import.meta.url), 'utf8')));
export const NARROW_RUNTIME_MINIMUM_RESERVE_SECONDS = NARROW_RUNTIME_OPERATION_BUDGET.helmTimeoutSeconds +
  NARROW_RUNTIME_OPERATION_BUDGET.rollbackTimeoutSeconds + NARROW_RUNTIME_OPERATION_BUDGET.readbackBudgetSeconds +
  NARROW_RUNTIME_OPERATION_BUDGET.closureReserveSeconds;
const owners = ['dashboardRuntimeActivation', 'currentApplicationImageReuse'];
const historical = ['reportsContainmentHold', 'ordinaryComponentReuse', 'identityComponentReuse', 'homeComponentReuse',
  'topologyAnalyticsComponentReuse', 'gatewayComponentReuse', 'reportsComponentReuse'];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (a, b, message) => assert.deepEqual(canonical(a), canonical(b), message);

export function assertNarrowRuntimeOperationBudget(selection, {atFirstEffect = false, iteration, now = Date.now()} = {}) {
  const present = owners.filter(owner => Object.hasOwn(selection, owner));
  if (present.length === 0) return null;
  assert(present.length === 1 && historical.every(owner => !Object.hasOwn(selection, owner)), 'Competing narrow/historical operation budgets refused');
  const owner = present[0], budget = selection[owner]?.operationBudget;
  assert(budget && typeof budget === 'object', 'Explicit narrow runtime operation lease required');
  const {attempt, executorCommit, issuedAtUtc, hardDeadlineUtc, ...policy} = budget;
  equal(policy, NARROW_RUNTIME_OPERATION_BUDGET, 'Narrow runtime exact thirty-minute upgrade/rollback policy changed');
  assert(iteration && /^stg133-20261010-[a-f0-9-]{36}$/.test(attempt ?? '') && attempt === iteration.attempt &&
    /^[a-f0-9]{40}$/.test(executorCommit ?? '') && executorCommit === iteration.executorCommit &&
    executorCommit === selection.sourceControl?.executorCommit, 'Narrow runtime attempt/executor binding changed');
  equal(budget, iteration[owner]?.operationBudget, 'Narrow runtime unsigned iteration lease changed');
  const issued = Date.parse(issuedAtUtc), deadline = Date.parse(hardDeadlineUtc);
  assert(Number.isFinite(issued) && Number.isFinite(deadline) && new Date(issued).toISOString() === issuedAtUtc &&
    new Date(deadline).toISOString() === hardDeadlineUtc && issued <= now && deadline > now && deadline > issued &&
    deadline - issued <= NARROW_RUNTIME_OPERATION_BUDGET.maximumLeaseSeconds * 1000, 'Narrow runtime finite lease invalid, expired or overlong');
  assert(selection.expiresAt === hardDeadlineUtc, 'Narrow runtime selection/lease deadline changed');
  if (atFirstEffect) assert(deadline - now >= NARROW_RUNTIME_MINIMUM_RESERVE_SECONDS * 1000,
    'Narrow runtime lacks actual upgrade, rollback, readback and closure reserve');
  return budget;
}

export function narrowRuntimeReserveForInput(input, readPin = readHistoricalPin, now = Date.now()) {
  const pin = input.issuanceInputs?.componentSelection;
  if (!pin) return 1890;
  const template = JSON.parse(readPin(pin)), selection = template.selectedImages;
  if (!owners.some(owner => Object.hasOwn(selection ?? {}, owner))) return 1890;
  const owner = owners.find(owner => Object.hasOwn(selection, owner));
  assert(template.rootReviewed === true && input.rootReviewed === true && selection.rootReviewed === true &&
    template.executorCommit === input.executorCommit && template.hardDeadlineUtc === input.hardDeadlineUtc &&
    template.lane === (owner === 'dashboardRuntimeActivation' ? 'dashboardConfig' : 'currentApplication5'), 'Narrow runtime input/template authority changed');
  equal(template.lease, input.lease, 'Narrow runtime original input lease changed');
  equal(selection[owner].operationBudget, input.lease, 'Narrow runtime descriptor/input lease changed');
  assertNarrowRuntimeOperationBudget(selection, {atFirstEffect: true, now,
    iteration: {attempt: input.lease.attempt, executorCommit: input.executorCommit, [owner]: selection[owner]}});
  return NARROW_RUNTIME_MINIMUM_RESERVE_SECONDS;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert(process.argv.length === 4 && process.argv[2] === '--minimum-reserve', 'Exact narrow runtime reserve arguments required');
    console.log(narrowRuntimeReserveForInput(JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))));
  } catch {console.error('NARROW_RUNTIME_LEASE_REFUSED'); process.exitCode = 1;}
}
