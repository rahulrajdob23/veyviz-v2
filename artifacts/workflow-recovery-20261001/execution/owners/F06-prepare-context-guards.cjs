'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=process.cwd(),dir=__dirname,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const original=JSON.parse(fs.readFileSync(path.join(dir,'F06-callback-context-after-approved-pairs.json'),'utf8'));
const requested={forensics:['persistence/forensics-db.service','services/forensics.store','domains/forensics/forensics.service','domains/forensics/forensics.controller','domains/forensics/forensics-owner.facade','http-rpc-exception.filter'],topology:['models/site.model','models/camera.model','domains/topology/topology.service','domains/topology/topology.controller','services/cameras.service','services/sites.service','http-rpc-exception.filter'],reports:['services/report-snapshots.service','models/report-run.model','services/report-site-facts']};
for(const[service,files]of Object.entries(requested))for(const file of files)require(path.join(root,'services',service,'dist',...(service==='reports'?['services/reports/src']:[]),file+'.js'));
const pairs={};for(const filename of Object.keys(require.cache)){
 const dist=path.relative(root,filename).replaceAll('\\','/');if(!/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(dist))continue;
 const source=dist.startsWith('services/reports/dist/services/reports/src/')?dist.replace('services/reports/dist/services/reports/src/','services/reports/src/').replace(/\.js$/,'.ts'):dist.replace('/dist/','/src/').replace(/\.js$/,'.ts'),absolute=path.join(root,source);if(!fs.existsSync(absolute))continue;
 assert(fs.statSync(filename).mtimeMs>=fs.statSync(absolute).mtimeMs,'stale:'+source);
 const value={sourceSha256:sha(fs.readFileSync(absolute)),dist,distSha256:sha(fs.readFileSync(filename))};if(original[source])assert.deepEqual(value,original[source],'previously frozen pair changed:'+source);pairs[source]=value;
}
fs.writeFileSync(path.join(dir,'F06-native-report-context-approved-pairs.json'),JSON.stringify(pairs,null,2)+'\n');
console.log(JSON.stringify({status:'prepared_source_preflight_only',originalIntersections:Object.keys(pairs).filter(p=>original[p]).length,loadedPairs:Object.keys(pairs).length,limits:'No owners, database, HTTP or browser was started. New Topology/Reports closure hashes are preparation custody, not runtime acceptance.'}));
