import test from 'node:test';
import assert from 'node:assert/strict';
import {visitPublicationSupported} from '../dist/visit-publication-guard-v1.js';
const rule={kind:'occurrence',selectorId:'native'},visit={kind:'occurrence',selectorId:'visit'};
const policy=root=>({selectors:[{id:'native',kind:'rule'},{id:'visit',kind:'external_alert'}],stages:[{condition:{kind:'expression',version:1,root}}]});
const permits=root=>visitPublicationSupported(policy(root),new Set(['visit']));
test('visitor occurrence needs a selected native contributor on every matching branch',()=>{
 assert.equal(permits({kind:'all',children:[rule,visit]}),true);
 assert.equal(permits({kind:'sequence',withinMs:300000,children:[rule,visit]}),true);
 assert.equal(permits({kind:'any',children:[rule,{kind:'all',children:[rule,visit]}]}),true);
 assert.equal(permits({kind:'any',children:[rule,visit]}),false);
 assert.equal(permits(visit),false);
});
test('visitor point cannot be used as a continuous duration',()=>{
 assert.equal(permits({kind:'all',children:[rule,{kind:'duration',selectorId:'visit',minimumMs:1000}]}),false);
 assert.equal(permits({kind:'event_delay',firstSelectorId:'native',secondSelectorId:'visit',minDelayMs:0,maxDelayMs:300000,secondMinimumDurationMs:1000}),false);
});
