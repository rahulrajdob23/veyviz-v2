'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function admitPins(descriptor,originalPacket){
 if(descriptor.candidateBinding?.head==='ca3e0df5d75328ddda6256c5b43eadce64235e09')return require('./Analytics-A02-ca3e0df5d-candidate-gate-20261005.cjs').admitPins(descriptor,originalPacket);
 assert.equal(descriptor.readyThreeFlows?.authorized,true,'candidate_three_flows_not_approved');
 assert.equal(descriptor.readyThreeFlows.previouslyConsumed,6);assert.equal(descriptor.readyThreeFlows.requested,3);assert(Number.isInteger(descriptor.readyThreeFlows.used)&&descriptor.readyThreeFlows.used>=0&&descriptor.readyThreeFlows.used<=3);
 const binding=descriptor.candidateBinding;assert.equal(binding.finalized,true);const bytes=fs.readFileSync(path.resolve(root,binding.reviewedPacket.path));assert.equal(sha(bytes),binding.reviewedPacket.sha256,'candidate_review_packet_changed');
 assert.equal(binding.humanApproval?.directHumanApproval,true,'candidate_direct_human_approval_required');assert.equal(binding.humanApproval.packetSha256,binding.reviewedPacket.sha256);
 const review=JSON.parse(bytes);assert.equal(review.originalApprovedPacket.sha256,'4c0038cb87bc05576e35ea58d3155f6693a9909eaff5f0d9b12f11daf8f2754a');assert.equal(review.scope.additionalCodeSignins,3);assert.equal(review.scope.newIdentities,0);assert.equal(review.scope.newFixtures,0);assert.equal(review.scope.newJWTSigningKeys,0);assert.equal(review.scope.sameSiteRoleReadAdditions,42);assert.equal(review.scope.borrowW06Budget,false);
 const custodyBytes=fs.readFileSync(path.resolve(root,review.candidateCustody.path));assert.equal(sha(custodyBytes),review.candidateCustody.sha256,'candidate_custody_changed');const custody=JSON.parse(custodyBytes);
 assert.equal(custody.originalApprovedPacketSHA,review.originalApprovedPacket.sha256);assert.equal(custody.candidateHead,review.candidateHead);assert.equal(custody.webBuildId,review.webBuildId);
 const map=new Map();for(const row of custody.originalApprovalPinDeltas){assert.equal(map.has(row.path),false,'duplicate_candidate_delta');assert.equal(originalPacket.sourcePins.find(pin=>pin.path===row.path)?.sha256,row.beforeSha256,'candidate_unknown_original_pin');assert.match(row.afterSha256,/^[a-f0-9]{64}$/);assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.afterSha256,'candidate_pin_changed:'+row.path);map.set(row.path,row.afterSha256);}
 assert.equal(descriptor.freeze.sha256,review.freeze.sha256);assert.equal(sha(fs.readFileSync(path.resolve(root,review.freeze.path))),review.freeze.sha256,'candidate_freeze_changed');
 return map;
}
module.exports={admitPins};
