'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
async function archiveOwnedSchema(admin,schema){
 assert.match(schema,/^policy_audit_test_[a-f0-9]{32}$/);
 const target=(await admin.query('select current_database() as database,current_user as username')).rows[0];assert.equal(target.database,'workflow_forensics_root');assert.equal(target.username,'workflow_forensics');
 const namespace=(await admin.query('select nspname,pg_get_userbyid(nspowner) as owner from pg_namespace where nspname=$1',[schema])).rows;assert.equal(namespace.length,1);
 const relations=(await admin.query('select c.oid::text,c.relname,c.relkind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=$1 order by c.relname',[schema])).rows;
 assert.deepEqual(relations.filter(x=>x.relkind==='r').map(x=>x.relname),['policy_audit_entries']);assert.deepEqual(relations.filter(x=>x.relkind==='S').map(x=>x.relname),['policy_audit_entries_id_seq']);assert(relations.every(x=>['r','i','S'].includes(x.relkind)));
 const columns=(await admin.query('select c.relname,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,pg_get_expr(d.adbin,d.adrelid) as default_expr from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where n.nspname=$1 and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum',[schema])).rows;
 const constraints=(await admin.query('select c.conname,pg_get_constraintdef(c.oid) as definition from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname=$1 order by c.conname',[schema])).rows;
 const indexes=(await admin.query('select indexname,indexdef from pg_indexes where schemaname=$1 order by indexname',[schema])).rows;
 const rows=(await admin.query('select * from '+schema+'.policy_audit_entries order by created_at,id')).rows;
 const sequences=(await admin.query('select schemaname,sequencename,start_value,min_value,max_value,increment_by,cycle,cache_size,last_value from pg_sequences where schemaname=$1 order by sequencename',[schema])).rows;
 const sequenceState=(await admin.query('select last_value,is_called from '+schema+'.policy_audit_entries_id_seq')).rows;
 const value={kind:'complete-owned-audit-schema-archive',complete:true,emptyObjectsIncluded:true,target,namespace,relations,columns,constraints,indexes,rows,sequences,sequenceState};const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n'),file=process.env.POLICY_AUDIT_APPEND_ORDER_RECEIPT+'.schema-archive.json';fs.writeFileSync(file,bytes,{flag:'wx'});assert.equal(sha(fs.readFileSync(file)),sha(bytes));assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),JSON.parse(bytes.toString('utf8')));return{path:file,sha256:sha(bytes),schema,completeReadableVerified:true};
}
module.exports={archiveOwnedSchema};
