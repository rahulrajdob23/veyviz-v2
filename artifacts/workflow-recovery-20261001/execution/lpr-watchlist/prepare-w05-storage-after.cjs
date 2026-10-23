'use strict';
const fs=require('node:fs');
for(const path of ['services/watchlist/src/services/storage.service.ts','services/watchlist/src/services/storage.service.spec.ts']){
  const source=fs.readFileSync(path,'utf8');
  fs.writeFileSync(path,source.replace(/\r\n/g,'\n'));
}
const before=fs.readFileSync(__dirname+'/w05-storage-before-owner.cjs','utf8');
const anchor="const renewed=await coldStorage.call('watchlist.get',{id:goodId});";
if(!before.includes(anchor))throw Error('Cold owner anchor missing');
const after=before.replace('w05-storage-before-','w05-storage-after-').replace(anchor,"const coldMissing=await coldStorage.call('watchlist.get',{id:missingId});assert.equal(coldMissing.data.attachments[0].availability,'unavailable');assert.equal(coldMissing.data.attachments[0].url,'');"+anchor);
fs.writeFileSync(__dirname+'/w05-storage-after-owner.cjs',after);
console.log('After driver retains all three storage oracles and adds independent cold missing-object read. Source line endings canonicalized without semantic changes.');
