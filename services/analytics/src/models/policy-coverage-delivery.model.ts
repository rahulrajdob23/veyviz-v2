import {Schema} from 'mongoose';
export const POLICY_COVERAGE_DELIVERY_MODEL='PolicyCoverageDelivery';
export const PolicyCoverageDeliverySchema=new Schema({tenantId:{type:String,required:true},registryId:{type:String,required:true},sourceId:{type:String,required:true},
 episodeId:{type:String,required:true},sequence:{type:Number,required:true},nextAttemptAt:{type:Date,required:true},data:{type:Schema.Types.Mixed,required:true}},
 {collection:'policy_coverage_delivery',strict:true,versionKey:false});
PolicyCoverageDeliverySchema.index({tenantId:1,registryId:1,sourceId:1,episodeId:1},{unique:true,name:'policy_coverage_delivery_episode_v1'});
PolicyCoverageDeliverySchema.index({'data.status':1,nextAttemptAt:1,_id:1},{name:'policy_coverage_delivery_due_v1'});
