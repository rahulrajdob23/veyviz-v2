import type {Connection,ClientSession,Model} from 'mongoose';
import {selectAlertTypeForScope} from '@veyviz/shared/dist/domain/alert-type-scope';
import {normalizeRecipientContact} from '@veyviz/shared/dist/domain/notification-recipient';
import {AlertTypeEntity} from '../models/alert-type.model';
import {policyHash} from '../response-policy/response-policy.contract';
import type {ResponsePolicyTopologyScope} from '../response-policy/response-policy.topology-scope';
const severities=['low','medium','high','critical'] as const;
type Severity=typeof severities[number];
export class PolicyNotificationTypes {
  private readonly types:Model<AlertTypeEntity>;
  constructor(connection:Connection,private readonly topology:Pick<ResponsePolicyTopologyScope,'currentCameraContext'>){this.types=connection.model<AlertTypeEntity>(AlertTypeEntity.name);}
  async resolve(tenantId:string,registryIds:string[],typeKey:string,severity:Severity,session?:ClientSession){
    if(!registryIds.length||new Set(registryIds).size!==registryIds.length||registryIds.length>64)return null;
    const contexts=await Promise.all([...registryIds].sort().map(id=>this.topology.currentCameraContext(tenantId,id)));if(contexts.some(value=>!value))return null;
    const rows=await this.types.find({tenantId,key:typeKey}).sort({_id:1}).session(session??null).lean().exec();
    const selected=contexts.map(context=>context?selectAlertTypeForScope(rows,{cameraId:context.registryId,siteId:context.siteId,agentId:context.agentId,zoneId:context.zoneId,floorId:context.floorId}):null);
    if(selected.some(row=>!row||row.enabled===false||!!row.schedule||!severities.some(value=>value===row.defaultSeverity)))return null;
    let emails:Set<string>|undefined,whatsapp:Set<string>|undefined,levels:Set<Severity>|undefined;
    for(const row of selected){
      const configured=row!.notifications?.notifyOnSeverities;
      // Existing NotificationService treats absent severity filtering as all levels; [] explicitly sends none.
      const allowed=configured??severities;if(allowed.some(value=>!severities.includes(value)))return null;
      const nextLevels=new Set<Severity>(allowed);levels=levels?new Set([...levels].filter(value=>nextLevels.has(value))):nextLevels;
      const destinations=(channel:'email'|'whatsapp')=>new Set(allowed.includes(severity)?(row!.notifications?.[channel]??[]).filter(contact=>typeof contact==='string'&&!!contact.trim()).map(contact=>normalizeRecipientContact(channel,contact)):[]);
      const nextEmail=destinations('email'),nextWhatsapp=destinations('whatsapp');
      emails=emails?new Set([...emails].filter(value=>nextEmail.has(value))):nextEmail;
      whatsapp=whatsapp?new Set([...whatsapp].filter(value=>nextWhatsapp.has(value))):nextWhatsapp;
      if(session){const touched=await this.types.collection.updateOne({_id:row!._id,tenantId,key:typeKey,enabled:{$ne:false}},{$inc:{i3TypeDefaultsFence:1}},{session});if(touched.matchedCount!==1)return null;}
    }
    const cuts=selected.map(row=>({id:String(row!._id),key:row!.key,scope:row!.scope,enabled:row!.enabled,defaultSeverity:row!.defaultSeverity,
      notifications:row!.notifications??{},policyOwner:row!.policyOwner,policyRevision:row!.policyRevision}));
    const hash=policyHash([tenantId,typeKey,contexts,cuts]);return {typeKey,label:selected[0]!.label,defaultSeverity:selected[0]!.defaultSeverity!,
      revision:`type-defaults:${hash}`,hash,email:[...emails??[]].sort(),whatsapp:[...whatsapp??[]].sort(),notifyOnSeverities:severities.filter(value=>levels?.has(value)),cuts};
  }
  async choices(tenantId:string,registryIds:string[],allowed:ReadonlySet<string>,severity:Severity){
    if(registryIds.some(id=>!allowed.has(id)))throw new Error('response_policy_denied');
    const keys=await this.types.distinct('key',{tenantId});if(keys.length>200)throw new Error('notification_type_choices_unavailable');const choices=[];
    for(const key of keys.sort()){const current=await this.resolve(tenantId,registryIds,key,severity);if(!current)continue;
      choices.push({responseTypeKey:key,label:current.label,defaultSeverity:current.defaultSeverity,defaults:{revision:current.revision,hash:current.hash,
        emailCount:current.email.length,whatsappCount:current.whatsapp.length,notifyOnSeverities:current.notifyOnSeverities}});}
    return choices;
  }
}
