import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] || process.cwd());
const require = createRequire(path.join(process.cwd(), 'package.json'));
const ts = require('typescript');
const screenPath = path.join(root, 'apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx');
const source = ts.createSourceFile(screenPath, fs.readFileSync(screenPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let retry;
function visit(node) {
  if (ts.isJsxAttribute(node) && node.name.getText(source) === 'onRetry') {
    assert.equal(retry, undefined, 'exactly one recording retry handler');
    retry = node.initializer.expression.getText(source);
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(retry, 'recording retry handler exists');
const { loadServiceModule } = await import(pathToFileURL(path.join(process.cwd(), 'apps/mobile/src/services/mobileMediaTestLoader.mjs')));
const runtimePath = 'apps/mobile/src/services/mobileRecordingPlaybackRuntime.ts';
assert.equal(
  fs.readFileSync(path.join(root, runtimePath), 'utf8').replace(/\r\n/g, '\n'),
  fs.readFileSync(path.join(process.cwd(), runtimePath), 'utf8').replace(/\r\n/g, '\n'),
  'checked real runtime must match review source apart from line endings',
);
const { ExpoRecordingPlaybackRuntime } = loadServiceModule('mobileRecordingPlaybackRuntime.ts');
const sources = [];
const runtime = new ExpoRecordingPlaybackRuntime({
  apiBaseUrl: 'https://staging.veyviz.com',
  onSource: value => sources.push(value),
});
const services = { session: { accessToken: '', tenantId: 'gated-community' } };
const recordingId = 'workflow-owner-20261002-fde507d6-recording';
const initial = await runtime.startPlayback({ session: services.session, recordingId });
assert.equal(initial.ok, false);
let errorMessage = initial.error.message;
const compiled = ts.transpileModule(`module.exports = ${retry};`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module = { exports: undefined };
vm.runInNewContext(compiled, {
  module, runtime, services, recordingId,
  setErrorMessage: value => { errorMessage = value; },
});
await module.exports();
await Promise.resolve();
assert.equal(sources.at(-1), undefined, 'failed session cannot expose a playback source');
assert.equal(errorMessage, initial.error.message, 'retry must retain returned failure instead of leaving loading state');
console.log(JSON.stringify({ passed: true, source: screenPath, realPlaybackRuntime: true, componentOnly: true, networkRequests: 0, browsers: 0, sessionsCreated: 0, acceptanceClosed: false }));
