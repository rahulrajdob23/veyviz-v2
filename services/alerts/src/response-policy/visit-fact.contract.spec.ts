import {PolicyFactSchema} from './response-policy.contract';
import {externalFact} from './response-policy.test-fixtures';
describe('visit occurrence provenance schema — owner authorization remains separate',()=>{
  const hash='a'.repeat(64),value=()=>({...externalFact(),status:'observed_occurrence',historicalVisitOccurrence:{receiptKey:'visit-receipt',receiptHash:hash,deadlineAt:externalFact().occurredAt-1,visitVersion:1,visitCycleId:'visit-cycle',bindingHash:hash}});
  it('retains a discrete operational point without turning it into task or health evidence',()=>{
    const valid=PolicyFactSchema.parse(value());expect(valid.historicalVisitOccurrence?.visitCycleId).toBe('visit-cycle');
    for(const changed of [{...valid,domainClass:'health'},{...valid,kind:'ledger_overdue'}, {...valid,clockVerified:false},
      {...valid,firstSeenAt:valid.occurredAt-1},{...valid,historicalCoverage:{}},{...valid,taskCycleId:'task-cycle'},
      {...valid,historicalVisitOccurrence:{...valid.historicalVisitOccurrence,deadlineAt:valid.occurredAt+1}},
      {...valid,historicalVisitOccurrence:{...valid.historicalVisitOccurrence,visitVersion:0}}])expect(PolicyFactSchema.safeParse(changed).success).toBe(false);
    expect(PolicyFactSchema.parse(externalFact())).toEqual(externalFact());
  });
});
