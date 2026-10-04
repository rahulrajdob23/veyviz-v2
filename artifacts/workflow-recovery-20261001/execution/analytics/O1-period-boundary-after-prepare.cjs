// Fresh reviewed pair advancement only; never update an original manifest or receipt.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const dir=__dirname,root=process.cwd(),hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const before=path.join(dir,'O1-period-boundary-real-owner.cjs');assert.equal(hash(before),'5e3635eda66ef0c72e21caf8a8b4af59096c229da3e5f555bc9af6ad4ccbe62a');
const pins=JSON.parse(fs.readFileSync(path.join(dir,'O1-Dashboard-connected-source-pins.json')));
const approved={
 'services/api-gateway/src/api/analytics/analytics.service.ts':{before:'373e82fe158e7b8a739e14ed055c09111eeac5f814410aaf668cd394a84de702',after:'2e20ec4a7782234ff267e4cf42b49d8fe8c383da91e145ff222e9369d5083808'},
 'services/alerts/src/app.service.ts':{before:'adee9e4ac5b41dd3809c6a2695cd0ec94620701437fa020c90fb794c751e243c',after:'e525da84bef8f9e73c4d122cd2ef8d26aab89aedeb32cfb0b9c8991c561d2cd3'},
};
let advanced=0;for(const record of pins.pairs){const source=path.join(root,record.source),dist=path.join(root,record.dist);if(approved[record.source]){assert.equal(record.sourceSha256,approved[record.source].before);assert.equal(hash(source),approved[record.source].after);record.sourceSha256=hash(source);record.distSha256=hash(dist);advanced++;}else{assert.equal(hash(source),record.sourceSha256,'unreviewed source changed '+record.source);assert.equal(hash(dist),record.distSha256,'unreviewed dist changed '+record.dist);}assert(fs.statSync(dist).mtimeMs>=fs.statSync(source).mtimeMs,'stale '+record.dist);}assert.equal(advanced,2);pins.preparedAt=new Date().toISOString();pins.onlyApprovedAdvancements=approved;
fs.writeFileSync(path.join(dir,'O1-period-boundary-after-source-pins.json'),JSON.stringify(pins,null,2)+'\n',{flag:'wx'});
let code=fs.readFileSync(before,'utf8');code=code.replace('prefix=`O1-period-boundary-','prefix=`O1-period-boundary-after-').replace("'O1-Dashboard-connected-source-pins.json'","'O1-period-boundary-after-source-pins.json'").replace("require('./O1-period-boundary-support.cjs')","require('./O1-period-boundary-after-support.cjs')");fs.writeFileSync(path.join(dir,'O1-period-boundary-after-real-owner.cjs'),code,{flag:'wx'});
console.log(JSON.stringify({loadedPairs:pins.pairs.length,advanced,driverSha256:hash(path.join(dir,'O1-period-boundary-after-real-owner.cjs')),pinsSha256:hash(path.join(dir,'O1-period-boundary-after-source-pins.json'))}));
