'use strict';
// Proposal only: product files are read and never written. Root applies after the current graph closes.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), { execFileSync } = require('node:child_process'), { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..'), sha = bytes => createHash('sha256').update(bytes).digest('hex');
function propose() {
  const sourcePath = 'services/api-gateway/src/auth/permissions.guard.ts', specPath = 'services/api-gateway/src/auth/permissions.guard.spec.ts', sourceBefore = fs.readFileSync(path.join(root, sourcePath), 'utf8'), specBefore = fs.readFileSync(path.join(root, specPath), 'utf8');
  assert(!sourceBefore.includes('(?:decision|visitor-log|authority-flag)')); const postMarker = "path === '/api/ws/ticket' ||", sourceAfter = sourceBefore.replace(postMarker, postMarker + "\n        /^\\/api\\/lpr\\/visit-sessions\\/[^/]+\\/(?:decision|visitor-log|authority-flag)$/.test(path) ||"); assert.notEqual(sourceAfter, sourceBefore);
  let specAfter = specBefore; for (const suffix of ['visitor-log', 'authority-flag', 'decision']) { const before = "['POST', '/api/lpr/visit-sessions/session-a/" + suffix + "', false]"; assert(specAfter.includes(before)); specAfter = specAfter.replace(before, before.replace('false]', 'true]')); }
  specAfter = specAfter.replace('limits LPR scoped fallback to the five native camera-filtered GETs', 'limits LPR scoped fallback to native camera-filtered visit routes');
  const marker = "  it.each(['siteId', 'zoneId', 'cameraId'])('does not widen LPR explicit";
  const regression = `  it('admits scoped LPR visit writes only with the required action and no unresolved selector', async () => {
    for (const [suffix, permission] of [
      ['decision', 'lpr.visits.annotate'],
      ['visitor-log', 'lpr.visits.annotate'],
      ['authority-flag', 'lpr.authorities.notify'],
    ]) {
      const { guard, resolver } = createGuard([permission]);
      const request = { user: baseUser({ roles: ['admin'] }), method: 'POST', url: '/api/lpr/visit-sessions/session-a/' + suffix, ip: '127.0.0.1' };
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(true);
      await expect(guard.canActivate(createHttpContext(request))).resolves.toBe(true);
      expect(resolver.hasAnyScopedPermission).toHaveBeenCalledWith('demo', 'user', 'user-sub', [permission], '127.0.0.1', expect.any(String));
      jest.mocked(resolver.hasAnyScopedPermission).mockResolvedValue(false);
      await expect(guard.canActivate(createHttpContext(request))).rejects.toBeInstanceOf(ForbiddenException);
      for (const field of ['siteId', 'zoneId', 'cameraId']) {
        jest.mocked(resolver.hasAnyScopedPermission).mockClear().mockResolvedValue(true);
        await expect(guard.canActivate(createHttpContext({ ...request, body: { [field]: 'unassigned' } }))).rejects.toBeInstanceOf(ForbiddenException);
        expect(resolver.hasAnyScopedPermission).not.toHaveBeenCalled();
      }
    }
  });

`;
  assert(specAfter.includes(marker)); specAfter = specAfter.replace(marker, regression + marker);
  const changes = [[sourcePath, sourceBefore, sourceAfter, 'guard'], [specPath, specBefore, specAfter, 'spec']], deltas = [], pins = {};
  for (const [file, before, after, suffix] of changes) {
    const beforeFile = path.join(__dirname, 'LP10-scoped-post-' + suffix + '-preimage-20261006-02.ts'), afterFile = path.join(__dirname, 'LP10-scoped-post-' + suffix + '-proposal-20261006-02.ts'); fs.writeFileSync(beforeFile, before, { flag: 'wx' }); fs.writeFileSync(afterFile, after, { flag: 'wx' });
    let diff; try { diff = execFileSync('git', ['diff', '--no-index', '--no-ext-diff', '--', beforeFile, afterFile], { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { assert.equal(error.status, 1); diff = error.stdout; }
    const lines = diff.split('\n'); lines[0] = 'diff --git a/' + file + ' b/' + file; for (let i = 0; i < lines.length; i++) { if (lines[i].startsWith('--- ')) lines[i] = '--- a/' + file; if (lines[i].startsWith('+++ ')) lines[i] = '+++ b/' + file; } deltas.push(lines.join('\n')); pins[file] = { before: sha(before), proposedAfter: sha(after) }; assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), before);
  }
  const patch = path.join(__dirname, 'LP10-scoped-native-visit-post-proposed-20261006-02.patch'); fs.writeFileSync(patch, deltas.join('\n'), { flag: 'wx' }); execFileSync('git', ['apply', '--check', patch], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const routingSource = fs.readFileSync(path.join(root, 'services/api-gateway/src/api/lpr/lpr-authority-routing.service.ts'), 'utf8'), ownerSource = fs.readFileSync(path.join(root, 'services/lpr/src/domains/lpr-authority.service.ts'), 'utf8'); const calls = [...routingSource.matchAll(/return this\.sendScopedNative\(\s*API_GATEWAY_INTERNAL_COMMANDS\.nativeLpr\.([a-zA-Z]+),\s*'([^']+)'/g)].map(match => ({ command: match[1], permission: match[2] })); assert.equal(calls.length, 5); for (const name of ['appendVisitorLog', 'recordVisitDecision', 'flagVisitToAuthorities']) assert(new RegExp('async ' + name + '\\([^]*?await this.loadSession\\(payload\\)').test(ownerSource));
  const receipt = { kind: 'LP10-unapplied-native-scoped-visit-POST-patch', at: new Date().toISOString(), proposalOnly: true, productSourceApplied: false, buildPerformed: false, nativeRuntimeProofClaimed: false, patch: { path: path.relative(root, patch), sha256: sha(fs.readFileSync(patch)), gitApplyCheckExit: 0 }, pins, tracedEverySendScopedNativeCaller: calls, nativeThreeWritesBeforeFirstMutation: ['appendVisitorLog', 'recordVisitDecision', 'flagVisitToAuthorities'].map(name => ({ method: name, loadSessionFirst: true })), authorityFilter: 'LprAuthorityRouting.sendScopedNative resolves actual principal allowedCameraIds; native LPR loadSession queries tenantId+visit id+allowed-camera filter before writes', exactPostRegex: '^/api/lpr/visit-sessions/[^/]+/(?:decision|visitor-log|authority-flag)$', tenantWidePoliciesSettingsPurposesRecognitionsRebuildUnchanged: true, explicitSiteZoneCameraSelectorsNeverUseFallback: true, testsProposed: { existingRouteTableRowsChanged: 3, oneRequiredPermissionAdmissionRegression: true, removedGrantRejected: true, unresolvedExplicitSelectorsRejected: true, existingFalseRoutesPreserved: true, sourceNotAppliedSoTestsNotPassedYet: true }, standingGrantExpanded: false, authFlows: 0, listeners: 0, ownerWrites: 0, D21FrozenCandidateChanged: false };
  const receiptFile = path.join(__dirname, 'LP10-scoped-post-patch-review-20261006-02.json'); fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); return { artifact: path.relative(root, receiptFile), sha256: sha(fs.readFileSync(receiptFile)), patch: receipt.patch, productSourceApplied: false };
}
if (require.main === module) console.log(JSON.stringify(propose()));
module.exports = { propose };
