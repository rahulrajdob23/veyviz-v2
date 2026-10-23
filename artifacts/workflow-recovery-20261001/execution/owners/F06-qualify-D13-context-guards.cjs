'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=process.cwd(),dir=__dirname,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const filename=path.join(dir,'F06-native-report-context-approved-pairs.json');
const before=fs.readFileSync(filename),pairs=JSON.parse(before);
const backup=path.join(dir,'F06-native-report-context-approved-pairs-before-D13.json');
if(fs.existsSync(backup))assert.deepEqual(fs.readFileSync(backup),before);else fs.writeFileSync(backup,before);
const changes=[];
for(const name of ['D13-root-source-frozen.json','D13-criteria-root-source-frozen.json']){
 const freeze=JSON.parse(fs.readFileSync(path.join(dir,'../drawing',name),'utf8'));
 for(const row of freeze.rows.filter(row=>row.dist)){
  assert(pairs[row.path],'reviewed pair is not loaded:'+row.path);
  assert.equal(pairs[row.path].sourceSha256,row.beforeSha256,'before custody mismatch:'+row.path);
  const source=path.join(root,row.path),dist=path.join(root,row.dist);
  assert.equal(sha(fs.readFileSync(source)),row.afterSha256);assert.equal(sha(fs.readFileSync(dist)),row.distSha256);
  assert(fs.statSync(dist).mtimeMs>=fs.statSync(source).mtimeMs,'stale:'+row.path);
  changes.push({source:row.path,before:pairs[row.path],after:{sourceSha256:row.afterSha256,dist:row.dist,distSha256:row.distSha256}});
  pairs[row.path]=changes.at(-1).after;
 }
}
assert.equal(changes.length,3);
for(const[source,pair]of Object.entries(pairs)){
 assert.equal(sha(fs.readFileSync(path.join(root,source))),pair.sourceSha256,'unreviewed source:'+source);
 assert.equal(sha(fs.readFileSync(path.join(root,pair.dist))),pair.distSha256,'unreviewed dist:'+pair.dist);
 assert(fs.statSync(path.join(root,pair.dist)).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,'stale:'+source);
}
const output=JSON.stringify(pairs,null,2)+'\n';fs.writeFileSync(filename,output);
const receipt={capturedAt:new Date().toISOString(),status:'prepared_not_executed',pairs:Object.keys(pairs).length,changedPairs:changes,unchangedPairs:Object.keys(pairs).length-changes.length,beforeManifestSha256:sha(before),afterManifestSha256:sha(output),limits:'Only approved D13 pair qualification; no native owner, database, HTTP or browser was started.'};
fs.writeFileSync(path.join(dir,'F06-D13-context-guard-qualification.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({status:receipt.status,pairs:receipt.pairs,changedPairs:changes.map(row=>row.source),afterManifestSha256:receipt.afterManifestSha256}));
