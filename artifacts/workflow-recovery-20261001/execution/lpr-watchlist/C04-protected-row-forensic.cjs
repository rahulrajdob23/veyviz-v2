'use strict';
// One bounded readonly pass of retained original IDs; no native owners, writes, restores or field masks.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{MongoClient,ObjectId}=require('mongodb'),{EJSON}=require('bson'),c=require('./C04-common.cjs');
async function main(){
 const file=n=>path.join(__dirname,n),m=JSON.parse(fs.readFileSync(file('C04-ed921b8f-nonmatch-tail-index-guard-freeze-20261005.json'))),prior=JSON.parse(fs.readFileSync(file('C04-ed921b8f-df47-409c-91fe-4acc330295d4-resume-main.json'))),serialize=value=>EJSON.serialize(value,{relaxed:false}),deadline=Date.now()+40000,cl=new MongoClient(c.uri,{maxPoolSize:1,minPoolSize:0,serverSelectionTimeoutMS:3000,connectTimeoutMS:3000,socketTimeoutMS:3000}),receipt={family:'C04',kind:'all_retained_original_rows_readonly_forensic',runId:m.runId,dbName:m.dbName,protectedBeforeReceiptSHA256:c.hash(fs.readFileSync(file('C04-ed921b8f-df47-409c-91fe-4acc330295d4-resume-main.json'))),readOnly:true,ownersStarted:0,businessWrites:0,maxPoolSize:1,perQueryMaxTimeMS:2000,perChangedIdOplogLimit:100,checkedRows:0,changed:[],passed:false};
 try{await cl.connect();const db=cl.db(m.dbName),oplog=cl.db('local').collection('oplog.rs');
  for(const [collection,originals]of Object.entries(prior.protectedBefore)){
   assert(Date.now()<deadline,'bounded_forensic_deadline');if(!originals.length)continue;const rows=await db.collection(collection).find({_id:{$in:originals.map(row=>new ObjectId(row.id))}},{maxTimeMS:2000}).toArray(),byId=new Map(rows.map(row=>[String(row._id),row]));
   for(const original of originals){receipt.checkedRows++;const current=byId.get(original.id);if(!current){receipt.changed.push({collection,id:original.id,originalSHA256:original.sha256,missing:true});continue;}const actualSHA256=c.hash(serialize(current));if(actualSHA256===original.sha256)continue;
    assert(Date.now()<deadline,'bounded_forensic_deadline');const id=new ObjectId(original.id),entries=await oplog.find({ns:m.dbName+'.'+collection,$or:[{'o2._id':id},{'o._id':id}]},{maxTimeMS:2000}).sort({$natural:-1}).limit(100).toArray();let proof;
    if(current.updatedAt instanceof Date)for(const entry of entries){for(const date of [entry.o?.updatedAt,entry.o?.$set?.updatedAt,entry.o?.diff?.u?.updatedAt]){if(!(date instanceof Date))continue;const preimage={...current,updatedAt:date};if(c.hash(serialize(preimage))===original.sha256){proof={differingFields:['updatedAt'],beforeUpdatedAt:date.toISOString(),afterUpdatedAt:current.updatedAt.toISOString(),reconstructedFullOriginalSHA256:original.sha256,allOtherFieldsExactIncludingPermissions:true,oplogSource:{ns:entry.ns,op:entry.op,ts:serialize(entry.ts),entrySHA256:c.hash(serialize(entry))}};break;}}if(proof)break;}
    receipt.changed.push({collection,id:original.id,originalSHA256:original.sha256,actualSHA256,oplogEntriesExamined:entries.length,...(proof??{exactPreimageFound:false,unexplained:true})});
   }
  }
  receipt.passed=receipt.changed.every(row=>row.reconstructedFullOriginalSHA256===row.originalSHA256);receipt.unchangedRows=receipt.checkedRows-receipt.changed.length;
 }catch(error){receipt.error=c.safe(error);}finally{await cl.close();receipt.closed=true;const out=file('C04-protected-row-forensic-20261005.json');fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({...receipt,artifact:out}));if(!receipt.passed)process.exitCode=1;}
}
if(require.main===module)main().catch(error=>{console.error(c.safe(error));process.exitCode=1});module.exports={main};
