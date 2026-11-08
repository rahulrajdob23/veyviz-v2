import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {catalogEventBinding,validCatalogEventBinding} from './catalog-event-binding';
import {sourceCausalActionId,sourceFactId} from './notification-source-owner.contract';

describe('immutable generic catalog event binding',()=>{
  const fact={contractVersion:'alerts.source-actionable.v1' as const,id:sourceFactId('tenant','camera','event','exact_type'),tenantId:'tenant',registryId:'camera',eventId:'event',incidentId:'incident',typeKey:'custom',severity:'medium' as const,occurredAt:123,edge:'exact_type' as const,causalActionId:sourceCausalActionId('tenant','camera','event'),sourceRevision:1,routingAuthorityRef:'routing',routingRevision:1};
  const record={version:1 as const,fact,factHash:ruleEpisodeHash(fact),cutover:{controlRecordId:'control',controlHash:'a'.repeat(64),writerGeneration:1,throughJournalRevision:0}};
  const context={cameraId:'camera',siteId:'site'};
  const binding=catalogEventBinding({version:1,tenantId:'tenant',registryId:'camera',siteId:'site',eventId:'event',incidentId:'incident',sourceFactId:fact.id,sourceFactHash:record.factHash,catalogKey:'custom',catalogSemanticRevision:'b'.repeat(64),domainClass:'operational',selectionContext:context,selectionContextHash:ruleEpisodeHash(context)});
  const anchor={tenantId:'tenant',registryId:'camera',siteId:'site',eventId:'event',incidentId:'incident',typeKey:'custom',category:'operational',sourceRevision:1,occurredAt:123,severity:'medium'};
  it('requires the complete independently hashed source and scoped alert tuple',()=>{
    expect(validCatalogEventBinding(binding,record,anchor)).toBe(true);
    expect(validCatalogEventBinding({...binding,siteId:'foreign'},record,anchor)).toBe(false);
    expect(validCatalogEventBinding({...binding,digest:'c'.repeat(64)},record,anchor)).toBe(false);
    expect(validCatalogEventBinding(binding,{...record,factHash:'c'.repeat(64)},anchor)).toBe(false);
    expect(validCatalogEventBinding(binding,record,{...anchor,siteId:'foreign'})).toBe(false);
    expect(validCatalogEventBinding(binding,record,{...anchor,zoneId:'zone-a'})).toBe(false);
    const groupFact={...fact,edge:'group_open' as const},groupRecord={...record,fact:groupFact,factHash:ruleEpisodeHash(groupFact)};
    const {digest:unused,...bindingBody}=binding;void unused;
    const groupBinding=catalogEventBinding({...bindingBody,sourceFactHash:groupRecord.factHash});
    expect(validCatalogEventBinding(groupBinding,groupRecord,anchor)).toBe(false);
    expect(validCatalogEventBinding({...binding,selectionContext:undefined},record,anchor)).toBe(false);
  });
});
