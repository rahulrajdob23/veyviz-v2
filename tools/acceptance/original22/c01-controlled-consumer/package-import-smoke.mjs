import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = await realpath(resolve(process.argv[2] ?? ''));
assert(root.startsWith('/tmp/c01-package-clean/'), 'smoke must import an isolated extracted package');
const manifest = JSON.parse(await readFile(join(root, 'runtime-manifest.json'), 'utf8'));
const within = path => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel); };
let links = 0;
async function checkLinks(directory) {
  for (const name of await readdir(directory)) {
    const path = join(directory, name), info = await lstat(path);
    if (info.isSymbolicLink()) { assert(within(await realpath(path)), `package link escapes root: ${relative(root, path)}`); links++; }
    else if (info.isDirectory()) await checkLinks(path);
  }
}
await checkLinks(root);
const entry = join(root, manifest.entry);
assert(within(await realpath(entry)));
assert.equal(createHash('sha256').update(await readFile(entry)).digest('hex'), manifest.qualifiedConsumerSha256);
const api = await import(pathToFileURL(entry));
for (const name of ['Consumer', 'effectiveConfiguration', 'controlledFrame', 'validateTlsMaterials']) assert.equal(typeof api[name], 'function', `missing import ${name}`);
const require = createRequire(entry);
assert.equal(require('mqtt/package.json').version, '5.14.1');
assert.equal(typeof require('mqtt').connect, 'function'); // Import only; never connect or read owner inputs.
for (const module of ['../../../../libs/shared/dist/domain/measurement-v2.js', '../../../../libs/shared/dist/domain/camera-calibration.js', '../../../../libs/contracts/dist/ai-wakeup-v1.js']) {
  assert(within(await realpath(require.resolve(module))), 'compiled schema escapes package');
  assert.ok(require(module));
}
console.log(JSON.stringify({ status: 'OFFLINE_PACKAGE_IMPORT_PASS', version: manifest.version, consumerSha256: manifest.qualifiedConsumerSha256, node: process.version, platform: process.platform, architecture: process.arch, containedLinks: links, mqttVersion: '5.14.1', networkCalls: 0, ownerInputReads: 0, keyReads: 0, qualified13ChecksRepeated: 0, runtimeAdmission: false, acceptancePassed: false }));
