// Run in the approved Cloud source-check environment; no database or Helm command runs on the laptop.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const chart='deploy/helm/veyviz-hub',target=`${chart}/veyviz-staging-premium-shared-cost.yaml`;
const render=extra=>{const result=spawnSync('helm',['template','policy-location-check',chart,'--namespace','veyviz-staging','-f',`${chart}/values.yaml`,'-f',target,
  '-s','templates/mongodb-index-migrations.yaml',...extra],{encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(result.status,0,result.stderr);return yaml.loadAll(result.stdout).filter(Boolean)[0];};
test('staging admits exactly three add-only Topology named-location indexes without replacing existing authorities',()=>{
  const defaults=yaml.load(fs.readFileSync(`${chart}/values.yaml`,'utf8')),values=yaml.load(fs.readFileSync(target,'utf8'));
  assert.equal(defaults.mongodbIndexMigrations.policyLocationIndexes,false);assert.equal(values.mongodbIndexMigrations.policyLocationIndexes,true);
  assert.equal(Object.hasOwn(values.mongodbIndexMigrations,'authorities'),false);
  const job=render([]),script=job.spec.template.spec.containers[0].args[0];
  const begin="cat >/tmp/migrations-topology-policy-locations.json <<'JSON'\n",start=script.indexOf(begin);assert(start>=0);
  const end=script.indexOf('\nJSON\n',start);assert(end>start);
  const payload=JSON.parse(script.slice(start+begin.length,end));assert.equal(payload.authority,'topology-policy-locations');
  const migrations=payload.migrations;assert.equal(migrations.length,1);assert.equal(migrations[0].id,'20261105-topology-policy-locations-v1');assert.equal(migrations[0].addOnly,true);
  assert.deepEqual(migrations[0].collections,[{name:'topology_policy_location_heads',indexes:[{name:'policy_location_head_v1',key:[['tenantId',1],['locationId',1]],options:{unique:true}}]},
    {name:'topology_policy_location_revisions',indexes:[{name:'policy_location_revision_v1',key:[['tenantId',1],['locationId',1],['revision',1]],options:{unique:true}},
      {name:'policy_location_command_v1',key:[['tenantId',1],['commandId',1]],options:{unique:true}}]}]);
  assert.match(script,/TOPOLOGY_URI/);assert(script.includes('migrations-alerts.json'));
  for(const authority of defaults.mongodbIndexMigrations.authorities)assert(script.includes(`migrations-${authority.name}.json`));
  const disabled=render(['--set','mongodbIndexMigrations.policyLocationIndexes=false']);
  assert(!disabled.spec.template.spec.containers[0].args[0].includes('migrations-topology-policy-locations.json'));
});
