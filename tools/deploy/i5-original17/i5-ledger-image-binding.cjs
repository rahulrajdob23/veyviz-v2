'use strict';
// A successor may only select the Root-reviewed provider binding after independent official verification.
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const digest=x=>crypto.createHash('sha256').update(canonical(x)).digest('hex');
const SELECTED='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb';
const legacy=Object.freeze({kind:'i5-ledger-image-binding-v1',variant:'legacy_archived',sourceRevision:'f86c44ffb12efeffa08bbedd48aa6d777282cc8a',providerId:'e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05',floorDigest:'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee',activeDigest:'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'});
function select(scope,official){
 assert(scope&&typeof scope==='object'&&!Array.isArray(scope),'I5_IMAGE_SCOPE_REQUIRED');
 if(!Object.hasOwn(scope,'imageBinding')){assert(!Object.hasOwn(scope,'imageBindingSha256')&&official==null,'I5_IMAGE_LEGACY_BINDING_REFUSED');return legacy;}
 const b=scope.imageBinding;assert(b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).sort().join(',')==='activeDigest,floorDigest,kind,proofGeneration,proofSha256,providerId,requestSha256,sourceRevision,sourceTree,variant','I5_IMAGE_BINDING_FIELDS_REFUSED');
 assert.equal(b.kind,'i5-ledger-image-binding-v1','I5_IMAGE_BINDING_KIND_REFUSED');assert.equal(b.variant,'qualified_successor','I5_IMAGE_BINDING_VARIANT_REFUSED');
 assert.equal(scope.imageBindingSha256,SELECTED,'I5_IMAGE_SELECTED_SHA_CHANGED');assert.equal(digest(b),SELECTED,'I5_IMAGE_BINDING_CHANGED');
 assert(official&&canonical(official)===canonical(b),'I5_IMAGE_OFFICIAL_BINDING_CHANGED');return b;
}
module.exports={select,canonical,digest};