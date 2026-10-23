import fs from'node:fs';import crypto from'node:crypto';import assert from'node:assert/strict';import test from'node:test';import {readHistoricalPin,resolveHistoricalPath}from'./resolve-historical-pin.mjs';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('Historical proof transport preserves original bytes and refuses unlisted paths, altered bytes and altered map',(t)=>{
 const root='/run/veyviz-private/transport-'+crypto.randomBytes(16).toString('hex');fs.mkdirSync(root,{recursive:true,mode:0o700});t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source='a'.repeat(40),original='C:\\secure\\history\\proof.actual.json',bytes=Buffer.from('{"originalPath":"C:\\\\secure\\\\history","scope":"historical-only"}\n');
 const file=root+'/proof.actual.json';fs.writeFileSync(file,bytes,{mode:0o600});
 const map={kind:'byte-identical-historical-proof-transport-v1',rootReviewed:true,executorCommit:source,records:[{originalPath:original,originalSHA256:hash(bytes),cloudPath:file}]};
 const mapPath=root+'/transport-map.actual.json';fs.writeFileSync(mapPath,JSON.stringify(map),{mode:0o600});
 process.env.VEYVIZ_CLOUD_EXECUTOR_COMMIT=source;process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_PATH=mapPath;process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_SHA256=hash(fs.readFileSync(mapPath));
 assert.deepEqual(readHistoricalPin({path:original,sha256:hash(bytes)}),bytes);assert.equal(resolveHistoricalPath(original),file);
 assert.throws(()=>readHistoricalPin({path:'C:\\secure\\unlisted.json',sha256:hash(bytes)}));assert.throws(()=>readHistoricalPin({path:original,sha256:'b'.repeat(64)}));
 fs.appendFileSync(file,'tampered');assert.throws(()=>readHistoricalPin({path:original,sha256:hash(bytes)}));fs.writeFileSync(file,bytes);
 fs.appendFileSync(mapPath,' ');assert.throws(()=>readHistoricalPin({path:original,sha256:hash(bytes)}));
 delete process.env.VEYVIZ_CLOUD_EXECUTOR_COMMIT;delete process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_PATH;delete process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_SHA256;
});
