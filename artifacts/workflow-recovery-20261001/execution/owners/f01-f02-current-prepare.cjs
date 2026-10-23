const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const approved='services/watchlist/src/services/storage.service.ts';
let advances=0;
const loaded=JSON.parse(fs.readFileSync(path.join(__dirname,'f04-current-order-after-loaded-source-pins.json')));
for(const row of loaded.rows){
  const current={sourceHash:sha(row.source),distHash:sha(row.dist)};
  if(current.sourceHash!==row.sourceHash||current.distHash!==row.distHash){
    assert.equal(path.normalize(row.source),path.normalize(approved));
    assert.equal(current.sourceHash,'48d6ee410b50e80915b76028b53107372e49fd3764a9daf930fc5273816928e9');
    assert.equal(current.distHash,'06937f6f3d38e05c4933e2b48e8b8ab93bf82aeb31ab678778a5b978342d9880');
    Object.assign(row,current);advances++;
  }
  assert.ok(fs.statSync(row.dist).mtimeMs>=fs.statSync(row.source).mtimeMs);
}
assert.equal(advances,1);loaded.reviewedBuild='Only root-reviewed missing-object WatchlistStorage source/dist pair advanced after native21/SDK3 proof';
const loadedFile=path.join(__dirname,'f01-f02-current-loaded-source-pins.json');fs.writeFileSync(loadedFile,JSON.stringify(loaded,null,2));
const anchors=JSON.parse(fs.readFileSync(path.join(__dirname,'f04-current-order-after-source-pins.json')));
for(const row of anchors.sourcePins){assert.equal(sha(row.source),row.sourceHash);assert.equal(sha(row.dist),row.distHash);}
anchors.supportPins[path.relative(process.cwd(),loadedFile)]=sha(loadedFile);
const pinsFile=path.join(__dirname,'f01-f02-current-source-pins.json');fs.writeFileSync(pinsFile,JSON.stringify(anchors,null,2));
const previous=fs.readFileSync(path.join(__dirname,'f04-current-order-after-native-journey.cjs'),'utf8');
const next=previous.replaceAll('f04-current-order-after-native-','f01-f02-current-native-').replaceAll('f04-current-order-after-source-pins.json','f01-f02-current-source-pins.json').replaceAll('f04-current-order-after-loaded-source-pins.json','f01-f02-current-loaded-source-pins.json');
fs.writeFileSync(path.join(__dirname,'f01-f02-current-native-journey.cjs'),next);
console.log(JSON.stringify({advances,loaded:loaded.rows.length,direct:anchors.sourcePins.length}));
