'use strict';
const fs=require('node:fs'),path=require('node:path');
const root='C:/Users/rahul/.codex/sessions/2026/10/07',ids=['e58096f83d0a377392f0e13afc80f7eadabb2ba2f9909d865aa1ad07d6b9e6e8','3f5472cb49cf2b18fa4db3a6c13414f6f3200c35ab99d1f61c365df121672ccf'];
for(const name of fs.readdirSync(root).filter(n=>n.endsWith('.jsonl'))){const lines=fs.readFileSync(path.join(root,name),'utf8').split('\n');for(let i=0;i<lines.length;i++){const line=lines[i];if(!ids.some(id=>line.includes(id))||!line.includes('HostConfig'))continue;const value=JSON.parse(line);console.log(JSON.stringify({name,line:i+1,timestamp:value.timestamp,type:value.type,payloadType:value.payload?.type,role:value.payload?.role,callId:value.payload?.call_id,bytes:line.length,fullDTO:line.includes('RestartPolicy')&&line.includes('PortBindings')}));}}
const c=require('./keycloak-upgrade-common02-20261007.cjs'),file='C:/secure/veyviz-keycloak-upgrade-51d4c55c-cf36-42c7-9ff8-027048b8da25-runtime.dpapi';
console.log(JSON.stringify({privateRuntimeKeys:Object.keys(c.read(file))}));
