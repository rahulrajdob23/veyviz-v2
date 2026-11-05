import type {PipelineStage} from 'mongoose';
import {ref} from '@veyviz/contracts/dist/response-policy-v1';
import {RESPONSE_POLICY_COLLECTION} from './response-policy.store';

const rank=(value:unknown)=>({$switch:{branches:[{case:{$eq:[value,'critical']},then:4},
  {case:{$eq:[value,'high']},then:3},{case:{$eq:[value,'medium']},then:2}],default:1}});
/** Join before severity predicates, cursor, ordering and facets, using the full actor camera scope. */
export function responsePolicyResultStages(tenantId:string,authorizedCameraIds:string[]):PipelineStage[]{
  ref.parse(tenantId);const cameras=[...new Set(authorizedCameraIds.map(id=>ref.parse(id)))];
  return [
    {$lookup:{from:RESPONSE_POLICY_COLLECTION,let:{incident:'$id',tenant:'$tenantId'},pipeline:[
      {$match:{tenantId,kind:'incident-response',$expr:{$and:[
        {$eq:['$tenantId','$$tenant']},{$eq:['$data.incidentId','$$incident']},
        {$eq:['$data.view.tenantId','$$tenant']},{$eq:['$data.view.state','active']},
        {$cond:[{$isArray:'$data.view.registryIds'},{$and:[{$gt:[{$size:'$data.view.registryIds'},0]},
          {$setIsSubset:['$data.view.registryIds',{$literal:cameras}]}]},false]},
        {$cond:[{$isArray:'$data.view.incidentIds'},{$in:['$$incident','$data.view.incidentIds']},false]},
      ]}}},
      {$set:{responseRank:rank('$data.view.severity')}},
      {$sort:{responseRank:-1,'data.view.occurredAt':-1,'data.view.decisionId':1}},
      {$project:{_id:0,view:'$data.view',rank:'$responseRank'}},
    ],as:'_responsePolicyViews'}},
    {$set:{originalSeverity:'$severity',_responseOriginalRank:rank('$severity'),
      policyResponses:'$_responsePolicyViews.view',policyResponse:{$arrayElemAt:['$_responsePolicyViews.view',0]}}},
    {$set:{severityRank:{$max:['$_responseOriginalRank',{$ifNull:[{$max:'$_responsePolicyViews.rank'},0]}]}}},
    {$set:{severity:{$arrayElemAt:[['low','medium','high','critical'],{$subtract:['$severityRank',1]}]},
      summary:{$cond:[{$gte:[{$ifNull:[{$arrayElemAt:['$_responsePolicyViews.rank',0]},0]},'$_responseOriginalRank']},
        {$ifNull:['$policyResponse.explanation','$summary']},'$summary']}}},
    {$unset:['_responsePolicyViews','_responseOriginalRank']},
  ];
}
