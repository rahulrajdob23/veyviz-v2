import {Schema} from 'mongoose';
export const POLICY_COVERAGE_CURRENT_MODEL='PolicyCoverageCurrent';
export const POLICY_COVERAGE_JOURNAL_MODEL='PolicyCoverageJournal';
export const PolicyCoverageCurrentSchema=new Schema({tenantId:{type:String,required:true},registryId:{type:String,required:true},sequence:{type:Number,required:true},data:{type:Schema.Types.Mixed,required:true}}, {collection:'policy_coverage_current',strict:true,versionKey:false});
PolicyCoverageCurrentSchema.index({tenantId:1,registryId:1},{unique:true,name:'policy_coverage_current_scope_v1'});
export const PolicyCoverageJournalSchema=new Schema({tenantId:{type:String,required:true},registryId:{type:String,required:true},sequence:{type:Number,required:true},observationId:{type:String,required:true},data:{type:Schema.Types.Mixed,required:true}}, {collection:'policy_coverage_journal',strict:true,versionKey:false});
PolicyCoverageJournalSchema.index({tenantId:1,registryId:1,sequence:1},{unique:true,name:'policy_coverage_journal_scope_sequence_v1'});
PolicyCoverageJournalSchema.index({tenantId:1,observationId:1},{unique:true,name:'policy_coverage_journal_identity_v1'});
export const POLICY_COVERAGE_MODELS=[{name:POLICY_COVERAGE_CURRENT_MODEL,schema:PolicyCoverageCurrentSchema},{name:POLICY_COVERAGE_JOURNAL_MODEL,schema:PolicyCoverageJournalSchema}] as const;
