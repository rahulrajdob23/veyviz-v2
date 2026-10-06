'use strict';
// Bounded reuse of R08's proven request/ACK only; none of its tests or workflow executes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module');
async function supervise(scopeFile,scopeSha,prefix){
 const original=path.resolve(__dirname,'../reports/R08-native-parity-tail.cjs'),source=fs.readFileSync(original,'utf8'),start=source.indexOf('async function supervision('),end=source.indexOf('\nfunction assertStateOracles(',start);assert(start>0&&end>start);let body=source.slice(start,end).replaceAll('R08_host_only','V05_native_preauth_only').replaceAll('r08_supervision_requested','v05_supervision_requested');assert.equal(body.split('hash(fs.readFileSync(__filename))').length,2);body=body.replace('hash(fs.readFileSync(__filename))','hash(fs.readFileSync(path.join(__dirname,"V05-standalone-consumer.cjs")))');
 const code="const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..'),hash=value=>crypto.createHash('sha256').update(value).digest('hex'),fileHash=file=>hash(fs.readFileSync(path.resolve(root,file))),read=file=>JSON.parse(fs.readFileSync(path.resolve(root,file),'utf8').replace(/^\\uFEFF/,''));\n"+body+'\nmodule.exports={supervision};',mod=new Module(__filename,module);mod.filename=__filename;mod.paths=module.paths;mod._compile(code,__filename);return mod.exports.supervision(scopeFile,scopeSha,path.resolve(prefix));
}
module.exports={supervise};
