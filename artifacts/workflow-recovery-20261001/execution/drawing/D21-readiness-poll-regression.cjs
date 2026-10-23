'use strict';
// Focused actual-effect regression; controlled API/timers, not D21 connected acceptance.
const fs=require('node:fs'),assert=require('node:assert/strict'),ts=require('typescript');
const source=process.argv[2]||'apps/web/components/drawing/VideoCanvasOverlay.tsx';
const file=ts.createSourceFile(source,fs.readFileSync(source,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const effects=[];
function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(file)==='useEffect'&&node.arguments[0]?.getText(file).includes('getCameraCalibrationReadiness('))effects.push(node.arguments[0]);ts.forEachChild(node,visit);}
visit(file);assert.equal(effects.length,1);
const compiled=ts.transpileModule('const effect='+effects[0].getText(file),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const states=[],loading=[],requests=[],timers=new Map();let next=0;
const window={setTimeout(callback,delay){assert.equal(delay,5000);timers.set(++next,callback);return next;},clearTimeout(id){timers.delete(id);}};
const effect=new Function('getCameraCalibrationReadiness','setCalibrationReadiness','setLoadingCalibrationReadiness','window','calibrationRegistryId','sourceType','process',compiled+';return effect;')(
 ()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),value=>states.push(value),value=>loading.push(value),window,'camera-one','camera',{env:{NODE_ENV:'test'}});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function tick(){assert.equal(timers.size,1,'late application must be fetched while the editor stays open');const [id,callback]=timers.entries().next().value;timers.delete(id);callback();}
(async()=>{
 const cleanup=effect();assert.equal(requests.length,1);
 requests[0].resolve({status:'waiting',version:2});await flush();tick();assert.equal(requests.length,2);
 assert.equal(loading.filter(Boolean).length,1,'background polling must not replace status with a loading flicker');
 requests[1].resolve({status:'ready',version:2});await flush();assert.equal(states.at(-1).status,'ready');tick();
 requests[2].reject(Error('temporary disconnected owner'));await flush();assert.equal(states.at(-1),null);tick();assert.equal(requests.length,4,'a failed poll must allow reconnect');
 const before=states.length;cleanup();requests[3].resolve({status:'ready',version:1});await flush();assert.equal(states.length,before,'late old-camera response must not overwrite the new camera');assert.equal(timers.size,0);
 const proof={passed:true,source,checks:['late apply without navigation','no overlapping requests or loading flicker','reconnect after failure','cleanup cancels old-camera response and timer'],proofLayer:'Actual effect body; controlled API and timers; full D21 remains unaccepted'};
 if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
})().catch(error=>{const proof={passed:false,source,error:error.message,proofLayer:'Focused regression only'};if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(proof,null,2)+'\n');console.error(JSON.stringify(proof));process.exitCode=1;});
