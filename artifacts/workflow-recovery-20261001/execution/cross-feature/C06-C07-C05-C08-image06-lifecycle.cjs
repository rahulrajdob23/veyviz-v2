'use strict';
const assert=require('node:assert/strict');
// Install before native initialization so queued drains and their real promises are owned.
function track(owner,methods,close){
 const pending=new Set();let stopped=false,closing;
 for(const name of methods){const original=owner[name];assert.equal(typeof original,'function',name);owner[name]=function(...args){if(stopped)return Promise.resolve(undefined);const work=Promise.resolve().then(()=>original.apply(this,args));pending.add(work);work.then(()=>pending.delete(work),()=>pending.delete(work));return work;};}
 return{get pending(){return pending.size;},stop(){return closing??=(async()=>{stopped=true;const results=await Promise.allSettled([Promise.resolve().then(close),...pending]);assert.equal(pending.size,0,'native work must join');if(results[0].status==='rejected')throw results[0].reason;return{settled:true,pending:0};})();}};
}
async function stopAll(stops){const rows=await Promise.allSettled(stops.map(stop=>Promise.resolve().then(stop)));const errors=rows.filter(x=>x.status==='rejected').map(x=>x.reason);for(const row of rows)if(row.status==='fulfilled')assert.equal(row.value?.settled,true,'every producer returns joined evidence');if(errors.length)throw new AggregateError(errors,'C08_actual_owned_shutdown_failed');return{settled:true,joined:rows.length};}
module.exports={track,stopAll};
