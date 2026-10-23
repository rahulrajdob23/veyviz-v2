'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dir=__dirname,original=path.join(dir,'summary-admission-real-analytics.cjs'),target=path.join(dir,'R15-R16-expanded-real-analytics.cjs'),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
let s=fs.readFileSync(original,'utf8');
function edit(before,after){assert.equal(s.split(before).length,2,'Expected exact one fixture anchor: '+before.slice(0,80));s=s.replace(before,after);}
edit('global.Date = class extends clock','global.Date = class Date extends clock');
edit("['summary-admission-real-analytics.cjs', 'SUMMARY-ADMISSION-PREPARED.md']","['R15-R16-expanded-real-analytics.cjs', 'R15-R16-expanded-preparation.json']");
edit('`summary-admission-real-analytics-${new clock()', '`R15-R16-expanded-real-analytics-${new clock()');
edit("for (const variant of ['accepted', 'prose-refused'])", "for (const variant of ['accepted', 'prose-refused', 'malformed-json', 'invented-fact', 'extra-prose', 'duplicate-facts', 'wrong-locale', 'timeout'])");
edit("res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: fault === 'accepted' ? JSON.stringify({ factIds: ids }) : 'English fabricated prose: 999999 incidents due to guards' } }] }));",`if(fault==='timeout'){ req.on('close',()=>{}); return; }
        const content={accepted:JSON.stringify({factIds:ids}),'prose-refused':'English fabricated prose: 999999 incidents due to guards','malformed-json':'{invalid','invented-fact':JSON.stringify({factIds:[ids[0],'fabricated-999999']}),'extra-prose':JSON.stringify({factIds:ids,explanation:'999999 incidents caused by guards; forecast999999'}),'duplicate-facts':JSON.stringify({factIds:[ids[0],ids[0]]}),'wrong-locale':JSON.stringify({factIds:['English fabricated999999','Wrong locale']})}[fault];
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{content}}]}));`);
edit('assert.equal(requests.length, 4);','assert.equal(requests.length, 16);');
edit('const record = extra => {',`const frozenPins=JSON.parse(fs.readFileSync(path.join(__dirname,'R15-R16-expanded-native-pins.json'),'utf8'));
  for(const p of frozenPins){assert.equal(sha(fs.readFileSync(p.source)),p.sourceHash,p.source);assert.equal(sha(fs.readFileSync(p.dist)),p.distHash,p.dist);assert(fs.statSync(p.dist).mtimeMs>=fs.statSync(p.source).mtimeMs,p.source+' stale dist');}
  const record = extra => {
    for(const p of frozenPins){assert.equal(sha(fs.readFileSync(p.source)),p.sourceHash,p.source);assert.equal(sha(fs.readFileSync(p.dist)),p.distHash,p.dist);}`);
edit('checks, requests, runs, hashes, fixturesRetained: true','checks, requests, runs, hashes, sourcePins:frozenPins, sourceHashesStable:true, fixturesRetained: true');
if(fs.existsSync(target))assert.equal(fs.readFileSync(target,'utf8'),s,'Existing new fixture changed');else fs.writeFileSync(target,s);
const base=path.resolve(dir,'..'),records=[...JSON.parse(fs.readFileSync(path.join(base,'owners/R05-profile-sync-aligned-source-pins.json'))).sourcePins,...JSON.parse(fs.readFileSync(path.join(base,'owners/R05-profile-sync-aligned-loaded-source-pins.json'))).rows];
for(const owner of ['analytics','topology','reports','alerts']){
 const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):e.name.endsWith('.ts')&&!e.name.endsWith('.spec.ts')?[path.join(dir,e.name)]:[]);
 for(const source of walk('services/'+owner+'/src')){const relative=path.relative('services/'+owner+'/src',source).replace(/\.ts$/,'.js');const dist=path.join('services',owner,'dist',owner==='reports'?'services/reports/src':'',relative);if(fs.existsSync(dist))records.push({source,dist});}
}
const pins=[...new Map(records.map(p=>[path.normalize(p.source),{source:p.source,dist:p.dist,sourceHash:hash(p.source),distHash:hash(p.dist)}])).values()];
fs.writeFileSync(path.join(dir,'R15-R16-expanded-native-pins.json'),JSON.stringify(pins,null,2)+'\n');
const preparation={capturedAt:new Date().toISOString(),original:path.relative(process.cwd(),original),originalSha256:hash(original),driver:path.relative(process.cwd(),target),driverSha256:hash(target),nativePins:pins.length,variants:['off','accepted','prose-refused','malformed-json','invented-fact','extra-prose','duplicate-facts','wrong-locale','timeout'],locales:['en','ar'],limits:['Synthetic initial camera/worker and capped loopback model only; actual native Reports freeze/fallback/readback/HTML and Analytics/Topology stores','Existing original source-label injection retained; clock class named Date solely for native BSON constructor semantics','No source/build/deployment/external-message edits']};
fs.writeFileSync(path.join(dir,'R15-R16-expanded-preparation.json'),JSON.stringify(preparation,null,2)+'\n');console.log(JSON.stringify({driver:preparation.driver,nativePins:pins.length,variants:preparation.variants.length,originalPreserved:hash(original)===preparation.originalSha256}));
