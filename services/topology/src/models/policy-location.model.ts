import {Schema} from 'mongoose';

export const POLICY_LOCATION_HEAD='TopologyPolicyLocationHead',POLICY_LOCATION_REVISION='TopologyPolicyLocationRevision';
export const PolicyLocationHeadSchema=new Schema({tenantId:{type:String,required:true},locationId:{type:String,required:true},
  revision:{type:Number,required:true},revisionId:{type:String,required:true},payloadHash:{type:String,required:true},useFence:{type:Number,default:0}},
  {collection:'topology_policy_location_heads',versionKey:false,autoIndex:false,minimize:false});
PolicyLocationHeadSchema.index({tenantId:1,locationId:1},{unique:true,name:'policy_location_head_v1'});
export const PolicyLocationRevisionSchema=new Schema({tenantId:{type:String,required:true},locationId:{type:String,required:true},revision:{type:Number,required:true},
  revisionId:{type:String,required:true},commandId:{type:String,required:true},commandHash:{type:String,required:true},location:{type:Object,required:true}},
  {collection:'topology_policy_location_revisions',versionKey:false,autoIndex:false,minimize:false});
PolicyLocationRevisionSchema.index({tenantId:1,locationId:1,revision:1},{unique:true,name:'policy_location_revision_v1'});
PolicyLocationRevisionSchema.index({tenantId:1,commandId:1},{unique:true,name:'policy_location_command_v1'});

/** Registered with the Topology purge owner before this module is mounted. */
export const POLICY_LOCATION_PURGE_MODELS=[POLICY_LOCATION_HEAD,POLICY_LOCATION_REVISION] as const;
