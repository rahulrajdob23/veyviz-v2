'use strict';
// Reuse the existing atomic controlled index; remote image adapter retains exact native profiles separately.
const assert=require('node:assert/strict'),c=require('./C04-common.cjs');
class NativeImageIndex extends c.WatchlistIndex {
 constructor(...args){super(...args);if(this.state.nativeProfiles){assert.deepEqual(Object.keys(this.state.people).sort(),Object.keys(this.state.nativeProfiles).sort());for(const [id,native]of Object.entries(this.state.nativeProfiles)){assert.equal(c.hash(native.person),native.profileSha);assert.equal(this.state.people[id].imageSha,native.imageSha);assert.equal(this.state.people[id].profileRevision,native.profileRevision);}}}
 persist(next){super.persist({...next,...this.pendingNative});}
 async receiveNative(data,readImage,snapshot=false){
  const raw=structuredClone(data),nativeProfiles=snapshot?{}:structuredClone(this.state.nativeProfiles??{}),materialized=structuredClone(data),people=snapshot?materialized.people:materialized.changes.filter(row=>row.type==='watchlist.person.upsert').map(row=>row.person);
  assert(Array.isArray(people));for(const person of people){assert.equal(person.attachments?.length,1,'controlled_index_supports_one_actual_face_per_profile');const native=structuredClone(person);if(person.enabled){const bytes=await readImage(native);assert(bytes.length<=2*1024*1024);person.attachments[0].url='data:image/png;base64,'+bytes.toString('base64');nativeProfiles[person.id]={person:native,profileSha:c.hash(native),profileRevision:Date.parse(native.updatedAt??native.createdAt),imageSha:c.hash(bytes)};}else delete nativeProfiles[person.id];}
  if(!snapshot)for(const row of materialized.changes)if(row.type==='watchlist.person.delete')delete nativeProfiles[row.personId];this.pendingNative={nativeProfiles,nativeResponseSha256:c.hash(raw)};let result;try{result=super.receive(materialized,snapshot);}finally{this.pendingNative=undefined;}assert.deepEqual(Object.keys(this.state.people).sort(),Object.keys(nativeProfiles).sort());if(snapshot)assert.deepEqual(Object.keys(nativeProfiles).sort(),raw.people.filter(row=>row.enabled).map(row=>row.id).sort());return{...result,eligibleProfiles:Object.keys(nativeProfiles).length,nativeResponseSha256:c.hash(raw),hubAppliedAcknowledgments:0};
 }
}
module.exports={NativeImageIndex};
