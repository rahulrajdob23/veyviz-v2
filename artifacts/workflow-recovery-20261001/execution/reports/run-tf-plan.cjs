const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const result=spawnSync('terraform.exe',['-chdir=deploy/terraform/envs/prod','plan','-input=false','-lock=false','-refresh=false','-no-color','-var-file=../../../config/tenants/veyviz-staging.premium-shared-cost.tfvars.json'],{encoding:'utf8',windowsHide:true});
const output=(result.stdout||'')+(result.stderr||'')+(result.error?String(result.error):'');
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/reports/tf-signer-plan.log',output);
process.stdout.write(output.slice(-8000));
process.exitCode=result.status??1;
