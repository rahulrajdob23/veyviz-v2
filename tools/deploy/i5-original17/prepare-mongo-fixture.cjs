'use strict';
const fs=require('node:fs'),g=require('/workspace/tools/deploy/reports-image-update.cjs'),m=require('./ledger-migration.cjs');
const hooks=g.documents(fs.readFileSync('/workspace/ledger-fixture/hooks.before.yaml','utf8'));
const raw=fs.readFileSync(__dirname+'/ledger-index-authority.json'),migration=m.workspaceMigrationJob({hooks},{lease:{leaseId:'ledger-cloud-fixture-001'}},raw);
const script=migration.job.spec.template.spec.containers[0].args[0],prefix="cat >/tmp/apply-index-migrations.js <<'JS'\n",i=script.indexOf(prefix),j=script.indexOf('\nJS\n',i+prefix.length);if(i<0||j<0)throw Error('NATIVE_RUNNER_BOUNDARIES_CHANGED');
fs.writeFileSync('/workspace/results/fixture-runner.js',script.slice(i+prefix.length,j)+'\n');fs.writeFileSync('/workspace/results/fixture-authority.json',JSON.stringify({authority:migration.authorities[0].name,migrations:migration.authorities[0].migrations}));
