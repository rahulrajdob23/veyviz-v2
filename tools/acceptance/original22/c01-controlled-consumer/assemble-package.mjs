import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, symlink, writeFile, lstat, realpath, unlink } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] ?? '');
assert(root.startsWith('/tmp/c01-package-build/'), 'package assembly must use isolated Cloud output');
const source = dirname(fileURLToPath(import.meta.url));
const entry = 'tools/acceptance/original22/c01-controlled-consumer/consumer.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const qualifiedConsumerSha = '8bc85a937f1b6fb290ce368ee00185e65703378943beea0df74af16ad261f0c6';
assert.equal(sha(await readFile(join(source, 'consumer.mjs'))), qualifiedConsumerSha, 'consumer differs from qualified94ce source');
const selfAlias = join(root, 'node_modules/.pnpm/node_modules/@veyviz/c01-controlled-consumer');
assert((await lstat(selfAlias)).isSymbolicLink(), 'expected exact pnpm self-workspace alias');
assert.equal(await realpath(selfAlias), await realpath(source), 'pnpm self-alias must target the qualified source workspace');
const selfTarget = relative(dirname(selfAlias), root);
assert(selfTarget && !isAbsolute(selfTarget), 'self-alias target must remain portable and relative');
await unlink(selfAlias);
await symlink(selfTarget, selfAlias, 'dir');
await mkdir(dirname(join(root, entry)), { recursive: true });
for (const name of ['consumer.mjs', 'PREPARED-ONLY.md']) {
  await copyFile(join(source, name), join(root, dirname(entry), name));
  await rm(join(root, name));
}
await mkdir(join(root, 'libs'));
// Preserve the qualified consumer's relative schema paths using pnpm's portable deployed packages.
for (const name of ['shared', 'contracts']) await symlink(`../node_modules/@veyviz/${name}`, join(root, 'libs', name), 'dir');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
assert.equal(pkg.version, '0.1.0-c01.94ce5cb5');
const provenance = JSON.parse(await readFile('/workspace/c01-package-source-gate.json', 'utf8'));
const manifest = {
  schema: 'veyviz.c01-controlled-consumer-package.v1',
  packageName: pkg.name,
  version: pkg.version,
  entry,
  qualifiedConsumerSha256: qualifiedConsumerSha,
  reusedQualification: {
    buildId: '94ce5cb5-bbf3-4682-8c5c-557290016df2',
    configSha256: '1354efad3cffae3d7fb2feb6709bee6da53eb78239086cb715ea08f932d80098',
    qualifiedTestSha256: '79bcc8748e1728a27f840231bc437e24f402e2898c4b49814dd7cae66d677956',
    safeLogSha256: 'fd2969403835fdaa1b3ce6e3ee8974e36bdce71b2de1efdbcf74103d75b97f53',
    passedChecks: 13,
    repeatedChecks: 0,
  },
  source: provenance,
  portableClosure: 'pnpm@9.12.3 deploy --prod; existing mqtt/shared/contracts dependencies only',
  derivedLockfileSha256: sha(await readFile('/workspace/pnpm-lock.yaml')),
  builtWith: { node: process.version, platform: process.platform, architecture: process.arch },
  requiredRuntime: {
    platform: 'linux',
    node: '>=20.10.0',
    filesystem: 'POSIX private directory, atomic rename and directory fsync',
    hostCompatibilityConfirmed: false,
    architecture: 'Verify actual host and any packaged dependency compatibility before install; build architecture is not host proof',
  },
  launch: `node ${entry} OWNER-MANIFEST STATE-PATH [CONTROLLED-POSITIONS]`,
  admission: { approved: false, installPerformed: false, ownerEpochRequired: true, separateDeviceAndServiceClientCustodyRequired: true },
  remainingPrerequisites: [
    'Actual N100 Linux/Node/architecture compatibility and physical connector identity/custody proof',
    'Owner-confirmed current epoch, exact MQTT client/topic and separate service-client/device TLS inputs',
    'All original C01 camera mappings, scoped measurement IAM, ai_jobs purpose and AI assignment remain absent/ungranted',
    'Private single-process state directory and explicit controlled sample identity/time/sequence',
    'Original live MQTT/apply/ACK/O1/business/media/owner proofs; media/readiness remain outside this package',
  ],
  acceptancePassed: false,
};
await writeFile(join(root, 'runtime-manifest.json'), JSON.stringify(manifest, null, 2));
