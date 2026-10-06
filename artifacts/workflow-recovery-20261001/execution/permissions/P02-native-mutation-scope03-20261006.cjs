'use strict';
// Source-bound native inverse predicates. Originals are admitted before each write.
const {BSON}=require('mongodb'),crypto=require('node:crypto');
const raw=x=>BSON.EJSON.stringify(x,{relaxed:false}),same=(a,b)=>raw(a)===raw(b),uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x),only=(x,keys)=>Object.keys(x).every(k=>keys.includes(k));
function except(a,b,keys){if(!a||!b)return false;const left={...a},right={...b};for(const key of keys){delete left[key];delete right[key];}return same(left,right);}
const timestamp=(x,start,end)=>{const n=x instanceof Date?x.getTime():x;return Number.isFinite(n)&&n>=start&&n<=end;};
function appended(prior,next,key){const old=prior[key]??[],now=next[key]??[];return Array.isArray(old)&&Array.isArray(now)&&now.length>=old.length&&same(old,now.slice(0,old.length))?now.slice(old.length):null;}
function visitRow({prior,next,t,sub,f,start,end}){
 if(!prior||!next||prior.tenantId!==t||(prior.id!==f.visitId&&String(prior._id)!==f.visitId)||!except(prior,next,['operatorActions','visitorLog','disposition']))return false;
 const actions=appended(prior,next,'operatorActions'),logs=appended(prior,next,'visitorLog');if(!actions||!logs||actions.length>2||logs.length>1)return false;
 const actionsByType=new Set();for(const row of actions){if(actionsByType.has(row.action)||!uuid(row.id)||row.createdBySubject!==sub||!timestamp(row.createdAt,start,end))return false;actionsByType.add(row.action);
  if(row.action==='visit_decision'){
   const keys=['id','action','decision','principalId','idempotencyKey','idempotencyPayloadHash','status','approvedByName','approvedByRole','approvalNote','approvalExpiresAt','notes','createdAt','createdBy','createdBySubject'];
   if(!only(row,keys)||row.decision!=='resolved'||row.approvalNote!=='P02 denied scope'||row.principalId!==sub||row.idempotencyKey!==f.idempotencyKey||row.status!=='recorded'||row.idempotencyPayloadHash!==crypto.createHash('sha256').update(JSON.stringify({decision:'resolved',note:'P02 denied scope'})).digest('hex'))return false;
  }else if(row.action==='authority_flag'){if(!only(row,['id','action','reason','notes','createdAt','createdBy','createdBySubject'])||row.reason!=='P02 denied scope')return false;}else return false;
 }
 for(const row of logs)if(!only(row,['id','purpose','destination','passengerCount','expectedDuration','contactName','contactPhone','badgeRef','notes','createdAt','createdBy','createdBySubject'])||!/^\d+$/.test(row.id)||row.notes!=='P02 denied scope'||row.createdBySubject!==sub||!timestamp(row.createdAt,start,end))return false;
 if(actionsByType.has('visit_decision')?next.disposition!=='resolved':!same(next.disposition,prior.disposition))return false;
 return true;
}
function counter({prior,next,t,start,end}){if(!next||String(next._id)!=='tenant:'+t+':topology'||!only(next,['_id','nextSeq','updatedAt']))return false;return next.nextSeq===(prior?.nextSeq??0)+1&&(!prior||except(prior,next,['nextSeq','updatedAt']))&&timestamp(next.updatedAt,start,end);}
function cursor({prior,next,t,events,name,start,end}){
 if(!next||next.tenantId!==t)return false;const own=events.filter(row=>row.tenantId===t);if(own.length!==1)return false;
 if(!only(next,name==='alerts_incident_journal_cursors'?['_id','tenantId','revision']:['_id','tenantId','revision','historyCheckpointId','historyVerifiedFrom','historyRetentionFloor','historyValid']))return false;
 if(prior&&!except(prior,next,['revision']))return false;
 if(!prior&&name==='alerts_incident_change_cursors'&&Object.keys(next).some(k=>k.startsWith('history')))return false;
 return next.revision===(prior?.revision??0)+1&&own[0].revision===next.revision;
}
function incident({prior,next,t,ids,ownEvents,start,end,declaredOriginalIds}){
 if(!next||next.tenantId!==t)return false;const linked=(next.sourceEventIds??[]).filter(x=>ids.includes(x));
 if(linked.length){if(!prior)return linked.length===1&&next.sourceEventIds.length===1&&next.detectionCount===1&&next.latestEventId===linked[0]&&next.type==='lpr_authority_flagged';
  const oldIds=prior.sourceEventIds??[],added=(next.sourceEventIds??[]).filter(x=>!oldIds.includes(x));if(added.length!==1||!ids.includes(added[0])||!oldIds.every(x=>next.sourceEventIds.includes(x))||next.detectionCount!==next.sourceEventIds.length)return false;
  if(!except(prior,next,['sourceEventIds','detectionCount','firstSeenAt','lastSeenAt','severity','severityRank','status','closedAt','latestEventId','latestEventAt','latestImageEventId','latestImageAt','ruleName','summary','alertTags','lastNotificationEventId']))return false;
  const event=ownEvents.find(x=>x.id===added[0]);return !!event&&next.latestEventId===event.id&&next.latestEventAt===event.ts&&next.firstSeenAt===Math.min(prior.firstSeenAt,event.ts)&&next.lastSeenAt===Math.max(prior.lastSeenAt,event.ts)&&next.severityRank>=prior.severityRank;
 }
 // Alerts AppService closes stale owner rows during real notify and summary reads.
 // Exact IDs are predeclared from raw preimage; only its two native fields may differ.
 return !!prior&&declaredOriginalIds.includes(String(prior._id))&&prior.tenantId===t&&prior.status==='active'&&prior.lifecycle!=='rule_episode'&&next.status==='closed'&&timestamp(next.closedAt,start,end)&&prior.lastSeenAt<next.closedAt-120000&&except(prior,next,['status','closedAt']);
}
module.exports={visitRow,counter,cursor,incident,except,only,timestamp,uuid};
