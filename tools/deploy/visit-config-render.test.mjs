// Cloud source-check only; no local Helm execution.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';
const chart='deploy/helm/veyviz-hub';
const keys=['i3-visit-path-qualified','operations-visit-follow-up-qualified','operations-visit-camera-binding-qualified','operations-visit-policy-link-qualified'];
const flags=['I3_VISIT_PATH_QUALIFIED','OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED','OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED','OPERATIONS_VISIT_POLICY_LINK_QUALIFIED'];
const run=(template,extra=[])=>spawnSync('helm',['template','visit-gates',chart,'--namespace','veyviz-staging','-f',`${chart}/values.yaml`,'-f',`${chart}/veyviz-staging-premium-shared-cost.yaml`,'-s',`templates/${template}`,...extra],{encoding:'utf8',maxBuffer:16*1024*1024});
for(const [template,profile] of [['runtime-bundle.yaml','default'],['runtime-bundle-cost-cell.yaml','cost-cell']])test(`Visit gates render from real ${profile} values and default OFF`,()=>{
 const opt=['--set',`runtimeBundle.profile=${profile}`];const off=run(template,opt);assert.equal(off.status,0,off.stderr);const docs=yaml.loadAll(off.stdout).filter(Boolean),cm=name=>docs.find(x=>x.kind==='ConfigMap'&&x.metadata.name===name);assert.equal(cm('alerts-service-config').data[flags[0]],'false');for(const flag of flags.slice(1))assert.equal(cm('operations-ledger-config').data[flag],'false');
 const args=keys.flatMap(k=>['--set-string',`runtimePlaceholders.${k}=true`]),on=run(template,[...opt,...args]);assert.equal(on.status,0,on.stderr);const rows=yaml.loadAll(on.stdout).filter(Boolean),map=name=>rows.find(x=>x.kind==='ConfigMap'&&x.metadata.name===name);assert.equal(map('alerts-service-config').data[flags[0]],'true');for(const flag of flags.slice(1))assert.equal(map('operations-ledger-config').data[flag],'true');assert.notEqual(run(template,[...opt,'--set-string',`runtimePlaceholders.${keys[0]}=bogus`]).status,0);
});
