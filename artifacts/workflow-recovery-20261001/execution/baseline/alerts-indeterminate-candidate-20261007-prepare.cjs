const fs = require('node:fs');
const crypto = require('node:crypto');
const base = 'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/';
const prefix = base + 'alerts-indeterminate-candidate-20261007-';
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const pin = p => ({path:p,sha256:hash(p)});
const write = (p,s) => fs.writeFileSync(p,typeof s==='string'?s:JSON.stringify(s,null,2)+'\n',{flag:'wx'});
const prior = JSON.parse(fs.readFileSync(base+'alerts-indeterminate-native-readback-20261007-candidate-request.json'));
const original = JSON.parse(fs.readFileSync(base+'device-identity-candidate-20261007-request.json'));
const oldDigest='6e242bedcbeb71b6bb16aec3c9de691eefc8f54408a36581503fbbce52116383';
let script = fs.readFileSync(base+'device-identity-candidate-20261007-extract.ps1','utf8')
 .replaceAll(oldDigest,prior.imageRef.split('@sha256:')[1]).replaceAll('device-identity-service','alerts-service')
 .replaceAll('device-identity-6e242-compiled-extract01','alerts-d022-compiled-extract01')
 .replaceAll('acceptance-device-identity-6e242-compiled-20261007-extract01','acceptance-alerts-d022-compiled-20261007-extract01')
 .replaceAll('device-identity-candidate-20261007','alerts-indeterminate-candidate-20261007')
 .replaceAll('DEVICE_IDENTITY_BYTE_EXTRACTION_LEASE','ALERTS_BYTE_EXTRACTION_LEASE')
 .replaceAll('Assert-DeviceStopped','Assert-AlertsStopped')
 .replace("$PSCommandPath -cne $request.extractor.path","-not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($PSCommandPath),[IO.Path]::GetFullPath($request.extractor.path))")
 .replaceAll('d73ea101-2ad1-49cd-8361-dadbea7f5297','d93f31d6-6fa3-46e3-a574-d5c7acb96147')
 .replaceAll('$request.nativeSbom,$request.beforeInventory','$request.nativeSbom,$request.nativeProvenance,$request.terminalEvidence,$request.priorRequest,$request.beforeInventory')
 .replace("if(-not $Container.HostConfig.ReadonlyRootfs)","if(-not $Container.HostConfig.ReadonlyRootfs -or $Container.HostConfig.Memory -ne 134217728 -or $Container.HostConfig.NanoCpus -ne 250000000)")
 .replace("@('/app/dist|device','/app/node_modules/@veyviz/contracts/dist|contracts','/app/package.json|device-package.json','/app/node_modules/@veyviz/contracts/package.json|contracts-package.json')","@('/app/dist|alerts','/app/node_modules/@veyviz/contracts/dist|contracts','/app/node_modules/@veyviz/shared/dist|shared','/app/package.json|alerts-package.json','/app/node_modules/@veyviz/contracts/package.json|contracts-package.json','/app/node_modules/@veyviz/shared/package.json|shared-package.json')")
 .replace("'--read-only','--network=none'","'--read-only','--memory=128m','--cpus=0.25','--network=none'");
const probeStart=script.indexOf(' foreach($probe in @('),probeEnd=script.indexOf(' $mappings=',probeStart);
if(probeStart<0||probeEnd<0)throw Error('exact_template_probe_span_missing');
script=script.slice(0,probeStart)+script.slice(probeEnd);
script=script.replace("candidateClassBytesPending=$true","candidateGuardBytesPending=$true");
const guardCapture = ` $guardFiles=@();foreach($guard in $request.guardFiles){$candidate=Join-Path $output $guard.relativePath;$text=Get-Content -LiteralPath $candidate -Raw;$predicates=@();foreach($predicate in $guard.predicates){$predicates+=@{name=$predicate.name;pattern=$predicate.pattern;present=[regex]::IsMatch($text,$predicate.pattern)}};$guardFiles+=@{nativePath=$guard.nativePath;candidatePath=$candidate;sha256=(Extract-Hash $candidate);bytes=(Get-Item -LiteralPath $candidate).Length;predicates=$predicates}}
 Extract-WriteNew (Join-Path $output 'critical-compiled-guards.json') @{imageRef=$imageRef;files=$guardFiles;allCriticalPredicatesPresent=(@($guardFiles|ForEach-Object {$_.predicates}|Where-Object {-not $_.present}).Count -eq 0);runtimeExecuted=$false;aliasBound=$false;literalChecksAreNotRuntimeProof=$true}
 $receipt.guardFiles=$guardFiles
`;
script=script.replace(' $mappings=',guardCapture+' $mappings=');
// Capture missing predicates without discarding extraction evidence; qualification remains separate.
write(prefix+'extract.ps1',script);
const mappings=[{key:'alerts',path:'E:/vw/veyviz-mobile-app-v2/services/alerts/dist'},{key:'contracts',path:'E:/vw/veyviz-mobile-app-v2/libs/contracts/dist'},{key:'shared',path:'E:/vw/veyviz-mobile-app-v2/libs/shared/dist'}];
const collector=`$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$helper='${original.reusedHelper.path.replaceAll('\\\\','/')}'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors);if($errors.Count){throw 'helper_parse_failed'}
foreach($name in @('Extract-Hash','Extract-WriteNew','Compiled-Inventory')){$definition=$ast.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true);if(-not $definition){throw 'function_missing'};. ([scriptblock]::Create($definition.Extent.Text))}
$mappings='${JSON.stringify(mappings)}'|ConvertFrom-Json
Extract-WriteNew '${prefix}physical-before.json' @{files=@(Compiled-Inventory $mappings);runtimeExecuted=$false;DockerCalls=0}
`;
write(prefix+'collect.ps1',collector);
write(prefix+'draft.json',{...prior,mappings,extractor:pin(prefix+'extract.ps1'),collector:pin(prefix+'collect.ps1')});
console.log(JSON.stringify({createdSourceOnly:true,extractor:pin(prefix+'extract.ps1'),collector:pin(prefix+'collect.ps1'),DockerCalls:0}));
