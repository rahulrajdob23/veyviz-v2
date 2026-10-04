// Read-only LP08 schema/custody check. No native writes, servers, browser, or acceptance claim.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
require('reflect-metadata');
const root = process.cwd(), hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const selected = [
  ['lpr', 'domains/lpr-write.controller'], ['lpr', 'domains/lpr-read.controller'],
  ['lpr', 'domains/lpr-read.service'], ['lpr', 'domains/lpr-authority.service'],
  ['lpr', 'domains/lpr-recognition-materializer.service'], ['api-gateway', 'dto/lpr.dto'],
];
const direct = selected.map(([service, stem]) => {
  const source = path.join(root, 'services', service, 'src', stem + '.ts');
  const dist = path.join(root, 'services', service, 'dist', stem + '.js');
  assert.ok(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `Stale direct dist: ${source}`);
  require(dist);
  return { source: path.relative(root, source), dist: path.relative(root, dist), sourceHash: hash(source), distHash: hash(dist) };
});
const schema = require(path.join(root, 'services/api-gateway/dist/dto/lpr.dto.js')).LprVisitDecisionCreateSchema;
const arabic = 'تمت مراجعة دخول المركبة بحضور المشرف المسؤول. '.repeat(24).slice(0, 1000);
assert.equal(arabic.length, 1000);
assert.equal(schema.parse({ decision: 'authorized_once', approvalNote: '' }).approvalNote, '');
assert.equal(schema.parse({ decision: 'authorized_once', approvalNote: arabic }).approvalNote, arabic);
assert.equal(schema.safeParse({ decision: 'authorized_once', approvalNote: arabic + 'ا' }).success, false);
const page = path.join(root, 'apps/web/app/[locale]/lnpr/page.tsx');
assert.equal(hash(page), '728d397002d7d89c99f8b47d1c66a7a4397a2ad2b7bbe8895a944a150905bc74');
const graph = Object.keys(require.cache).filter(file => /[/\\](services|libs)[/\\].*[/\\]dist[/\\].*\.js$/.test(file)).sort().map(dist => {
  const source = dist.replace(/[/\\]dist[/\\]/, `${path.sep}src${path.sep}`).replace(/\.js$/, '.ts');
  return { dist: path.relative(root, dist), distHash: hash(dist), source: fs.existsSync(source) ? path.relative(root, source) : null,
    sourceHash: fs.existsSync(source) ? hash(source) : null,
    fresh: fs.existsSync(source) ? fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs : null };
});
assert.ok(graph.every(item => item.fresh !== false), 'Stale source/dist in loaded graph');
const receipt = { checkedAt: new Date().toISOString(), status: 'read-only-contract-preflight-passed', nativeProductWrites: 0,
  browserObservations: 0, fullFamilyAccepted: false, checks: ['Empty approvalNote schema accepted without text substitution',
    'Exact 1000-character Arabic approvalNote accepted', '1001-character approvalNote rejected', 'Frozen Web source hash matches',
    'Direct and loaded native source/dist graph freshness'], webSourceHash: hash(page), direct, graph,
  limitations: ['Schema acceptance and source custody are not native persistence or browser proof',
    'Historical decision absence and stale refresh behavior still need actual connected execution'] };
const output = path.join(__dirname, 'LP08-contract-preflight.json');
fs.writeFileSync(output, JSON.stringify(receipt, null, 2));
console.log(JSON.stringify({ status: receipt.status, graphModules: graph.length, nativeProductWrites: 0, receipt: output }));
