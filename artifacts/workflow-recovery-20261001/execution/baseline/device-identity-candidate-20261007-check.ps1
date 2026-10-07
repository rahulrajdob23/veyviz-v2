$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$source=Join-Path $PSScriptRoot 'device-identity-candidate-20261007-extract.ps1'
$reused=Join-Path $PSScriptRoot 'gateway-signed-compiled-extract03-20261007.ps1'
foreach($file in @($reused,$source)){
 $tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
 if($errors.Count){throw 'extractor_parser_failed'}
 foreach($name in @('Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer','Assert-DeviceStopped','Extraction-Delta')){
  $definition=$ast.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true)
  if($definition){. ([scriptblock]::Create($definition.Extent.Text))}
 }
}
$request=@{containerName='device-identity-6e242-compiled-extract01';owner='device-identity-candidate-20261007'};$id='a'*64;$image='sha256:'+('b'*64);$hash='c'*64
$fixture='{"Id":"ID","Image":"IMAGE","Name":"/device-identity-6e242-compiled-extract01","Config":{"Labels":{"veyviz.extraction-owner":"device-identity-candidate-20261007","veyviz.extraction-request":"HASH"}},"State":{"Status":"created","Running":false,"StartedAt":"0001-01-01T00:00:00Z"},"RestartCount":0,"HostConfig":{"NetworkMode":"none","ReadonlyRootfs":true,"PortBindings":{}},"Mounts":[]}'.Replace('ID',$id).Replace('IMAGE',$image).Replace('HASH',$hash)
Assert-DeviceStopped ($fixture|ConvertFrom-Json) $request $id $image $hash
$mutations=@({param($x)$x.Id='d'*64},{param($x)$x.Image='wrong'},{param($x)$x.Name='/retained'},{param($x)$x.Config.Labels.'veyviz.extraction-owner'='other'},{param($x)$x.Config.Labels.'veyviz.extraction-request'='other'},{param($x)$x.State.Running=$true},{param($x)$x.State.StartedAt=[DateTime]::UtcNow},{param($x)$x.HostConfig.NetworkMode='bridge'},{param($x)$x.HostConfig.ReadonlyRootfs=$false},{param($x)$x.Mounts=@(@{Source='retained'})},{param($x)$x.HostConfig.PortBindings=@{'7007/tcp'=@()}})
foreach($mutation in $mutations){$container=$fixture|ConvertFrom-Json;& $mutation $container;$refused=$false;try{Assert-DeviceStopped $container $request $id $image $hash}catch{$refused=$true};if(-not $refused){throw 'unsafe_stopped_container_accepted'}}
$delta=@(Extraction-Delta @(@{key='legal';path='unchanged.js';sha256='a'},@{key='legal';path='changed.js';sha256='a'},@{key='contracts';path='removed.js';sha256='a'}) @(@{key='legal';path='unchanged.js';sha256='a'},@{key='legal';path='changed.js';sha256='b'},@{key='shared';path='added.js';sha256='a'}))
if($delta.Count -ne 3 -or @($delta|Where-Object kind -CEQ 'changed').Count -ne 1 -or @($delta|Where-Object kind -CEQ 'added').Count -ne 1 -or @($delta|Where-Object kind -CEQ 'removed').Count -ne 1){throw 'raw_delta_identity_failed'}
[pscustomobject]@{passed=$true;guardRefusals=$mutations.Count;rawDeltaKindsPassed=$true;DockerCalls=0;runtimeExecuted=$false}|ConvertTo-Json -Compress
