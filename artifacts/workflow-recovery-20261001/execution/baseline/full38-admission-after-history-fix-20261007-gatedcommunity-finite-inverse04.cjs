'use strict';
// Exact finite inverse for a complete or interrupted native five-client reconciliation.
const assert=require('node:assert/strict'),{isDeepStrictEqual}=require('node:util'),crypto=require('node:crypto');
const names=['hub-api','hub-web','hub-mobile','hub-bridge','hub-mobile-native-direct'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const clone=v=>structuredClone(v);
const completeJSONSHA256=value=>crypto.createHash('sha256').update(JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)).digest('hex');
function fingerprint(snapshot){assert.equal(snapshot.realm,'gated-community');assert.deepEqual(snapshot.clients.map(c=>c.clientId),names);return{realm:snapshot.realm,clients:snapshot.clients.map(c=>c.absent?{clientId:c.clientId,absent:true,lookup:[]}:{clientId:c.clientId,id:c.id,representationSHA256:completeJSONSHA256(c.representation),mappersSHA256:completeJSONSHA256(c.mappers),defaultClientScopesSHA256:completeJSONSHA256(c.defaultClientScopes),optionalClientScopesSHA256:completeJSONSHA256(c.optionalClientScopes)})};}
function qualifyPartial(before,current,createdCustody){
  assert.equal(before.realm,'gated-community');assert.equal(current.realm,before.realm);
  assert.deepEqual(before.clients.map(c=>c.clientId),names);assert.deepEqual(current.clients.map(c=>c.clientId),names);
  assert.deepEqual(before.clients[4],{clientId:names[4],absent:true,lookup:[]});
  const ids=new Set(),operations=[];
  for(let i=0;i<4;i++){
    const old=before.clients[i],now=current.clients[i],expected=clone(old);assert(uuid.test(old.id)&&!ids.has(old.id));ids.add(old.id);
    assert.equal(old.representation.id,old.id);assert.equal(old.representation.clientId,names[i]);
    assert.equal(old.mappers.length,2);assert.deepEqual(old.mappers.map(m=>m.name).sort(),['hub-api-audience','realm-roles']);
    for(let j=0;j<old.mappers.length;j++){
      const original=old.mappers[j],after=clone(original);assert(uuid.test(original.id)&&!ids.has(original.id));ids.add(original.id);
      assert.equal(after.config['introspection.token.claim'],'true');delete after.config['introspection.token.claim'];
      if(after.name==='hub-api-audience'){assert.equal(after.config['userinfo.token.claim'],'false');delete after.config['userinfo.token.claim'];}
      const observed=now.mappers?.[j];
      if(isDeepStrictEqual(observed,original))continue;
      assert(isDeepStrictEqual(observed,after),'Mapper is neither complete original nor exact native planned post-state');
      expected.mappers[j]=clone(after);
      operations.push({method:'PUT',path:`realms/gated-community/clients/${old.id}/protocol-mappers/models/${original.id}`,body:clone(original),clientId:names[i],mapperId:original.id});
    }
    // Client GET omits mapper endpoint-expanded defaults in both before/planned states.
    // All its fields, including existing secrets, and both whole scope arrays stay exact.
    assert(isDeepStrictEqual(expected,now),'Unrelated client/secret/mapper/scope/field/order drift');
  }
  const native=current.clients[4];
  if(native.absent){assert.deepEqual(native,before.clients[4]);assert(!createdCustody);}
  else{
    assert(createdCustody,'Actual job-created UUID custody required only when native client exists');
    assert(uuid.test(native.id)&&!ids.has(native.id));
    assert.equal(createdCustody.createdId,native.id);assert.equal(createdCustody.expectedCreated.clientId,names[4]);
    assert.equal(createdCustody.expectedCreated.id,native.id);assert.equal(native.representation.id,native.id);
    assert.equal(native.representation.clientId,names[4]);
    assert(uuid.test(createdCustody.forwardJobUID));assert(/^[a-f0-9]{64}$/.test(createdCustody.creationEvidenceSHA256));
    assert(isDeepStrictEqual(native,createdCustody.expectedCreated),'Created-client whole admitted state differs');
    operations.push({method:'DELETE',path:`realms/gated-community/clients/${native.id}`,clientId:names[4]});
  }
  assert(operations.filter(o=>o.method==='PUT').length<=8);assert(operations.filter(o=>o.method==='DELETE').length<=1);
  return operations;
}
function nextState(state,operation,before){const next=clone(state),i=names.indexOf(operation.clientId);assert(i>=0);
  if(operation.method==='DELETE')next.clients[i]=clone(before.clients[i]);
  else{const j=next.clients[i].mappers.findIndex(m=>m.id===operation.mapperId);assert(j>=0);next.clients[i].mappers[j]=clone(operation.body);}
  return next;
}
function recoveryPayload(before,current,createdCustody,provenance){const operations=qualifyPartial(before,current,createdCustody),expected=[fingerprint(current)];let state=clone(current);
  for(const operation of operations){state=nextState(state,operation,before);expected.push(fingerprint(state));}assert(isDeepStrictEqual(state,before));
  return{...provenance,realm:'gated-community',beforeFingerprint:fingerprint(before),expectedFingerprints:expected,operations:operations.map(({method,path,body})=>({method,path,...(body?{body}: {})})),createdCustody:createdCustody?{createdId:createdCustody.createdId,forwardJobUID:createdCustody.forwardJobUID,creationEvidenceSHA256:createdCustody.creationEvidenceSHA256}:null,fullEndpointHashesIncludeSecretsAndUnknownFields:true,objectKeysOrdinal:true,arraysOrdered:true,clientSecretsCopied:false};
}
function validatePayload(packet){assert.equal(packet.realm,'gated-community');assert.equal(packet.clientSecretsCopied,false);assert(packet.operations.length<=9);assert.equal(packet.expectedFingerprints.length,packet.operations.length+1);
  const before=packet.beforeFingerprint;assert.equal(before.realm,'gated-community');assert.deepEqual(before.clients.map(c=>c.clientId),names);assert.deepEqual(before.clients[4],{clientId:names[4],absent:true,lookup:[]});
  const oldIDs=new Set(before.clients.slice(0,4).map(c=>c.id));assert.equal(oldIDs.size,4);for(const id of oldIDs)assert(uuid.test(id));
  for(const state of [before,...packet.expectedFingerprints]){assert.equal(state.realm,'gated-community');assert.deepEqual(state.clients.map(c=>c.clientId),names);for(let i=0;i<4;i++)assert.equal(state.clients[i].id,before.clients[i].id);for(const row of state.clients)if(!row.absent)for(const key of ['representationSHA256','mappersSHA256','defaultClientScopesSHA256','optionalClientScopesSHA256'])assert(/^[a-f0-9]{64}$/.test(row[key]));}
  const mapperIDs=new Set(),targets=new Set();let deletes=0,puts=0;
  for(let i=0;i<packet.operations.length;i++){
    const op=packet.operations[i],next=clone(packet.expectedFingerprints[i]);
    if(op.method==='PUT'){
      assert.equal(deletes,0);const m=/^realms\/gated-community\/clients\/([a-f0-9-]{36})\/protocol-mappers\/models\/([a-f0-9-]{36})$/.exec(op.path);assert(m&&oldIDs.has(m[1])&&uuid.test(m[2])&&!mapperIDs.has(m[2]));mapperIDs.add(m[2]);assert.equal(op.body.id,m[2]);assert(['realm-roles','hub-api-audience'].includes(op.body.name));assert(!targets.has(m[1]+'/'+op.body.name));targets.add(m[1]+'/'+op.body.name);puts++;
      const row=next.clients.find(c=>c.id===m[1]);row.mappersSHA256=packet.expectedFingerprints[i+1].clients.find(c=>c.id===m[1]).mappersSHA256;
    }else{
      assert.equal(op.method,'DELETE');assert.equal(i,packet.operations.length-1);deletes++;const created=packet.createdCustody;assert(created&&uuid.test(created.createdId)&&!oldIDs.has(created.createdId));assert(uuid.test(created.forwardJobUID)&&/^[a-f0-9]{64}$/.test(created.creationEvidenceSHA256));assert.equal(next.clients[4].id,created.createdId);assert.deepEqual(op,{method:'DELETE',path:'realms/gated-community/clients/'+created.createdId});next.clients[4]=clone(before.clients[4]);
    }
    assert(isDeepStrictEqual(next,packet.expectedFingerprints[i+1]),'Unexpected per-step owner change');
  }
  assert(puts<=8&&deletes<=1);assert(isDeepStrictEqual(packet.expectedFingerprints.at(-1),before));
}
module.exports={names,completeJSONSHA256,fingerprint,qualifyPartial,nextState,recoveryPayload,validatePayload};
