'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const base=__dirname;
const patchPath=path.join(base,'signing-continuation-canonical-FINAL-20261006.patch');
const reviewPath=path.join(base,'signing-continuation-canonical-review-FINAL-20261006.json');
const functionPath=path.join(base,'signing-continuation-functions-20261006.ps1');
assert.equal(hash(fs.readFileSync(patchPath)),'e192602f278505f19334c2b53e24c86f94a4cb68b72bcfdbeb65c7e7b995d344');
assert.equal(hash(fs.readFileSync(reviewPath)),'e07a074ebdda3cecc970c3e6b809673df9c09599842e393443e75059deedda8e');
assert.equal(hash(fs.readFileSync(functionPath)),'692e663389828cb27befcb4aeaf8b5c160862f6342f6baa2cf3645df2a1c4446');
const before='"projects/$project/locations/$region/builds/$($Job.id)"';
const after='"projects/687844045024/locations/$region/builds/$($Job.id)"';
function replaceOne(text){assert.equal(text.split(before).length,2);return text.replace(before,()=>after);}
const patch=replaceOne(fs.readFileSync(patchPath,'utf8'));
const functions=replaceOne(fs.readFileSync(functionPath,'utf8'));
const review=JSON.parse(fs.readFileSync(reviewPath));
let count=0;
for(const r of review.exactReplacements) if(r.after.includes(before)){r.after=replaceOne(r.after);count++;}
assert.equal(count,1);
const target=fs.readFileSync(review.target,'utf8');
assert.equal(hash(Buffer.from(target)),review.originalSha256);
let source=target.replace(/\r\n/g,'\n');
for(const r of review.exactReplacements){assert.equal(source.split(r.before).length,2);source=source.replace(r.before,()=>r.after);}
review.modifiedNormalizedSha256=hash(source);
review.patch={path:path.join(base,'signing-continuation-canonical-FINAL02-20261006.patch'),sha256:hash(patch)};
review.functions={path:path.join(base,'signing-continuation-functions-FINAL02-20261006.ps1'),sha256:hash(functions)};
review.parentFinalPatch={path:patchPath,sha256:hash(fs.readFileSync(patchPath))};
review.onlyParentDelta={before,after,reason:'Actual authenticated Cloud Build resource names use the fixed project number 687844045024; the real validator independently authenticates its veyviz-staging mapping through projects describe before any admission.'};
review.originalProjectIdAndServiceAccountGuardsRetained=true;
for(const [name,bytes] of [
  ['signing-continuation-canonical-FINAL02-20261006.patch',patch],
  ['signing-continuation-functions-FINAL02-20261006.ps1',functions],
  ['signing-continuation-canonical-review-FINAL02-20261006.json',JSON.stringify(review,null,2)+'\n'],
  ['signing-validator-reconstructed-FINAL02-20261006.ps1',source],
])fs.writeFileSync(path.join(base,name),bytes,{flag:'wx'});
console.log(JSON.stringify({patch:review.patch,functions:review.functions,deltaCount:count,productEdits:0,cloudCalls:0}));
