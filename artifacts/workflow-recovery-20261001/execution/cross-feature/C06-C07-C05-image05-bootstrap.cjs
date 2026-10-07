'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function packet(){
 const file=path.join(__dirname,'C06-C07-C05-image05-packet.json'),expected=process.env.C06_C07_C05_IMAGE05_PACKET_SHA;assert.match(expected??'',/^[a-f0-9]{64}$/);const bytes=fs.readFileSync(file);assert.equal(sha(bytes),expected,'image05 packet changed');const p=JSON.parse(bytes);assert.equal(p.kind,'C06-C07-C05-image05-policy-audit-execution-binding');assert.equal(p.attempt,'05');
 assert.equal(process.env.C06_C07_C05_IMAGE04_PACKET_SHA,p.originalImage04.sha256);assert.equal(sha(fs.readFileSync(p.originalImage04.path)),p.originalImage04.sha256);for(const row of p.files)assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.sha256,'image05 selected bytes:'+row.path);return p;
}
function effectiveFreeze(){
 const p=packet(),base=require('./C06-C07-C05-image04-bootstrap.cjs').effectiveFreeze(),binding=require('./C06-C07-C05-image05-policy-audit.cjs').admit(),pins={...base.pins};
 for(const row of p.files){assert(!Object.hasOwn(pins,row.path));pins[row.path]=row.sha256;}pins[path.relative(root,path.join(__dirname,'C06-C07-C05-image05-packet.json')).replaceAll('\\','/')]=process.env.C06_C07_C05_IMAGE05_PACKET_SHA;
 for(const row of binding.physicalDependencies){assert(!Object.hasOwn(pins,row.path)||pins[row.path]===row.sha256,'existing physical dependency pin must agree');pins[row.path]=row.sha256;}assert.equal(pins['services/policy-audit/dist/policy-audit-runtime.service.js'],binding.physicalSHA256,'preserve physical Policy Audit bytes');return {...base,pins,image05PolicyAudit:binding};
}
module.exports={packet,effectiveFreeze,primeIdentity:()=>require('./C06-C07-C05-image04-bootstrap.cjs').primeIdentity()};
