'use strict';
// Capsule-local adaptation of reports-image-update.cjs workspace migration. Cloud qualification required.
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const clone=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b,code)=>assert.equal(canonical(a),canonical(b),code);
const LEDGER_SOURCE='e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05';
const LEDGER_MIGRATIONS_SHA='6c52cb1bb58a264f514d6a82a38cdb40b960b33c34988032b41af4af9fbb6c1a';
const EXACT_AUTHORITIES=[{"name":"operations-ledger-reservations","secretPath":"OPERATIONS_LEDGER_URI","migrations":[{"id":"20261103-operations-ledger-fact-reservations-v1","addOnly":true,"collections":[{"name":"operations_ledger_outbox_events","indexes":[{"name":"operations_ledger_fact_reservation_lookup","key":[["tenantId",1],["ledgerFactDelivery.body.cameraId",1],["ledgerFactDelivery.body.sourceEventIds",1]],"options":{"partialFilterExpression":{"ledgerFactDelivery.body.cameraId":{"$exists":true}}}},{"name":"operations_ledger_fact_reservation_state","key":[["tenantId",1],["ledgerFactDelivery.state",1]],"options":{"partialFilterExpression":{"ledgerFactDelivery.state":{"$exists":true}}}}]}]}]}];
function ledgerMigrations(raw){assert.equal(sha(raw),LEDGER_MIGRATIONS_SHA,'LEDGER_DECLARATIONS_CHANGED');const authorities=JSON.parse(raw.toString());same(authorities,EXACT_AUTHORITIES,'LEDGER_DECLARATIONS_NOT_EXACT');return authorities;}
const WORKSPACE_CREATE_ONLY_APPLY=`function applyMigration(database, migration) {
  const planned = [];
  for (const collection of migration.collections) {
    const handle = database.getCollection(collection.name), live = liveIndexesOf(handle);
    for (const declared of collection.indexes) {
      const key = buildKey(declared.key), options = declared.options || {};
      const named = live.find(index => index.name === declared.name);
      const collision = live.find(index => index.name !== declared.name && JSON.stringify(index.key) === JSON.stringify(key));
      const exact = index => sameSpec(index, key, options) && (!Object.hasOwn(index,'background') || index.background===true) && Object.keys(index).every(k => ['v','ns','name','key','background',...Object.keys(options)].includes(k));
      if (collision || (named && !exact(named))) throw new Error('workspace-index-spec-conflict collection=' + collection.name + ' index=' + declared.name);
      planned.push({handle, collection: collection.name, declared, key, options, named, exact});
    }
  }
  const changes = [];
  for (const step of planned) {
    if (!step.named) {
      step.handle.createIndex(step.key, Object.assign({}, step.options, {name: step.declared.name}));
      changes.push({collection: step.collection, index: step.declared.name, action: 'create', dropped: []});
    }
    const live = liveIndexesOf(step.handle).find(index => index.name === step.declared.name);
    if (!live || !step.exact(live)) throw new Error('workspace-index-readback-failed collection=' + step.collection + ' index=' + step.declared.name);
    print('workspace-index-readback ' + JSON.stringify({authority: payload.authority, collection: step.collection, index: live}));
  }
  return changes;
}
`;
function workspaceMigrationJob(parts,a,raw){
 const authorities=ledgerMigrations(raw),matches=parts.hooks.filter(d=>d.kind==='Job'&&d.metadata.name==='mongodb-index-migrations');assert.equal(matches.length,1,'WORKSPACE_EXISTING_RUNNER_REQUIRED');
 const job=clone(matches[0]),spec=job.spec.template.spec;same(spec.serviceAccountName,'mongodb','WORKSPACE_MIGRATION_SA_CHANGED');
 assert(spec.volumes.some(v=>v.name==='secret-manager-csi'&&v.csi?.driver==='secrets-store-gke.csi.k8s.io'&&v.csi?.volumeAttributes?.secretProviderClass==='mongodb-authority-secret-manager'),'WORKSPACE_MIGRATION_CSI_REQUIRED');
 assert.equal(spec.containers.length,1,'WORKSPACE_MIGRATION_SINGLE_CONTAINER_REQUIRED');const c=spec.containers[0];assert.equal(c.name,'migrate-indexes','WORKSPACE_MIGRATION_CONTAINER_CHANGED');assert.match(c.image,/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/mongodb@sha256:[a-f0-9]{64}$/,'WORKSPACE_MIGRATION_PINNED_IMAGE_REQUIRED');
 same(c.command,['/bin/sh','-ec'],'WORKSPACE_MIGRATION_COMMAND_CHANGED');assert.equal(c.args.length,1,'WORKSPACE_MIGRATION_RUNNER_REQUIRED');let script=c.args[0];
 const start=script.indexOf('function applyMigration(database, migration) {'),end=script.indexOf("const payload = JSON.parse",start),tail=script.indexOf("\nJS\n",end);assert(start>0&&end>start&&tail>end,'WORKSPACE_EXISTING_RUNNER_SHAPE_CHANGED');
 script=script.slice(0,start)+WORKSPACE_CREATE_ONLY_APPLY+script.slice(end,tail+4);
 // The unreachable old replacement helpers are removed too, so no dropIndex instruction reaches this Job.
 const restore=script.indexOf('function restoreIndexes(');if(restore>=0){const apply=script.indexOf('function applyMigration(',restore);assert(apply>restore,'WORKSPACE_RUNNER_HELPER_SHAPE_CHANGED');script=script.slice(0,restore)+script.slice(apply);}
 assert(!script.includes('.dropIndex('),'WORKSPACE_INDEX_DELETE_REFUSED');
 for(const authority of authorities){script+='cat >/tmp/migrations-'+authority.name+'.json <<\'JSON\'\n'+JSON.stringify({authority:authority.name,migrations:authority.migrations})+'\nJSON\nAUTHORITY_URI="$(cat /run/secrets/veyviz/'+authority.secretPath+')"\nMIGRATIONS_FILE=/tmp/migrations-'+authority.name+'.json mongosh "$AUTHORITY_URI" --quiet /tmp/apply-index-migrations.js\nunset AUTHORITY_URI\n';}
 script+='echo "workspace-index-migrations complete authorities=1"\n';c.args=[script];
 const name='ledger-reservation-indexes-'+sha(a.lease.leaseId+LEDGER_SOURCE).slice(0,16);job.metadata.name=name;delete job.metadata.namespace;for(const key of Object.keys(job.metadata.annotations||{}))if(key.startsWith('helm.sh/'))delete job.metadata.annotations[key];
 const locks=(c.env||[]).filter(e=>e.name==='LOCK_TIMEOUT_MINUTES');assert.equal(locks.length,1,'WORKSPACE_EXISTING_LOCK_TIMEOUT_REQUIRED');same(Object.keys(locks[0]).sort(),['name','value'],'WORKSPACE_LOCK_TIMEOUT_LITERAL_REQUIRED');
 // A reconciled new packet cannot acquire a stale lock while this Job can still write.
 locks[0].value='30';job.spec.backoffLimit=0;job.spec.activeDeadlineSeconds=1500;delete job.spec.ttlSecondsAfterFinished;return {name,job,authorities};
}
function workspaceMigrationReadback(log,authorities){
 const rows=log.split('\n').filter(s=>s.startsWith('workspace-index-readback ')).map(s=>JSON.parse(s.slice('workspace-index-readback '.length))),expected=[];
 assert(log.includes('workspace-index-migrations complete authorities=1'),'WORKSPACE_MIGRATION_COMPLETION_UNPROVED');
 for(const a of authorities)for(const m of a.migrations)for(const c of m.collections)for(const i of c.indexes)expected.push({authority:a.name,collection:c.name,index:i});
 assert.equal(rows.length,expected.length,'WORKSPACE_INDEX_READBACK_INCOMPLETE');
 for(const wanted of expected){const found=rows.filter(r=>r.authority===wanted.authority&&r.collection===wanted.collection&&r.index.name===wanted.index.name);assert.equal(found.length,1,'WORKSPACE_INDEX_READBACK_DUPLICATE');const live=clone(found[0].index);assert.equal(JSON.stringify(Object.entries(live.key)),JSON.stringify(wanted.index.key),'WORKSPACE_ORDERED_INDEX_KEY_CHANGED');assert(!Object.hasOwn(live,'background')||live.background===true,'WORKSPACE_BACKGROUND_METADATA_REFUSED');delete live.background;delete live.v;delete live.ns;same(live,{name:wanted.index.name,key:Object.fromEntries(wanted.index.key),...(wanted.index.options||{})},'WORKSPACE_FULL_INDEX_SPEC_CHANGED');}return rows;
}
function workspaceDispatchMigration(migration,chart,io){
 const releases=JSON.parse(io.helm('list','--filter','^'+migration.name+'$','--output=json'));assert(Array.isArray(releases),'WORKSPACE_MIGRATION_RELEASE_LIST_UNREADABLE');assert.equal(releases.length,0,'WORKSPACE_MIGRATION_PRIOR_ATTEMPT_REQUIRES_RECONCILIATION');
 // Names only: retained Helm records include statuses omitted by helm list; a bare Job is also a prior attempt.
 const secrets=io.kube('get','secrets','--selector=owner=helm,name='+migration.name,'--output=name');assert(typeof secrets==='string'&&secrets.trim()==='','WORKSPACE_MIGRATION_RETAINED_RELEASE_REQUIRES_RECONCILIATION');
 const jobs=io.kube('get','jobs','--field-selector=metadata.name='+migration.name,'--output=name');assert(typeof jobs==='string'&&jobs.trim()==='','WORKSPACE_MIGRATION_EXISTING_JOB_REQUIRES_RECONCILIATION');let actual,log;
 // A failed prerequisite retains the Job and additive database state. Main application rollback is separate.
 try{io.run('helm',['upgrade','--install',migration.name,chart,'--namespace=veyviz-staging','--no-hooks','--wait','--wait-for-jobs','--timeout','30m','--history-max','2'],{timeout:1900000});}
 finally{
  for(const [name,read]of [['workspace-index-migration.job.actual.private.json',()=>io.kube('get','job',migration.name,'--output=json')],['workspace-index-migration.log.private.txt',()=>io.kube('logs','job/'+migration.name,'--container=migrate-indexes','--timestamps=false')]])try{const raw=read();io.save(name,raw);if(name.endsWith('.json'))actual=JSON.parse(raw);else log=raw;}catch(e){io.save(name+'.retention-error.private.txt',e.stack||String(e));}
 }
 assert(actual?.status?.conditions?.some(c=>c.type==='Complete'&&c.status==='True'),'WORKSPACE_MIGRATION_JOB_NOT_COMPLETE');same(actual.spec.template.spec.containers[0].args,migration.job.spec.template.spec.containers[0].args,'WORKSPACE_MIGRATION_ACTUAL_SCRIPT_CHANGED');assert.equal(actual.spec.template.spec.containers[0].image,migration.job.spec.template.spec.containers[0].image,'WORKSPACE_MIGRATION_ACTUAL_IMAGE_CHANGED');
 assert.equal(typeof log,'string','WORKSPACE_MIGRATION_LOG_UNAVAILABLE');const readback=workspaceMigrationReadback(log,migration.authorities);io.save('workspace-index-migration.readback.json',readback);const proof={complete:true,planSha256:LEDGER_MIGRATIONS_SHA,release:migration.name,job:migration.name,jobUid:actual.metadata.uid,indexReadbackSha256:sha(canonical(readback)),automaticIndexDeletes:0};io.save('workspace-index-migration.proof.json',proof);return proof;
}

module.exports={ledgerMigrations,workspaceMigrationJob,workspaceMigrationReadback,workspaceDispatchMigration,WORKSPACE_CREATE_ONLY_APPLY};
