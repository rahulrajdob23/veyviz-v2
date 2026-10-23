'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const file=path.join(__dirname,'V06-range-after-native.cjs'),source=fs.readFileSync(file,'utf8');
fs.writeFileSync(path.join(__dirname,'V06-range-after-before-inner-trace.cjs'),source);
const anchor='async function main(){';assert.equal(source.split(anchor).length,2);
const trace=`for(const [file,Class,methods]of [['services/recordings.service','RecordingsService',['summarizeReportScope']],['services/storage.service','StorageService',['inspectObjectAvailability']]])for(const name of methods){const proto=pick('recordings',file,Class).prototype,original=proto[name];proto[name]=async function(...args){const entry={owner:'recordings-inner',method:name,startedAt:Date.now()};proof.ownerTrace.push(entry);try{const result=await original.apply(this,args);entry.finishedAt=Date.now();entry.status='returned';if(typeof result==='string')entry.state=result;return result;}catch(e){entry.finishedAt=Date.now();entry.status='threw';entry.error={name:e.name,message:String(e.message).replace(/https?:\\/\\/\\S+/g,'[URL]').slice(0,200)};throw e;}};}
`;
fs.writeFileSync(file,source.replace(anchor,trace+anchor));
