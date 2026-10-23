const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const phase = process.argv[2];
if (!['before', 'before-native-models', 'after'].includes(phase)) throw new Error('Expected before or after');
const root = path.resolve(__dirname, '../../../..');
const alerts = path.join(root, 'services/alerts');
const fromAlerts = createRequire(path.join(alerts, 'package.json'));
const jestCli = path.join(path.dirname(fromAlerts.resolve('jest/package.json')), 'bin/jest.js');
const transform = { '^.+\\.(t|j)s$': ['ts-jest', {
  isolatedModules: true, tsconfig: path.join(alerts, 'tsconfig.json'),
}] };
const compiledRoot = 'E:/vw/veyviz-mobile-app-v2/services/alerts';
const modelNames = ['alert', 'delivery-attempt', 'delivery-job'];
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sourceSha = (file) => createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
const retainedModelMetadata = Object.fromEntries(modelNames.map(name => {
  const source = `src/models/${name}.model.ts`;
  if (sourceSha(path.join(alerts, source)) !== sourceSha(path.join(compiledRoot, source)))
    throw new Error(`Retained model source differs: ${source}`);
  return [name, { sourceSha256: sha(path.join(alerts, source)),
    retainedSourceSha256: sha(path.join(compiledRoot, source)),
    normalizedSourceSha256: sourceSha(path.join(alerts, source)),
    compiledSha256: sha(path.join(compiledRoot, `dist/models/${name}.model.js`)) }];
}));
const moduleNameMapper = { '^\\.{1,2}/models/(alert|delivery-attempt|delivery-job)\\.model$':
  `${compiledRoot}/dist/models/$1.model.js` };
const args = [jestCli, 'src/alert-idempotency.spec.ts', '--runInBand', '--transform', JSON.stringify(transform),
  '--moduleNameMapper', JSON.stringify(moduleNameMapper)];
const prefix = path.join(__dirname, `C04-ID-${phase}-20261005`);
const sources = ['services/alerts/src/app.service.ts', 'services/alerts/src/alert-idempotency.spec.ts'];
const sourceSha256 = Object.fromEntries(sources.map(file => [file, sha(path.join(root, file))]));
const fd = fs.openSync(`${prefix}.log`, 'w');
const startedAt = new Date().toISOString();
const result = spawnSync(process.execPath, args, {
  cwd: alerts, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=512' },
  stdio: ['ignore', fd, fd], windowsHide: true,
});
fs.closeSync(fd);
const output = fs.readFileSync(`${prefix}.log`, 'utf8');
const receipt = {
  phase, startedAt, finishedAt: new Date().toISOString(),
  command: { executable: process.execPath, args, cwd: alerts, NODE_OPTIONS: '--max-old-space-size=512' },
  sourceSha256, retainedModelMetadata, moduleNameMapper,
  exitCode: result.status, signal: result.signal, error: result.error?.message,
  logPath: `${prefix}.log`, logSha256: sha(`${prefix}.log`),
  summary: output.match(/Test Suites:[\s\S]*$/)?.[0],
  method: 'Existing Alerts regression suite; reuse passing R17 CLI-only isolated ts-jest and unchanged retained model metadata mapping. AppService and behavioral dependencies run from source; canonical package configuration preserved.',
  runtimeEffects: false, canonicalBuildExecuted: false, connectedWorkflowAcceptance: false,
};
fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ exitCode: result.status, summary: receipt.summary, receiptPath: `${prefix}.json` }));
process.exitCode = result.status === 0 ? 0 : 1;
