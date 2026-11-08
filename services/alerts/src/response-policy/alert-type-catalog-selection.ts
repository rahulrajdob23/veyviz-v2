import {z} from 'zod';
import {scoreAlertTypeScope} from '@veyviz/shared/dist/domain/alert-type-scope';
import type {AlertTypeEntity} from '../models/alert-type.model';
import {policyHash} from './response-policy.contract';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
export const CatalogSelectionContextSchema=z.object({cameraId:ref,siteId:ref,agentId:ref.optional(),floorId:ref.optional(),zoneId:ref.optional()}).strict();
export type CatalogSelectionContext=z.infer<typeof CatalogSelectionContextSchema>;
export function canonicalCatalogContext(value:CatalogSelectionContext):CatalogSelectionContext {
  const context=CatalogSelectionContextSchema.parse(value);
  return {cameraId:context.cameraId,siteId:context.siteId,...(context.agentId?{agentId:context.agentId}:{}),
    ...(context.floorId?{floorId:context.floorId}:{}),...(context.zoneId?{zoneId:context.zoneId}:{})};
}
export function eligibleCatalogEvent(value:{source?:string;cameraAdmitted:boolean;canonical:boolean;health:boolean;watchlistId?:string;type:string;payload:Record<string,unknown>}){
  const {payload}=value;
  return value.source==='external'&&value.cameraAdmitted&&!value.canonical&&!value.health&&!value.watchlistId&&
    value.type!=='watchlist_match'&&!isTestReplay({payload})&&!Object.prototype.hasOwnProperty.call(payload,'measurementRuleCounts')&&
    !['watchlistPersonId','personId','matchedPersonId','watchlist','watchlistPerson','matchedPerson'].some(key=>payload[key]!==undefined&&payload[key]!==null)&&
    ['watchlistHit','watchlist_match'].every(key=>payload[key]===undefined||payload[key]===false);
}
export const validCatalogTypeScope=(scope:AlertTypeEntity['scope'])=>scope===undefined||!!scope&&typeof scope==='object'&&!Array.isArray(scope)&&
  Object.entries(scope).every(([key,value])=>['siteIds','agentIds','floorIds','zoneIds','cameraIds'].includes(key)&&Array.isArray(value)&&value.every(item=>ref.safeParse(item).success));
// Keep the existing catalog revision formula: presentation fields and normalized defaults are excluded.
export const typeSemanticRevision=(type:AlertTypeEntity)=>policyHash({id:type.id,key:type.key,category:type.category,
  thresholds:type.thresholds,defaultSeverity:type.defaultSeverity,isDefault:type.isDefault,scope:type.scope,schedule:type.schedule,
  alertTags:type.alertTags,enabled:type.enabled,notifications:type.notifications,policyOwner:type.policyOwner});
export function selectUniqueCatalogType(rows:AlertTypeEntity[],tenantId:string,key:string,context:CatalogSelectionContext){
  CatalogSelectionContextSchema.parse(context);
  if(rows.length>1000||rows.some(row=>row.tenantId!==tenantId||row.key!==key||!validCatalogTypeScope(row.scope)))return null;
  const dimensions=[['cameraIds','cameraId'],['siteIds','siteId'],['agentIds','agentId'],['floorIds','floorId'],['zoneIds','zoneId']] as const;
  const candidates=rows.filter(row=>dimensions.every(([scopeKey,contextKey])=>{
    const allowed=row.scope?.[scopeKey],known=context[contextKey];
    return !allowed?.length||!known||allowed.includes(known);
  }));
  if(candidates.some(row=>dimensions.some(([scopeKey,contextKey])=>!!row.scope?.[scopeKey]?.length&&!context[contextKey])))return null;
  const scored=candidates.map(row=>scoreAlertTypeScope(row.scope,context)),best=Math.max(-1,...scored);
  if(best<0||scored.filter(score=>score===best).length!==1)return null;
  const row=candidates[scored.indexOf(best)];
  if(row.enabled===false||(row.enabled!==undefined&&typeof row.enabled!=='boolean')||!['operational','suspicious'].includes(row.category))return null;
  return row;
}
