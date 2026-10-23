import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {fileURLToPath}from'node:url';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function protectedFile(file){
 assert(path.isAbsolute(file)&&!file.includes('/../'),'Absolute transported proof required');
 if(file.startsWith('/run/veyviz-private/')){
  let current=path.dirname(file);
  while(current!=='/run/veyviz-private'){
   const stat=fs.lstatSync(current);assert(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'Private proof ancestor refused');current=path.dirname(current);
  }
  const root=fs.lstatSync(current);assert(root.isDirectory()&&!root.isSymbolicLink()&&(root.mode&0o077)===0,'Private proof root refused');
 }else assert(file.startsWith('/workspace/tools/'),'Only exact verified source files may use the checkout proof boundary');
 const stat=fs.lstatSync(file);assert(stat.isFile()&&!stat.isSymbolicLink(),'Proof file link refused');
}
function mapping(){
 const mapPath=process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_PATH,mapSHA=process.env.VEYVIZ_CLOUD_HISTORICAL_MAP_SHA256;
 assert(process.platform==='linux'&&mapPath&&/^[a-f0-9]{64}$/.test(mapSHA??''),'Explicit Cloud proof transport map required');
 protectedFile(mapPath);const bytes=fs.readFileSync(mapPath);assert(hash(bytes)===mapSHA,'Historical transport map changed');
 const map=JSON.parse(bytes);assert(map.kind==='byte-identical-historical-proof-transport-v1'&&map.rootReviewed===true&&map.executorCommit===process.env.VEYVIZ_CLOUD_EXECUTOR_COMMIT&&Array.isArray(map.records)&&map.records.length<=512,'Exact source-bound historical map refused');
 const paths=new Set();for(const row of map.records){assert(typeof row.originalPath==='string'&&path.win32.isAbsolute(row.originalPath)&&/^[a-f0-9]{64}$/.test(row.originalSHA256)&&!paths.has(row.originalPath),'Historical origin map duplicate or invalid');paths.add(row.originalPath);protectedFile(row.cloudPath);}
 return map;
}
export function resolveHistoricalPath(originalPath,expectedSHA){
 if(process.platform!=='linux'||!path.win32.isAbsolute(originalPath)||path.isAbsolute(originalPath))return originalPath;
 const rows=mapping().records.filter(row=>row.originalPath===originalPath&&(!expectedSHA||row.originalSHA256===expectedSHA));
 assert(rows.length===1,'Historical proof path is not explicitly authorized');
 const row=rows[0],bytes=fs.readFileSync(row.cloudPath);assert(hash(bytes)===row.originalSHA256,'Byte-identical transported proof changed');return row.cloudPath;
}
export function readHistoricalPin(ref){
 assert(ref&&typeof ref.path==='string'&&/^[a-f0-9]{64}$/.test(ref.sha256),'Exact historical/current pin required');
 const file=resolveHistoricalPath(ref.path,ref.sha256);const bytes=fs.readFileSync(file);assert(hash(bytes)===ref.sha256,'Pinned original/current bytes changed');return bytes;
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
 try{assert(process.argv.length===4&&process.argv[2]==='--path','Exact original path argument required');console.log(resolveHistoricalPath(process.argv[3]));}catch{console.error('HISTORICAL_PROOF_TRANSPORT_REFUSED');process.exitCode=1;}
}
