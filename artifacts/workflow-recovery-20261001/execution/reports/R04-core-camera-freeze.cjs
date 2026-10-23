const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=process.cwd(),dir=__dirname,hash=p=>createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex');
const before=JSON.parse(fs.readFileSync(path.join(dir,'R04-CORE-CAMERA-SOURCE-BEFORE.json'))),oldFreeze=JSON.parse(fs.readFileSync(path.join(dir,'R04-CORE-SOURCE-FREEZE.json')));
const sources=before.sources.map(x=>{assert.equal(hash(x.backup),x.sha256);return {path:x.path,beforeSha256:x.sha256,before:x.backup,afterSha256:hash(x.path)};});
for(const x of oldFreeze.sources.filter(x=>!sources.some(y=>y.path===x.path))){assert.equal(hash(x.path),x.afterSha256);sources.push(x);}
for(const x of oldFreeze.frozen)assert.equal(hash(x.path),x.sha256);
const focused=['R04-core-camera-focused-lpr-first.log','R04-core-camera-focused-topology-first.log'].map(name=>{const p=path.relative(root,path.join(dir,name)),b=fs.readFileSync(p),s=b[0]===255?b.toString('utf16le'):b.toString();assert.match(s,/Test Suites: 3 passed, 3 total/);return {path:p,sha256:hash(p),exitCode:0,tests:Number(s.match(/Tests:\s+(\d+) passed/)[1])};});
const freeze={frozenAt:new Date().toISOString(),sources,frozen:oldFreeze.frozen,focused,totalFocused:focused.reduce((n,x)=>n+x.tests,0),nativeAfterDriver:{path:path.relative(root,path.join(dir,'R04-core-camera-after-native.cjs')),sha256:hash(path.relative(root,path.join(dir,'R04-core-camera-after-native.cjs')))},status:'source frozen; actual native after awaits root serial Topology and LPR builds'};
fs.writeFileSync(path.join(dir,'R04-CORE-CAMERA-SOURCE-FREEZE.json'),JSON.stringify(freeze,null,2)+'\n');
const pins=JSON.parse(fs.readFileSync(path.join(dir,'R04-core-native-reviewed-pins.json'))),advanced=[];
for(const p of ['services/lpr/src/domains/lpr-recognition-materializer.service.ts','services/topology/src/services/cameras.service.ts']){const x=before.sources.find(x=>x.path===p);assert.equal(pins[p],x.sha256);advanced.push({path:p,beforeSha256:pins[p],afterSha256:hash(p)});pins[p]=hash(p);}
for(const [p,h]of Object.entries(pins))assert.equal(hash(p),h);
fs.writeFileSync(path.join(dir,'R04-core-camera-after-reviewed-pins.json'),JSON.stringify(pins,null,2)+'\n');
fs.writeFileSync(path.join(dir,'R04-CORE-CAMERA-PIN-ADVANCEMENT.json'),JSON.stringify({advanced,allOtherDirectGuardsUnchanged:15},null,2)+'\n');
console.log(JSON.stringify(freeze));
