'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function write(name,source){fs.writeFileSync(path.join(__dirname,name),source,{flag:'wx'});}
function replace(source,before,after){assert.equal(source.split(before).length,2,before.slice(0,90));return source.replace(before,after);}
let media=fs.readFileSync(path.join(__dirname,'P02-native-media-20261006.cjs'),'utf8');
media=replace(media,"http=require('node:http'),",'');
media=replace(media,'let port;const requests=[];','const requests=[];');
media=replace(media,'getSignedUrl:async()=>{await read(b,key);if(b===originalBucket&&key===originalKey)return[retained.clipUrl];return[`http://127.0.0.1:${port}/b/${encodeURIComponent(b)}/o/${encodeURIComponent(key)}`];}','getSignedUrl:async(input)=>{await read(b,key);if(b===originalBucket&&key===originalKey)return[retained.clipUrl];return[transport.sign(b,key,input)];}');
const serverLine=media.split('\n').find(line=>line.startsWith(' const server='));assert(serverLine);
media=replace(media,serverLine," const transport=await require('./P02-native-signed-media-https11-20261006.cjs').start({read:async(b,key)=>{const row=await read(b,key);return{...row,bytes:buffer(row)};},cleanup,requests});receipt.ownedMediaHttps=transport.evidence;");
write('P02-native-media-https11-20261006.cjs',media);
let preload=fs.readFileSync(path.join(__dirname,'P02-native-forensics-observer-preload09-20261006.cjs'),'utf8');
preload=replace(preload,'let graphBound=false,webBound=false;','let graphBound=false,webBound=false,mediaBound=false,localPkiBound=false,runtimePkiBound=false;');
preload=replace(preload,'if(webBound&&graphBound)Module._load=originalLoad;',"if(!mediaBound&&target===path.join(__dirname,'P02-native-media-20261006.cjs')){result.prepare=require('./P02-native-media-https11-20261006.cjs').prepare;mediaBound=true;}if(!localPkiBound&&target===path.join(__dirname,'P02-native-local-transport-20261006.cjs')){const shared=require('./P02-native-shared-local-pki11-20261006.cjs');shared.bind(result.serverPki);result.serverPki=shared.serverPki;localPkiBound=true;}if(!runtimePkiBound&&target===path.resolve(__dirname,'../ai-sync/runtime.cjs')){result.serverPki=require('./P02-native-shared-local-pki11-20261006.cjs').serverPki;runtimePkiBound=true;}if(webBound&&graphBound&&mediaBound&&localPkiBound&&runtimePkiBound)Module._load=originalLoad;");
preload=replace(preload,' const checks=['," assert.deepEqual(lease.mediaTransport,{kind:'P02-native-owned-HTTPS-signed-media11',realHttpsListener:true,sharedApprovedLocalCA:true,signatureExpiryEnforced:true,privateKeysInMemoryOnly:true,originalClipSourceUnchanged:true,extraAuthFlows:0,extraGrants:0,extraBackendWrites:0,productResponsesFulfilled:0});\n const checks=[\n ['P02-native-media-https11-20261006.cjs',\"return[transport.sign(b,key,input)]\",\"require('./P02-native-signed-media-https11-20261006.cjs').start\"],\n ['P02-native-signed-media-https11-20261006.cjs','https.createServer','crypto.timingSafeEqual','cleanup.push(close)','signingKey.fill(0)'],\n ['P02-native-shared-local-pki11-20261006.cjs','factory??=original','return tls??=(factory())'],");
write('P02-native-forensics-media-preload11-20261006.cjs',preload);
let parent=fs.readFileSync(path.join(__dirname,'P02-native-private-launch06-20261006.cjs'),'utf8').replaceAll('P02-native-private-launch06-20261006.cjs','P02-native-private-launch11-20261006.cjs').replaceAll('P02-native-forensics-observer-preload09-20261006.cjs','P02-native-forensics-media-preload11-20261006.cjs');
write('P02-native-private-launch11-20261006.cjs',parent);
console.log(JSON.stringify({completed:true,newLeaves:3,nativeImports:0,owners:0,requests:0,authFlows:0}));
