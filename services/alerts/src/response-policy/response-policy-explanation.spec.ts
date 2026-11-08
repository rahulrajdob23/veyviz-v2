import {formatResponsePolicyExplanation,formatResponsePolicyV2Explanation,type ResponseExplanationFact} from '@veyviz/contracts/dist/response-policy-explanation-v1';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {policy} from './response-policy.test-fixtures';
const facts:ResponseExplanationFact[]=[{id:'entry',incidentId:'entry-incident',eventId:'entry-event',registryId:'camera-a',sourceId:'entry',episodeId:'entry-episode',
  eventName:'Unauthorized entry',sourceAt:1000,confirmedAt:1000,originalSeverity:'medium',locationName:'Rear door'},
 {id:'loss',incidentId:'health-incident',eventId:'health-event',registryId:'camera-a',sourceId:'loss',episodeId:'loss-episode',
  eventName:'Observed camera coverage loss',sourceAt:241000,confirmedAt:541000,originalSeverity:'medium',locationName:'Rear door'}];
const configured=()=>{const p=policy();p.name='Rear-door security response';p.selectors=['entry','loss'].map(id=>({id,kind:'external_alert' as const,sourceId:id,domainClass:'operational' as const,registryIds:['camera-a']}));
  p.stages[0].severity='critical';return p;};
describe('committed response explanation templates',()=>{
 it('formats V2 ordered timing without inventing a window for unrestricted conditions',()=>{
  const {windowMs:unused,...base}=configured();void unused;
  const stage={...base.stages[0],condition:{kind:'expression',version:2,root:{kind:'sequence',timing:{kind:'unrestricted'},children:[
    {kind:'occurrence',selectorId:'entry'},{kind:'occurrence',selectorId:'loss'}]}}};
  const v2=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',clear:'manual',stages:[stage]});
  const text=formatResponsePolicyV2Explanation(v2,stage.id,facts);expect(text).toContain('in order');expect(text).not.toContain('within');
  const bounded=ResponsePolicyV2Schema.parse({...v2,stages:[{...stage,condition:{...stage.condition,root:{...stage.condition.root,timing:{kind:'within',durationMs:300000}}}}]});
  expect(formatResponsePolicyV2Explanation(bounded,stage.id,facts)).toContain('within 5 minutes');
 });
 it('uses original openings and the selected response, independently of delayed confirmation',()=>{const p=configured();
  p.stages[0].condition={kind:'expression',version:1,root:{kind:'event_delay',firstSelectorId:'entry',secondSelectorId:'loss',minDelayMs:1,maxDelayMs:300000}};
  const before=JSON.stringify(facts),text=formatResponsePolicyExplanation(p,p.stages[0].id,facts);
  expect(text).toContain('Observed camera coverage loss followed Unauthorized entry by 4 minutes between recorded openings (within 5 minutes)');
  expect(text).toContain('Rear-door security response selected Critical priority');expect(text).not.toContain('minimum');expect(JSON.stringify(facts)).toBe(before);
 });
 it('keeps optional minimum delay distinct from within maximum and marks reminders',()=>{const p=configured();
  p.stages[0].condition={kind:'expression',version:1,root:{kind:'event_delay',firstSelectorId:'entry',secondSelectorId:'loss',minDelayMs:300000,maxDelayMs:600000}};
  const text=formatResponsePolicyExplanation(p,p.stages[0].id,facts,'reminder');expect(text).toContain('within 10 minutes, minimum 5 minutes');expect(text).toContain('separately configured reminder');
 });
 it('renders duration and distinct recurring occurrences without counting duplicate evidence twice',()=>{const p=configured();p.stages[0].condition={kind:'duration',selectorId:'loss',minimumMs:60000};
  expect(formatResponsePolicyExplanation(p,p.stages[0].id,facts)).toContain('continued for at least 1 minute');
  p.stages[0].condition={kind:'recurrences',selectorId:'entry',minimum:2};
  const input=[facts[0],{...facts[0],id:'retry'},{...facts[0],id:'next',eventId:'next-event',episodeId:'next-episode'}];
  expect(formatResponsePolicyExplanation(p,p.stages[0].id,input)).toContain('occurred 2 distinct times (required 2)');
 });
 it('renders nested all/any/sequence, selected values including zero, and corroboration',()=>{const p=configured();const leaf={kind:'occurrence' as const,selectorId:'entry'};
  p.stages[0].condition={kind:'expression',version:1,root:{kind:'all',children:[leaf,{kind:'any',children:[leaf,{kind:'sequence',withinMs:300000,children:[leaf,{kind:'occurrence',selectorId:'loss'}]}]}]}};
  const text=formatResponsePolicyExplanation(p,p.stages[0].id,[{...facts[0],value:0,unit:'people'},facts[1]]);expect(text).toContain('recorded value 0 people');expect(text).toContain(' or ');expect(text).toContain('in that order within 5 minutes');
  p.stages[0].condition={kind:'corroboration',selectorIds:['entry','loss'],ordered:false,independent:true,withinMs:300000};
  expect(formatResponsePolicyExplanation(p,p.stages[0].id,facts)).toContain('Unauthorized entry and Observed camera coverage loss corroborated');
 });
});
