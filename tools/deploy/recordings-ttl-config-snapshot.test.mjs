// Cloud source check: run the actual collector against an isolated configuration tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';

test('release configuration binds both migration assets and every Helm Files extension',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'veyviz-ttl-config-'));
  const root=path.join(dir,'source'),script=path.join(dir,'check.ps1');
  const put=(name,text='fixture')=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
  const base=['cloudbuild.images.yaml','cloudbuild.external-images.yaml','cloudbuild.sign-image.yaml','tools/deploy/render-greenfield-target-profile.mjs',
    'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json','deploy/terraform/envs/prod/backend-veyviz-staging.hcl','deploy/config/environments/veyviz-staging.json',
    'cloudbuild.web-preflight.yaml','cloudbuild.manifest-preflight.yaml','cloudbuild.tailscale-derived.yaml','docker/tailscale-operator/Dockerfile','docker/tailscale-proxy/Dockerfile'];
  base.forEach(name=>put(name));
  const locks=['deploy/terraform/bootstrap-project/.terraform.lock.hcl','deploy/terraform/bootstrap-state/.terraform.lock.hcl','deploy/terraform/envs/prod/.terraform.lock.hcl'];
  locks.forEach(name=>put(name));
  for(const name of ['deploy/terraform/bootstrap-project','deploy/terraform/bootstrap-state','deploy/terraform/modules','deploy/helm/tailscale-operator'])fs.mkdirSync(path.join(root,name),{recursive:true});
  const assets=['deploy/helm/veyviz-hub/files/recordings/20261108-recording-export-recovery-ttl.mjs','deploy/helm/veyviz-hub/files/recordings/run-export-ttl.mjs','deploy/helm/veyviz-hub/files/nested/other.bin'];
  assets.forEach(name=>put(name));
  put('deploy/terraform/envs/prod/.terraform/modules/generated/main.tf','not-consumed');
  for(const name of ['A.bin','_first.bin','z.bin'])put('deploy/helm/veyviz-hub/files/'+name);
  const externalA=path.join(dir,'external-a','same.yaml'),externalB=path.join(dir,'external-b','same.yaml');
  for(const file of [externalA,externalB]){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'overlay');}
  const quote=value=>value.replaceAll("'","''");
  fs.writeFileSync(script,`$ErrorActionPreference='Stop'; Set-StrictMode -Version 2.0
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${quote(path.resolve('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'))}',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Source grammar invalid'}
$functions=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true))
foreach($name in @('Get-Sha256Digest','Get-TextSha256Digest','Get-ReleaseConfigSnapshot')){$fn=@($functions|Where-Object Name -CEQ $name)[0];Set-Item -LiteralPath ('Function:'+$name) -Value $fn.Body.GetScriptBlock()}
$repoRoot='${quote(root)}';$terraformDir=Join-Path $repoRoot 'deploy/terraform/envs/prod';$tailscaleChartPath=Join-Path $repoRoot 'deploy/helm/tailscale-operator'
$firstPartyCloudBuildConfigPath=Join-Path $repoRoot '${base[0]}';$externalCloudBuildConfigPath=Join-Path $repoRoot '${base[1]}';$signingCloudBuildConfigPath=Join-Path $repoRoot '${base[2]}';$targetRendererPath=Join-Path $repoRoot '${base[3]}'
$tfvarsPath=Join-Path $repoRoot '${base[4]}';$backendPath=Join-Path $repoRoot '${base[5]}';$targetInputPath=Join-Path $repoRoot '${base[6]}';$ProjectBootstrapTfvarsPath='';$RuntimeValuesPath='';$ReviewedRuntimeCustodyPath=''
$before=Get-ReleaseConfigSnapshot
if(@($before.files|Where-Object path -Match '(^|/)\\.terraform/').Count){throw 'Generated Terraform input was included'}
$ordinal=[string[]]@($before.files.path);[Array]::Sort($ordinal,[StringComparer]::Ordinal)
if(($ordinal -join "\n") -cne ($before.files.path -join "\n")){throw 'Logical snapshot entries are not ordinal sorted'}
$savedCulture=[Globalization.CultureInfo]::CurrentCulture
try{foreach($name in @('en-US','tr-TR')){
 [Globalization.CultureInfo]::CurrentCulture=[Globalization.CultureInfo]::GetCultureInfo($name)
 $observed=Get-ReleaseConfigSnapshot
 if(($observed|ConvertTo-Json -Compress -Depth 8) -cne ($before|ConvertTo-Json -Compress -Depth 8)){throw 'Host culture changed snapshot identity'}
}}finally{[Globalization.CultureInfo]::CurrentCulture=$savedCulture}
foreach($asset in @(${[...assets,...locks].map(name=>`'${name}'`).join(',')})){
 $file=Join-Path $repoRoot $asset;$entry=@($before.files|Where-Object path -CEQ $asset)
 if($entry.Count -ne 1 -or $entry[0].sha256 -cne (Get-Sha256Digest $file)){throw 'Consumed asset not bound'}
 [IO.File]::WriteAllText($file,'changed');$after=Get-ReleaseConfigSnapshot
 if($after.digest -ceq $before.digest){throw 'Consumed asset change invisible'}
 [IO.File]::WriteAllText($file,'fixture');if((Get-ReleaseConfigSnapshot).digest -cne $before.digest){throw 'Snapshot does not restore'}
}
$ProjectBootstrapTfvarsPath='${quote(externalA)}';$RuntimeValuesPath='${quote(externalB)}'
$refused=$false;try{$null=Get-ReleaseConfigSnapshot}catch{$refused=$true}
if(-not $refused){throw 'Duplicate external logical paths were admitted'}
$ProjectBootstrapTfvarsPath='';$RuntimeValuesPath=''
if((Get-ReleaseConfigSnapshot).digest -cne $before.digest){throw 'Snapshot bindings did not restore'}
'BOUND_ALL_HELM_FILES'
`);
  try{const result=spawnSync('pwsh',['-NoProfile','-File',script],{encoding:'utf8',timeout:30000});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'BOUND_ALL_HELM_FILES');}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
