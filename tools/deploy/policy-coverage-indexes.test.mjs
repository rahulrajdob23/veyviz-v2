// Cloud source-check only; no local Helm or database execution.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';
const chart='deploy/helm/veyviz-hub',target=`${chart}/veyviz-staging-premium-shared-cost.yaml`;
const run=extra=>spawnSync('helm',['template','coverage-index-check',chart,'--namespace','veyviz-staging','-f',`${chart}/values.yaml`,'-f',target,'-s','templates/mongodb-index-migrations.yaml',...extra],{encoding:'utf8',maxBuffer:8*1024*1024});
const render=extra=>{const r=run(extra);assert.equal(r.status,0,r.stderr);return yaml.loadAll(r.stdout).filter(Boolean)[0].spec.template.spec.containers[0].args[0];};
const payload=(script,name)=>{const begin=`cat >/tmp/migrations-${name}.json <<'JSON'\n`,start=script.indexOf(begin);assert(start>=0);const end=script.indexOf('\nJSON\n',start);assert(end>start);return JSON.parse(script.slice(start+begin.length,end));};
test('coverage route adds exactly five named Analytics indexes and preserves existing authorities',()=>{
 const defaults=yaml.load(fs.readFileSync(`${chart}/values.yaml`,'utf8')),values=yaml.load(fs.readFileSync(target,'utf8'));
 assert.equal(defaults.mongodbIndexMigrations.policyCoverageIndexes,false);assert.equal(defaults.mongodbIndexMigrations.ledgerAcceptanceIndexes,false);assert.equal(values.mongodbIndexMigrations.policyCoverageIndexes,true);
 const script=render([]),p=payload(script,'analytics-policy-coverage');assert.equal(p.authority,'analytics-policy-coverage');assert.equal(p.migrations.length,1);assert.equal(p.migrations[0].id,'20261106-analytics-policy-coverage-v1');assert.equal(p.migrations[0].addOnly,true);
 assert.deepEqual(p.migrations[0].collections,[{name:'policy_coverage_current',indexes:[{name:'policy_coverage_current_scope_v1',key:[['tenantId',1],['registryId',1]],options:{unique:true}}]},
 {name:'policy_coverage_journal',indexes:[{name:'policy_coverage_journal_scope_sequence_v1',key:[['tenantId',1],['registryId',1],['sequence',1]],options:{unique:true}},{name:'policy_coverage_journal_identity_v1',key:[['tenantId',1],['observationId',1]],options:{unique:true}}]},
 {name:'policy_coverage_delivery',indexes:[{name:'policy_coverage_delivery_episode_v1',key:[['tenantId',1],['registryId',1],['sourceId',1],['episodeId',1]],options:{unique:true}},{name:'policy_coverage_delivery_due_v1',key:[['data.status',1],['nextAttemptAt',1],['_id',1]],options:{}}]}]);
 assert.match(script.slice(script.indexOf('migrations-analytics-policy-coverage.json'),script.indexOf('MIGRATIONS_FILE=',script.indexOf('migrations-analytics-policy-coverage.json'))),/AUTHORITY_URI=\"\$\(cat \/run\/secrets\/veyviz\/ANALYTICS_URI\)\"/);assert(script.includes('migrations-topology-policy-locations.json'));assert(!script.includes('migrations-ledger-acceptance-due.json'));for(const a of defaults.mongodbIndexMigrations.authorities)assert(script.includes(`migrations-${a.name}.json`));
 assert(!render(['--set','mongodbIndexMigrations.policyCoverageIndexes=false']).includes('migrations-analytics-policy-coverage.json'));
});
test('Ledger index is separate, add-only and disabled unless explicitly selected',()=>{
 const script=render(['--set','mongodbIndexMigrations.ledgerAcceptanceIndexes=true']),p=payload(script,'ledger-acceptance-due');assert.equal(p.authority,'ledger-acceptance-due');assert.equal(p.migrations.length,1);assert.equal(p.migrations[0].id,'20261106-ledger-acceptance-due-v1');assert.equal(p.migrations[0].addOnly,true);
 assert.deepEqual(p.migrations[0].collections,[{name:'operations_ledger_events',indexes:[{name:'operations_ledger_acceptance_due',key:[['tenantId',1],['task.state',1],['task.nextAcceptanceCheckAt',1],['id',1]]}]}]);assert.match(script.slice(script.indexOf('migrations-ledger-acceptance-due.json'),script.indexOf('MIGRATIONS_FILE=',script.indexOf('migrations-ledger-acceptance-due.json'))),/AUTHORITY_URI=\"\$\(cat \/run\/secrets\/veyviz\/OPERATIONS_LEDGER_URI\)\"/);
});
test('Analytics outbox installation is additive and targets only the Analytics authority', () => {
  const filename = 'migrations-analytics-outbox-claim.json';
  assert.ok(!render([]).includes(filename));
  const script = render(['--set', 'mongodbIndexMigrations.analyticsOutboxClaimIndexes=true']);
  const p = payload(script, 'analytics-outbox-claim');
  assert.equal(p.authority, 'analytics-outbox-claim');
  assert.deepEqual(p.migrations, [{
    id: '20261130-analytics-outbox-claim-v1', addOnly: true,
    collections: [{ name: 'analytics_business_outbox', indexes: [
      { name: 'analytics_outbox_tenant_pending_priority', key: [['tenantId', 1], ['status', 1], ['priority', 1], ['nextAttemptAt', 1], ['_id', 1]] },
      { name: 'analytics_outbox_tenant_expired_urgent', key: [['tenantId', 1], ['status', 1], ['command', 1], ['claimExpiresAt', 1], ['_id', 1]] },
    ] }],
  }]);
  const compared = script.slice(script.indexOf(filename), script.indexOf('MIGRATIONS_FILE=', script.indexOf(filename)));
  assert.ok(compared.includes('/run/secrets/veyviz/ANALYTICS_URI'));
});
test('nonboolean index flags fail closed',()=>{for(const name of ['policyCoverageIndexes','ledgerAcceptanceIndexes','analyticsOutboxClaimIndexes'])assert.notEqual(run(['--set-string',`mongodbIndexMigrations.${name}=true`]).status,0);});
