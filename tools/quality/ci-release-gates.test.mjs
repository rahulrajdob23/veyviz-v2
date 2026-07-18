import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSteps } from './ci-release-gates.mjs';

test('ci release gates include tenant-isolation static checks without requiring live cluster access', () => {
  const commandList = buildSteps({ mode: 'pr', runtime: false, hardeningProfile: 'local' })
    .map((step) => step.command)
    .join('\n');

  assert.match(commandList, /pnpm run check:tenant-isolation:static-gate/);
  assert.match(commandList, /pnpm run check:react-type-isolation/);
  assert.doesNotMatch(commandList, /check:tenant-isolation:live/);
  assert.doesNotMatch(commandList, /check:tenant-isolation:release-gate/);
  assert.doesNotMatch(commandList, /check:vendor-integration:readiness/);
});

test('release gates include vendor integration readiness', () => {
  const steps = buildSteps({ mode: 'release', runtime: false, hardeningProfile: 'prod' });
  const commandList = steps.map((step) => step.command).join('\n');

  assert.match(commandList, /pnpm run check:vendor-integration:strict-readiness-report/);
  assert.doesNotMatch(commandList, /pnpm run check:vendor-integration:readiness(?:\s|$)/);
  assert.ok(
    steps.findIndex((step) =>
      step.command.includes('check:vendor-integration:strict-readiness-report'),
    ) > steps.findIndex((step) => step.command.includes('check:billing-integration')),
  );
});
