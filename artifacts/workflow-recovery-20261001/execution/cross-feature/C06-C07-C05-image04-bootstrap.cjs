'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function packet(){
 const file=path.join(__dirname,'C06-C07-C05-image04-packet.json'),expected=process.env.C06_C07_C05_IMAGE04_PACKET_SHA;
 assert.match(expected??'',/^[a-f0-9]{64}$/,'explicit image04 packet SHA required');const bytes=fs.readFileSync(file);assert.equal(sha(bytes),expected,'image04 packet changed');
 const p=JSON.parse(bytes);assert.equal(p.kind,'C06-C07-C05-image04-execution-binding');assert.equal(p.attempt,'04');
 for(const row of p.files)assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.sha256,'image04 selected bytes:'+row.path);
 for(const row of p.sourceOverlays)assert.equal(sha(fs.readFileSync(path.resolve(root,row.original))),row.physicalSHA256,'image04 original physical source:'+row.original);
 return p;
}
function primeIdentity(){
 const p=packet(),row=p.sourceOverlays.find(x=>x.original.endsWith('/Applying-human-identity.cjs'));assert(row);
 const original=path.resolve(root,row.original);assert(!require.cache[original],'selected identity must load before genuine identity composition');
 const selected=fs.readFileSync(path.resolve(root,row.selected));assert.equal(sha(selected),row.executedSHA256);
 const compiled=new Module(original,module);compiled.filename=original;compiled.paths=Module._nodeModulePaths(path.dirname(original));require.cache[original]=compiled;
 try{compiled._compile(selected.toString('utf8'),original);compiled.loaded=true;}catch(error){delete require.cache[original];throw error;}
 return {physicalFilename:original,physicalSHA256:row.physicalSHA256,selectedFilename:path.resolve(root,row.selected),executedSHA256:row.executedSHA256};
}
function effectiveFreeze(){
 const p=packet(),base=require('./C03-C05-reviewed-admission-20261007.cjs').effectiveFreeze(p.originalAdmission);
 const adapter=require(p.compiledRequest.adapter.path),admitted=adapter.admit(p.compiledRequest.path,p.compiledRequest.sha256);
 const pins={...base.pins};for(const row of p.files){assert(!Object.hasOwn(pins,row.path));pins[row.path]=row.sha256;}
 for(const row of p.existingAttachmentPins){assert(!Object.hasOwn(pins,row.path)||pins[row.path]===row.sha256);pins[row.path]=row.sha256;}
 pins[path.relative(root,path.join(__dirname,'C06-C07-C05-image04-packet.json')).replaceAll('\\','/')]=process.env.C06_C07_C05_IMAGE04_PACKET_SHA;
 return {...base,pins,physicalPinsPreserved:true,image04:{packetSHA256:process.env.C06_C07_C05_IMAGE04_PACKET_SHA,sourceOverlays:p.sourceOverlays,compiledDTO:{physicalFilename:admitted.physicalFilename,imageFilename:admitted.imageFilename,physicalSHA256:admitted.dto.physicalSHA256,executedSHA256:admitted.dto.imageSHA256,nativeSource:admitted.request.nativeSource}}};
}
module.exports={packet,primeIdentity,effectiveFreeze};
