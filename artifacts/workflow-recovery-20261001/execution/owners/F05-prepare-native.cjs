'use strict';const fs=require('node:fs'),assert=require('node:assert/strict');const dir='artifacts/workflow-recovery-20261001/execution/owners/',source=dir+'forensics-real-pg-journey.cjs',out=dir+'F05-scope-evidence-native.cjs';assert(!fs.existsSync(out));let s=fs.readFileSync(source,'utf8');s=s.replaceAll('forensics-real-pg-journey','F05-scope-evidence-native');
const marker="    await models.iam_principal_bindings.deleteOne({ tenantId: 'tenant-a', id: 'binding-a' });";assert(s.includes(marker));s=s.replace(marker,`    // NEW F05: actual queued job, native callback persistence and current human authorization.
    const scopeProbe = await start(['person-a']);
    const scopeTaskId = scopeProbe.data.tasks[0].taskId;
    const privateEvidenceUrl = origin + '/face.jpg';
    await rpc('forensics.callbacks.ingest', { searchId: scopeProbe.data.id, taskId: scopeTaskId, status: 'running', results: [{ externalId: 'F05-owned-evidence', personId: 'person-a', cameraId: 'resource-a', zoneId: 'zone-a', siteId: 'site-a', capturedAt: '2026-10-02T00:00:02.000Z', frameUrl: privateEvidenceUrl, confidence: .93 }] }, { sub: 'controlled-worker-client', type: 'client' });
    const scopeBeforeRevoke = await rpc('forensics.searches.get', undefined, {}, { searchId: scopeProbe.data.id });
    assert.equal(scopeBeforeRevoke.data.items.length, 1);
    assert.equal(scopeBeforeRevoke.data.status, 'running');
    const cachedFrameUrl = scopeBeforeRevoke.data.items[0].frameUrl;
    const readCachedMedia = url => new Promise((resolve, reject) => { const request = https.get(url, { ca: material.ca, rejectUnauthorized: true }, response => { const parts=[];response.on('data', p=>parts.push(p));response.on('end',()=>resolve({status:response.statusCode,bytes:Buffer.concat(parts).length})); });request.on('error',reject);request.setTimeout(5000,()=>request.destroy(new Error('F05 media deadline'))); });
    const mediaBeforeRevoke = await readCachedMedia(cachedFrameUrl);
    ${marker.trim()}
    let revokedMidRunStatus;
    try { await rpc('forensics.searches.get', undefined, {}, {searchId:scopeProbe.data.id}); } catch (e) { revokedMidRunStatus=e.statusCode??e.status; }
    assert.equal(revokedMidRunStatus,404);
    const mediaAfterRevoke = await readCachedMedia(cachedFrameUrl);
    const scopeStored = await restartedStore.getSearch('tenant-a',scopeProbe.data.id);
    const f05 = { capturedAt:new Date().toISOString(), status:mediaAfterRevoke.status===200?'failed':'passed', oracle:'Human evidence access must recheck current owner scope through authenticated product proxy after permission revocation', searchId:scopeProbe.data.id, taskId:scopeTaskId, searchStatus:scopeStored.status, nativePublicFrameUrlIsExternal:cachedFrameUrl===privateEvidenceUrl, nativePublicReadAfterMidRunRevocation:revokedMidRunStatus, cachedMediaBefore:mediaBeforeRevoke, cachedMediaAfterRevocation:mediaAfterRevoke, actualPersistedResults:scopeStored.results.length, inputLimits:'Trusted synthetic principal/callback and controlled TLS external evidence storage. Real native IAM/Topology/Forensics owner, callback validation and PG persistence. No staging mutation, OIDC, inference or external messaging claim.' };
    fs.writeFileSync(path.join(__dirname,'F05-evidence-revocation-baseline-'+stageRunId+'.json'),JSON.stringify(f05,null,2));
    checks.push('F05 actual mid-run job read revoked404; cached evidence access independently recorded, no acceptance promotion');`);
fs.writeFileSync(out,s);console.log('Prepared NEW F05 native owner/PG reproduction; original journey untouched.');
