const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const before=JSON.parse(fs.readFileSync(path.join(__dirname,'F05-SOURCE-BEFORE.json')));
const entries=before.entries.map(item=>{
 const sourceSha256=sha(fs.readFileSync(item.file));
 const result={source:item.file,sourceSha256,sourceBeforeSha256:item.sha256,changed:sourceSha256!==item.sha256};
 if(item.dist){result.dist=item.dist;result.distSha256=sha(fs.readFileSync(item.dist));result.distBeforeSha256=item.distSha256;
  if(!item.file.endsWith('.spec.ts'))assert(fs.statSync(item.dist).mtimeMs>=fs.statSync(item.file).mtimeMs,'stale '+item.dist);
 }
 return result;
});
for(const source of ['services/forensics/src/domains/forensics/forensics-evidence.ts','services/forensics/src/domains/forensics/forensics-evidence.spec.ts']){
 const dist=source.replace('/src/','/dist/').replace(/\.ts$/,'.js');
 entries.push({source,sourceSha256:sha(fs.readFileSync(source)),newFile:true,
  ...(fs.existsSync(dist)?{dist,distSha256:sha(fs.readFileSync(dist))}:{})});
}
fs.writeFileSync(path.join(__dirname,'F05-REPAIR-FROZEN.json'),JSON.stringify({capturedAt:new Date().toISOString(),entries,
 qualification:'Exact bounded F05 repair and current compiled pairs, with before custody. Downstream runners must retain all other guards and enumerate any newly loaded modules; this is not blanket repinning or acceptance proof.'},null,2));
console.log(JSON.stringify({status:'frozen',changed:entries.filter(e=>e.changed).map(e=>e.source),new:entries.filter(e=>e.newFile).map(e=>e.source)}));
