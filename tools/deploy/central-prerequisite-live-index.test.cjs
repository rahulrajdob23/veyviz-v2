'use strict';
// Cloud-only: render the real chart before exercising the existing authority validator.
const test=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process'),yaml=require('js-yaml');
const live=require('./central-prerequisite-live-index.cjs'),index=require('./central-prerequisite-index.cjs');
const values='deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml';
function render(args){const r=cp.spawnSync('helm',args,{encoding:'utf8',maxBuffer:32*1024*1024});assert.equal(r.status,0,'CENTRAL_FIXTURE_HELM_RENDER_FAILED');const jobs=yaml.loadAll(r.stdout).filter(x=>x?.kind==='Job'&&x.metadata?.name==='mongodb-index-migrations');assert.equal(jobs.length,1);return jobs[0].spec.template.spec.containers.find(x=>x.name==='migrate-indexes').args[0];}
test('real staging render includes all thirteen reviewed indexes and requires the visit authority',()=>{
 const args=live.migrationRenderArgs(values),script=render(args),authorities=index.authoritiesFromScript(script);
 assert.equal(authorities.length,4);assert.equal(authorities.flatMap(a=>a.migrations.flatMap(m=>m.collections.flatMap(c=>c.indexes))).length,13);
 const visitFlag='mongodbIndexMigrations.visitArrivalIndexes=true',without=args.slice();assert.equal(without.filter(x=>x===visitFlag).length,1);without[without.indexOf(visitFlag)]='mongodbIndexMigrations.visitArrivalIndexes=false';
 assert.throws(()=>index.authoritiesFromScript(render(without)),/CENTRAL_MIGRATION_AUTHORITY_REQUIRED/);
});
