const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const source='services/forensics/src/services/forensics.store.ts';
assert.equal(sha(source),'9ce5c2656a7f35e9a5eb13865d58b4093d5fb2af2948c6a59f9543a1d0fa7815');
const changes=[];
function advance(rows){return rows.map(row=>{
  const next={...row,sourceHash:sha(row.source),distHash:sha(row.dist)};
  if(next.sourceHash!==row.sourceHash||next.distHash!==row.distHash){
    assert.equal(path.normalize(row.source),path.normalize(source),'unreviewed source/dist change');changes.push({source:row.source,from:row,to:next});
  }
  assert.ok(fs.statSync(row.dist).mtimeMs>=fs.statSync(row.source).mtimeMs,'stale '+row.dist); return next;
});}
const anchors=JSON.parse(fs.readFileSync(path.join(__dirname,'f04-current-source-pins.json')));
const loaded=JSON.parse(fs.readFileSync(path.join(__dirname,'f04-current-loaded-source-pins.json')));
anchors.sourcePins=advance(anchors.sourcePins); loaded.rows=advance(loaded.rows);
assert.equal(loaded.rows.length,153); assert.equal(changes.length,2);
loaded.reviewedBuild='Root focused store spec/native build exit0; exactly store task_id tie-breaker source/dist pair advanced';loaded.changes=changes;
const loadedFile=path.join(__dirname,'f04-current-order-after-loaded-source-pins.json');fs.writeFileSync(loadedFile,JSON.stringify(loaded,null,2));
anchors.reviewedAdvance=loaded.reviewedBuild;
anchors.supportPins[path.relative(process.cwd(),loadedFile)]=sha(loadedFile);
const anchorsFile=path.join(__dirname,'f04-current-order-after-source-pins.json');fs.writeFileSync(anchorsFile,JSON.stringify(anchors,null,2));
const before=fs.readFileSync(path.join(__dirname,'f04-current-native-journey.cjs'),'utf8');
const after=before.replaceAll('f04-current-native-','f04-current-order-after-native-').replaceAll('f04-current-source-pins.json','f04-current-order-after-source-pins.json').replaceAll('f04-current-loaded-source-pins.json','f04-current-order-after-loaded-source-pins.json');
const driver=path.join(__dirname,'f04-current-order-after-native-journey.cjs');fs.writeFileSync(driver,after);
console.log(JSON.stringify({changes,driverHash:sha(driver),anchorsHash:sha(anchorsFile),loadedHash:sha(loadedFile)}));
