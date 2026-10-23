// Only produces new evidence drivers. Original O1 and consumer receipts stay immutable.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const dir=__dirname,hash=s=>createHash('sha256').update(s).digest('hex');
let code=fs.readFileSync(path.join(dir,'O1-Dashboard-connected-real-owner.cjs'),'utf8');
assert.equal(hash(code),'c6a04962b18f7c5dd206c56d30933c05c4c6c534cee941c3173b3fe8f690fb26');
function change(a,b){assert.equal(code.split(a).length,2,'unique change '+a.slice(0,60));code=code.replace(a,b);}
change("require('./O1-Dashboard-connected-support.cjs')","require('./O1-period-boundary-support.cjs')");
change('prefix=`O1-Dashboard-connected-','prefix=`O1-period-boundary-');
change("async function main(){const apps=", "async function main(){const waitStart=RealDate.now();while(RealDate.now()%60000<12000||RealDate.now()%60000>22000){assert(RealDate.now()-waitStart<65000,'stable-minute start deadline');await new Promise(resolve=>setTimeout(resolve,250));}proof.stableMinuteStart=new RealDate().toISOString();const apps=");
change('assert(notifications.length<3)','assert(notifications.length<4)');
const before="const dashboardSnapshot=await req('/api/dashboard/snapshot');";
change(before,`stage('extra-boundary-event');const minuteEnd=Math.floor(RealDate.now()/60000)*60000,boundaryAt=minuteEnd+1000;assert(boundaryAt<RealDate.now(),'boundary event must already have occurred');assert(boundaryAt>T+200000,'additional event outside original O1 full window');await send('crowd',19,(boundaryAt-T)/1000,'E-C-period-boundary');const afterBoundary=await snapshots();proof.boundary={minuteEnd,occurredAt:boundaryAt,eventId:'E-C-period-boundary',native:afterBoundary};check('new eligible crowd event in rounded-end gap persists one independent source/incident; original six immutable',()=>{assert.equal(afterBoundary.sources.length,7);assert.equal(afterBoundary.incidents.length,4);for(const row of final.sources)assert.deepEqual(afterBoundary.sources.find(r=>r.id===row.id),row);const oldCrowd=final.sources.find(r=>r.payload.aiRule.eventId==='E-C2'),extra=afterBoundary.sources.find(r=>r.payload.aiRule.eventId==='E-C-period-boundary');assert.notEqual(extra.incidentId,oldCrowd.incidentId);assert(extra.ts-oldCrowd.ts>120000);});const dashboardSnapshot=await req('/api/dashboard/snapshot');`);
change('siteId,T,final}),180000)','siteId,T,final,boundary:proof.boundary}),180000)');
change("assert.deepEqual(await snapshots(),final,'browser/readmodel cannot mutate native Alert lineage')","assert.deepEqual(await snapshots(),afterBoundary,'browser/readmodel cannot mutate seven-source native lineage')");
change("'Native Dashboard query/helper contract tested; browser rendering, general Dashboard read-model projection and global-kpis without period selectors are not claimed.'","'Actual rendered Dashboard and Analytics windows/memberships compared after a separately declared real-clock boundary input; no arbitrary-period UI or websocket claim.'");
fs.writeFileSync(path.join(dir,'O1-period-boundary-real-owner.cjs'),code);
let support=fs.readFileSync(path.join(dir,'O1-Dashboard-connected-support.cjs'),'utf8');assert.equal(hash(support),'a2811a98c9ea8a34b699d132d4429d14e4567924454aa1cd449d8b8f43bffffe');
support=support.replace("require('./O1-Dashboard-connected-browser.cjs')","require('./O1-period-boundary-browser.cjs')");
fs.writeFileSync(path.join(dir,'O1-period-boundary-support.cjs'),support);
console.log(JSON.stringify({driverSha256:hash(code),supportSha256:hash(support)}));
