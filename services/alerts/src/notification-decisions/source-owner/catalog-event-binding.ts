import {z} from 'zod';
import type {AlertTypeDefinition} from '@veyviz/shared';
import {CatalogSelectionContextSchema,type CatalogSelectionContext} from '../../response-policy/alert-type-catalog-selection';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {SourceFactRecordSchema,sourceCausalActionId,sourceFactId} from './notification-source-owner.contract';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export type CatalogEventSelection={definition:AlertTypeDefinition;revision:string;context:CatalogSelectionContext};
export type CatalogCaptureSelection={eligible:true;selection:CatalogEventSelection|null};
const body=z.object({version:z.literal(1),tenantId:ref,registryId:ref,siteId:ref,eventId:ref,incidentId:ref,sourceFactId:ref,
  sourceFactHash:hash,catalogKey:ref,catalogSemanticRevision:hash,domainClass:z.enum(['operational','security']),
  selectionContext:CatalogSelectionContextSchema,selectionContextHash:hash}).strict();
export const CatalogEventBindingSchema=body.extend({digest:hash}).strict();
export const CATALOG_EVENT_BINDING_KIND='i4.catalog-event-binding';
export function catalogEventBinding(input:z.infer<typeof body>){const parsed=body.parse(input);return CatalogEventBindingSchema.parse({...parsed,digest:ruleEpisodeHash(parsed)});}
export function validCatalogEventBinding(value:unknown,rawFact:unknown,anchor:{tenantId:string;registryId:string;siteId:string;agentId?:string;floorId?:string;zoneId?:string;eventId:string;incidentId:string;typeKey:string;category:string;sourceRevision:number;occurredAt:number;severity:string}):boolean{
  const binding=CatalogEventBindingSchema.safeParse(value),record=SourceFactRecordSchema.safeParse(rawFact);
  if(!binding.success||!record.success)return false;
  const {digest,...fields}=binding.data,fact=record.data.fact;
  return digest===ruleEpisodeHash(fields)&&fields.selectionContextHash===ruleEpisodeHash(fields.selectionContext)&&
    fields.tenantId===anchor.tenantId&&fields.tenantId===fact.tenantId&&fields.registryId===anchor.registryId&&fields.registryId===fact.registryId&&fields.registryId===fields.selectionContext.cameraId&&
    fields.siteId===fields.selectionContext.siteId&&fields.eventId===fact.eventId&&fields.incidentId===fact.incidentId&&
    fields.sourceFactId===fact.id&&fields.sourceFactHash===record.data.factHash&&record.data.factHash===ruleEpisodeHash(fact)&&
    fields.siteId===anchor.siteId&&fields.eventId===anchor.eventId&&fields.incidentId===anchor.incidentId&&fields.catalogKey===anchor.typeKey&&
    (['agentId','floorId','zoneId'] as const).every(key=>fields.selectionContext[key]===anchor[key])&&
    fact.sourceRevision===anchor.sourceRevision&&fact.occurredAt===anchor.occurredAt&&fact.severity===anchor.severity&&
    fact.id===sourceFactId(anchor.tenantId,anchor.registryId,anchor.eventId,'exact_type')&&fact.causalActionId===sourceCausalActionId(anchor.tenantId,anchor.registryId,anchor.eventId)&&
    fields.domainClass===(anchor.category==='operational'?'operational':anchor.category==='suspicious'?'security':null)&&
    fields.catalogKey===fact.typeKey&&fact.edge==='exact_type'&&!fact.origin;
}
