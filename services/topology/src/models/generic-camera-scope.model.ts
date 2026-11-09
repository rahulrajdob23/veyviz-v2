import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

@Schema({collection:'generic_camera_scope_tenant_guards',versionKey:false})
export class GenericCameraScopeTenantGuardEntity {
  @Prop({required:true}) tenantId!:string;
  @Prop({required:true,default:0}) version!:number;
  @Prop() activeCommandId?:string;
  @Prop({type:Date}) purgedAt?:Date;
}
export const GenericCameraScopeTenantGuardSchema=SchemaFactory.createForClass(GenericCameraScopeTenantGuardEntity);
GenericCameraScopeTenantGuardSchema.index({tenantId:1},{unique:true});
GenericCameraScopeTenantGuardSchema.index({activeCommandId:1,tenantId:1});

@Schema({collection:'generic_camera_scope_heads',versionKey:false})
export class GenericCameraScopeHeadEntity {
  @Prop({required:true}) tenantId!:string;
  @Prop({required:true}) registryId!:string;
  @Prop({required:true,default:0}) generation!:number;
}
export const GenericCameraScopeHeadSchema=SchemaFactory.createForClass(GenericCameraScopeHeadEntity);
GenericCameraScopeHeadSchema.index({tenantId:1,registryId:1},{unique:true});

@Schema({collection:'generic_camera_scope_commands',versionKey:false})
export class GenericCameraScopeCommandEntity {
  @Prop({required:true}) tenantId!:string;
  @Prop({required:true}) commandId!:string;
  @Prop({required:true}) requestHash!:string;
  @Prop({required:true}) operation!:string;
  @Prop({required:true}) targetId!:string;
  @Prop({required:true,enum:['reserved','blocked','applied','cancelled']}) phase!:'reserved'|'blocked'|'applied'|'cancelled';
  @Prop({required:true}) cohortDigest!:string;
  @Prop({type:[MongooseSchema.Types.Mixed],required:true}) members!:Array<{
    registryId:string;previousGeneration:number;reservedGeneration:number;beforeSemanticHash:string;
    beforeCanonicalScope?:unknown;beforeEnabled?:boolean;
  }>;
  // Minimal authenticated identity only. Never persist credentials or the raw mutation body.
  @Prop({type:MongooseSchema.Types.Mixed}) actor?:{principalType:string;principalId:string;requiredPermission?:string};
  @Prop({required:true}) createdAt!:number;
  @Prop() terminalAt?:number;
  @Prop({enum:['recovery_abort_unresolved']}) recoveryReason?:'recovery_abort_unresolved';
  @Prop({type:MongooseSchema.Types.Mixed}) confirmation?:unknown;
  @Prop({enum:['pending','delivered']}) confirmationStatus?:'pending'|'delivered';
  @Prop() confirmationOutboxSeq?:number;
}
export const GenericCameraScopeCommandSchema=SchemaFactory.createForClass(GenericCameraScopeCommandEntity);
GenericCameraScopeCommandSchema.index({tenantId:1,commandId:1},{unique:true});
GenericCameraScopeCommandSchema.index({tenantId:1,phase:1,createdAt:1,commandId:1});
GenericCameraScopeCommandSchema.index({tenantId:1,confirmationStatus:1,confirmationOutboxSeq:1});
GenericCameraScopeCommandSchema.index({confirmationStatus:1,confirmationOutboxSeq:1,_id:1});
GenericCameraScopeCommandSchema.index({phase:1,createdAt:1,commandId:1,_id:1});
