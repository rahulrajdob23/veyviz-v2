'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function verify(){
 const a=require('../analytics/Analytics-A09-canonical-remaining18-reviewed-admission-20261006.cjs'),build=a.reviewedBuild();
 const changes=[a.scopedDelta(),a.guardDelta(),a.webDelta(),a.navigationDelta()];
 assert.equal(build.receipt.webBuildId,'qhOdQaWweSjGmNXJ4Lbqr');
 for(const [file,expected]of build.pins)assert.equal(sha(fs.readFileSync(path.join(root,file))),expected,file);
 return {reviews:[{webBuildId:build.receipt.webBuildId,exactPins:build.pins.size},...changes.map(d=>({artifact:d.reference.path,sha256:d.reference.sha256}))],boundedRootLineage:true};
}
function retainedEntry(){return require('../applying-human/Applying-human-custody.cjs').retainedEntry();}
module.exports={verify,retainedEntry};
