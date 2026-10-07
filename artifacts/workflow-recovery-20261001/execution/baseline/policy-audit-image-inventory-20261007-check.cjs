'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PIN = {
  inventorySha256: 'c8f3997d60a7bb96ec89ea95688b3ce094ae553060c30b3d2903a5e8c58c9720',
  manifestSha256: '9a09e40e15978aaf0c59d34a00ef531561f641fef105371e1c1b9fdd173c4a19',
  candidateDigest: 'ce6750a050e583b424d911a4870a5254e48b09bf1014df6494baed6dc4276dfd',
  originBuildId: '5b33a6d3-3abb-487d-8d57-d1784a259e9e',
};
const ROOTS = new Set(['/app/dist', '/app/node_modules/@veyviz/contracts/dist']);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const stop = reason => { process.stdout.write(JSON.stringify({ kind: 'policy-audit-image-inventory', refused: true, reason })); process.exitCode = 2; };

function parseRequest(bytes) {
  if (bytes.length > 65536) throw Error('request_too_large');
  const request = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  if (request.schemaVersion !== 1 || request.inventorySha256 !== PIN.inventorySha256 || request.candidateDigest !== PIN.candidateDigest || request.originBuildId !== PIN.originBuildId) throw Error('request_identity_or_inventory_pin_mismatch');
  if (!Array.isArray(request.files) || request.files.length !== 99) throw Error('expected_exactly_99_paths');
  const manifest = request.files.map(({ root, relative, sha256, kind }) => ({ root, relative, sha256, kind }));
  if (hash(Buffer.from(JSON.stringify(manifest))) !== PIN.manifestSha256) throw Error('expected_path_hash_manifest_mismatch');
  return request.files;
}

function resolveRoots(appPath = '/app', approvedRoots = ROOTS) {
  const appStat = fs.lstatSync(appPath);
  const appRoot = fs.realpathSync(appPath);
  if (appStat.isSymbolicLink() || !appStat.isDirectory() || appRoot !== appPath) throw Error('app_root_not_real_directory');
  const roots = new Map();
  for (const logicalRoot of approvedRoots) {
    let resolved;
    try { resolved = fs.realpathSync(logicalRoot); } catch (error) { if (error.code === 'ENOENT') { roots.set(logicalRoot, { resolved: null }); continue; } throw error; }
    const relative = path.relative(appRoot, resolved);
    if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw Error('image_root_outside_app');
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('image_root_not_directory');
    roots.set(logicalRoot, { resolved });
  }
  return { appRoot, roots };
}

function inspect(ref, context = resolveRoots()) {
  if (!context.roots.has(ref.root) || typeof ref.relative !== 'string' || !ref.relative || ref.relative.includes('\\') || ref.relative.includes('\0') || path.posix.isAbsolute(ref.relative)) throw Error('unsafe_or_unapproved_path');
  const parts = ref.relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw Error('unsafe_or_unapproved_path');
  if ((ref.kind === 'runtime-js') !== ref.relative.endsWith('.js') || !['runtime-js', 'declaration'].includes(ref.kind) || !/^[a-f0-9]{64}$/.test(ref.sha256)) throw Error('invalid_path_pin');
  const root = context.roots.get(ref.root).resolved;
  if (!root) return 'missing';
  let cursor = root;
  for (const part of parts.slice(0, -1)) {
    cursor = path.join(cursor, part);
    let stat;
    try { stat = fs.lstatSync(cursor); } catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('symlink_or_non_directory_in_path');
  }
  const target = path.join(cursor, parts.at(-1));
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw Error('path_escaped_image_root');
  let before;
  try { before = fs.lstatSync(target); } catch (error) { if (error.code === 'ENOENT') return 'missing'; throw error; }
  if (before.isSymbolicLink() || !before.isFile()) throw Error('target_not_regular_file');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const after = fs.fstatSync(fd);
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino) throw Error('target_changed_during_read');
    return hash(fs.readFileSync(fd)) === ref.sha256 ? 'match' : 'wrongHash';
  } finally { fs.closeSync(fd); }
}

function run() {
  const input = [];
  let size = 0;
  let refused = false;
  process.stdin.on('data', chunk => { size += chunk.length; if (size > 65536) { refused = true; stop('request_too_large'); process.stdin.destroy(); } else input.push(chunk); });
  process.stdin.on('end', () => {
    if (refused) return;
    try {
      const files = parseRequest(Buffer.concat(input));
      const context = resolveRoots();
      const result = Object.fromEntries(['runtime-js', 'declaration'].map(kind => {
        const refs = files.filter(file => file.kind === kind);
        const status = { expected: refs.length, matched: 0, missing: [], wrongHash: [] };
        for (const ref of refs) {
          const found = inspect(ref, context);
          if (found === 'match') status.matched++;
          else status[found].push(`${ref.root}${ref.relative ? `/${ref.relative}` : ''}`);
        }
        return [kind === 'runtime-js' ? 'runtimeJavaScript' : 'nonRuntimeDeclarations', status];
      }));
      const mismatch = Object.values(result).some(group => group.missing.length || group.wrongHash.length);
      process.stdout.write(JSON.stringify({ kind: 'policy-audit-image-inventory', requestValid: true, candidateDigest: PIN.candidateDigest, originBuildId: PIN.originBuildId, inventorySha256: PIN.inventorySha256, resolvedRoots: Object.fromEntries(Array.from(context.roots, ([logical, state]) => [logical, state.resolved])), runtimeJavaScript: result.runtimeJavaScript, nonRuntimeDeclarations: result.nonRuntimeDeclarations, allRuntimeJavaScriptMatch: result.runtimeJavaScript.matched === result.runtimeJavaScript.expected && !result.runtimeJavaScript.missing.length && !result.runtimeJavaScript.wrongHash.length, all99InventoryPathsMatch: !mismatch, executionAuthorized: false, connectedRpcProof: false, releaseAdmitted: false }));
      if (mismatch) process.exitCode = 1;
    } catch (error) { stop(String(error.message).split('\n')[0].slice(0, 120)); }
  });
}

module.exports = { inspect, resolveRoots };
if (require.main === module) run();
