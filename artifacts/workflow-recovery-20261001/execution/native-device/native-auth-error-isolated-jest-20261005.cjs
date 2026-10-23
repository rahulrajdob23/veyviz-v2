const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const gateway = path.join(root, 'services/api-gateway');
const fromGateway = createRequire(path.join(gateway, 'package.json'));
const jestPackage = fromGateway.resolve('jest/package.json');
const jestCli = path.join(path.dirname(jestPackage), 'bin/jest.js');
const transform = {
  '^.+\\.(t|j)s$': ['ts-jest', {
    isolatedModules: true,
    tsconfig: path.join(gateway, 'tsconfig.json'),
  }],
};
const args = [jestCli, 'src/api/mobile/mobile-auth.service.spec.ts', '--runInBand',
  '--transform', JSON.stringify(transform)];
const log = path.join(__dirname, 'native-auth-error-isolated-jest-20261005.log');
const logFd = fs.openSync(log, 'w');
const startedAt = new Date().toISOString();
const result = spawnSync(process.execPath, args, {
  cwd: gateway,
  env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=512' },
  stdio: ['ignore', logFd, logFd],
  windowsHide: true,
});
fs.closeSync(logFd);
const output = fs.readFileSync(log, 'utf8');
const receipt = {
  startedAt,
  finishedAt: new Date().toISOString(),
  command: { executable: process.execPath, args, cwd: gateway,
    NODE_OPTIONS: '--max-old-space-size=512' },
  exitCode: result.status,
  signal: result.signal,
  error: result.error?.message,
  purpose: 'Existing focused behavioral verification using installed Jest CLI; no pretest builds.',
  canonicalPackageConfigPreserved: true,
  cliOnlyOverride: transform,
  compilerOptions: 'Existing gateway tsconfig and its base preserved, including decorator metadata.',
  logPath: log,
  logSha256: createHash('sha256').update(fs.readFileSync(log)).digest('hex'),
  summary: output.match(/Test Suites:[\s\S]*$/)?.[0],
  canonicalTypecheckAndBuild: 'pending root memory admission',
  priorOomLog: 'native-auth-error-jest-20261005.log',
  productConfigEdited: false,
  buildExecuted: false,
  runtimeEffects: false,
  nativeAcceptance: false,
};
const receiptPath = path.join(__dirname, 'native-auth-error-isolated-jest-20261005.json');
fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ exitCode: result.status, summary: receipt.summary, receiptPath }));
process.exitCode = result.status === 0 ? 0 : 1;
