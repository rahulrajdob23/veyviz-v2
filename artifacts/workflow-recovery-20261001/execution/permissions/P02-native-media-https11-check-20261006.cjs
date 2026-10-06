'use strict';
const assert=require('node:assert/strict'),https=require('node:https'),fs=require('node:fs'),path=require('node:path');
async function check(){
 const shared=require('./P02-native-shared-local-pki11-20261006.cjs');shared.bind(require('./P02-native-local-transport-20261006.cjs').serverPki);const tls=shared.serverPki();assert.equal(shared.serverPki(),tls);
 const cleanup=[],requests=[],bytes=Buffer.from('actual-local-tls-byte-contract'),owned={bucket:'owned',key:'tenant/owned/frame.png'};let objectReads=0;
 const transport=await require('./P02-native-signed-media-https11-20261006.cjs').start({tls,cleanup,requests,read:async(bucket,key)=>{objectReads++;assert.equal(bucket,owned.bucket);assert.equal(key,owned.key);return{bytes,metadata:{contentType:'image/png'}};}});
 const get=(url,options={})=>new Promise((resolve,reject)=>https.get(url,{ca:tls.ca,rejectUnauthorized:true,...options},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));}).on('error',reject));
 try{
  const url=transport.sign(owned.bucket,owned.key,{action:'read',expires:new Date(Date.now()+60000)}),full=await get(url);assert.equal(full.status,200);assert.deepEqual(full.bytes,bytes);
  const range=await get(url,{headers:{range:'bytes=2-5'}});assert.equal(range.status,206);assert.deepEqual(range.bytes,bytes.subarray(2,6));assert.equal(range.headers['content-range'],`bytes 2-5/${bytes.length}`);
  assert.equal((await get(url,{headers:{range:'bytes=999-'}})).status,416);
  const before=objectReads,bad=new URL(url);bad.searchParams.set('sig','0'.repeat(64));assert.equal((await get(bad)).status,403);assert.equal(objectReads,before);
  const short=transport.sign(owned.bucket,owned.key,{action:'read',expires:Date.now()+40});await new Promise(resolve=>setTimeout(resolve,60));assert.equal((await get(short)).status,403);assert.equal(objectReads,before);
  await assert.rejects(()=>get(url,{ca:undefined}),error=>['UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN'].includes(error.code));
  assert.throws(()=>transport.sign(owned.bucket,owned.key,{action:'write',expires:Date.now()+1000}));assert.throws(()=>transport.sign(owned.bucket,owned.key,{action:'read',expires:Date.now()-1}));
  const {Agent,getGlobalDispatcher,setGlobalDispatcher}=require('undici'),previous=getGlobalDispatcher(),agent=new Agent({connect:{ca:tls.ca,rejectUnauthorized:true}});try{setGlobalDispatcher(agent);const response=await fetch(url);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);}finally{setGlobalDispatcher(previous);await agent.close();}
 }finally{for(const inverse of cleanup.reverse())await inverse();}
 assert.throws(()=>transport.sign(owned.bucket,owned.key,{action:'read',expires:Date.now()+1000}));assert.equal(Object.keys(require.cache).filter(file=>file.includes(path.sep+'services'+path.sep)).length,0);
 return{kind:'P02-local-real-HTTPS-signed-media-contract-check11',completed:true,checks:11,actualTls:true,certificateVerification:true,untrustedCaRejected:true,signatureAndRealTimeExpiryRejectedBeforeRead:true,actualFullAndRangeBytes:true,reportsUndiciCaPattern:true,listenerClosed:true,nativeImports:0,ownersStarted:0,authFlows:0,grants:0,storeWrites:0,familyAccepted:false};
}
module.exports={check};if(require.main===module)check().then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(JSON.stringify({name:error.name,code:error.code??null,message: String(error.message).replace(/https?:\/\/\S+/g,'[private-url]').slice(0,180)}));process.exitCode=1;});
