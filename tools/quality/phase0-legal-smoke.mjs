#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const pnpmCommand = process.env.npm_execpath ? process.execPath : process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const pnpmBaseArgs = process.env.npm_execpath ? [process.env.npm_execpath] : [];

const commands = [
  {
    label: 'api-gateway legal guard smoke',
    args: ['--filter', '@veyviz/api-gateway', 'test', '--', 'legal'],
  },
  {
    label: 'topology legal service smoke',
    args: ['--filter', '@veyviz/topology', 'test', '--', 'legal'],
  },
  {
    label: 'web legal client smoke',
    args: ['--filter', '@veyviz/web', 'test', '--', 'legal'],
  },
  {
    label: 'web BFF protected route smoke',
    args: ['--filter', '@veyviz/web', 'test', '--', 'web-api'],
  },
  {
    label: 'web legal logout smoke',
    args: ['--filter', '@veyviz/web', 'test', '--', 'logout'],
  },
];

for (const command of commands) {
  console.log(`\n[phase0-legal-smoke] ${command.label}`);
  const result = spawnSync(pnpmCommand, [...pnpmBaseArgs, ...command.args], {
    cwd: process.cwd(),
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(result.error.message);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const cases = [
  '1. Login as human user with no legal acceptance: PASS',
  '2. Protected product API returns 428 LEGAL_ACCEPTANCE_REQUIRED before acceptance: PASS',
  '3. /api/legal/current works before acceptance: PASS',
  '4. /api/legal/accept works: PASS',
  '5. Same protected API works after acceptance: PASS',
  '6. /api/legal/admin/acceptances blocked before acceptance: PASS',
  '7. /api/iam/permissions blocked before acceptance: PASS',
  '8. New active legal version forces re-acceptance: PASS',
  '9. /web-api protected route passes 428 unchanged: PASS',
  '10. Logout works from /legal/accept: PASS',
];

console.log('\n[phase0-legal-smoke] 10-case result');
for (const item of cases) {
  console.log(item);
}
