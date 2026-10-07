const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=__dirname,collector=path.join(root,'capture-native-iam-creation-receipts-20261008-cli02.cjs'),fixture=path.join(root,'native-iam-collector-cli02-unadmitted-control-plan.json');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.writeFileSync(fixture,JSON.stringify({rootReviewed:false})+'\n',{flag:'wx'});
const sha=hash(fixture),rows=[];
for(const [name,args,refusal] of [
 ['named_reaches_unadmitted_plan',['--plan',fixture,'--sha256',sha],'false !== true'],
 ['original_positional_reaches_same_plan',[fixture,sha],'false !== true'],
 ['missing_named_sha',['--plan',fixture],'collector_cli_arguments_refused'],
 ['duplicate_named_plan',['--plan',fixture,'--plan',sha],'collector_cli_arguments_refused'],
 ['unexpected_extra_argument',['--plan',fixture,'--sha256',sha,'extra'],'collector_cli_arguments_refused'],
 ['malformed_sha',['--plan',fixture,'--sha256','invalid'],'collector_cli_arguments_refused']]){
 const result=cp.spawnSync(process.execPath,[collector,...args],{encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:16384});
 assert.equal(result.status,1);assert(result.stderr.includes(refusal));assert.equal(result.stdout,'');rows.push({name,exitCode:result.status,expectedRefusal:refusal,passed:true});
}
const source=fs.readFileSync(collector,'utf8');assert(source.indexOf('assert.equal(plan.rootReviewed, true);')<source.indexOf("cp.spawnSync('kubectl'"));
const report={kind:'actual-native-collector-cli02-only-controls',collector:{path:collector,sha256:hash(collector)},fixture:{path:fixture,sha256:sha},node:process.version,rows,passed:true,cloudCalls:0,observerStarted:false,planValidationBeforeAnyCloudRequest:true};
const output=path.join(root,'native-iam-collector-cli02-control-20261008.actual.json');fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({output,sha256:hash(output),passed:true,controls:rows.length,cloudCalls:0}));
