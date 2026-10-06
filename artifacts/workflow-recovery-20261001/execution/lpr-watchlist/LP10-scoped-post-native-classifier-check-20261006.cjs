'use strict';
// Pure compiled classifier check. No identity, owner, listener or HTTP request is constructed.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..'), native = 'services/api-gateway/dist/auth/permissions.guard.js';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { PermissionsGuard } = require(path.join(root, native));
const cases = ['decision', 'visitor-log', 'authority-flag'].map(suffix => ({ method: 'POST', route: '/api/lpr/visit-sessions/session-a/' + suffix, expected: true }));
for (const [method, route] of [['POST', '/api/lpr/visit-sessions/session-a/decision/extra'], ['POST', '/api/lpr/visit-sessions/session-a/rebuild'], ['POST', '/api/lpr/recognitions'], ['POST', '/api/lpr/vehicle-policies'], ['POST', '/api/lpr/purposes'], ['PUT', '/api/lpr/visit-sessions/session-a/decision']]) cases.push({ method, route, expected: false });
const results = cases.map(row => ({ ...row, actual: PermissionsGuard.prototype.isScopeAwareRoute(row.route, row.method) }));
const receipt = { kind: 'LP10-pure-current-native-classifier-regression', at: new Date().toISOString(), sourceSHA256: sha(fs.readFileSync(path.join(root, 'services/api-gateway/src/auth/permissions.guard.ts'))), compiledSHA256: sha(fs.readFileSync(path.join(root, native))), results: results.map(row => ({ ...row, passed: row.actual === row.expected })), passed: results.every(row => row.actual === row.expected), authenticationFlows: 0, ownerReadsWrites: 0, nativeRuntimeQualification: false };
const file = path.join(__dirname, 'LP10-scoped-post-native-classifier-check-' + new Date().toISOString().replaceAll(':', '-') + '.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ artifact: path.relative(root, file), sha256: sha(fs.readFileSync(file)), passed: receipt.passed, failedRoutes: receipt.results.filter(row => !row.passed).map(row => row.route) })); if (!receipt.passed) process.exitCode = 1;
