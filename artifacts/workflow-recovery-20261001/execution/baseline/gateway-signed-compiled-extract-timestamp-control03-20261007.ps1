param([string]$Base='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline')
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5'){throw 'root_engine_required'}
$sourcePath=Join-Path $Base 'gateway-signed-compiled-extract03-20261007.ps1'
$requestPath=Join-Path $Base 'gateway-signed-compiled-extract-request03-20261007.json'
$closurePath=Join-Path $Base 'gateway-extraction02-root-closed-20261007.json'
$request=Get-Content -LiteralPath $requestPath -Raw|ConvertFrom-Json
if((Get-FileHash -LiteralPath $sourcePath).Hash.ToLowerInvariant() -cne $request.extractor.sha256 -or (Get-FileHash -LiteralPath $closurePath).Hash.ToLowerInvariant() -cne $request.precedingExtractionClosure.sha256){throw 'source_or_actual_closure_pin_changed'}
$closure=Get-Content -LiteralPath $closurePath -Raw|ConvertFrom-Json
if($closure.startedAtParsedType -cne 'System.DateTime' -or $closure.startedAtTicks -ne 0 -or -not $closure.allIdentityAndIsolationPredicatesPassed -or $closure.copiedFiles -ne 0 -or -not $closure.removedWithoutForce){throw 'actual_root_closure_mismatch'}
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($sourcePath,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'extractor_parse_failed'}
foreach($name in @('Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer')){$function=$ast.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true);if(-not $function){throw 'actual_guard_missing'};. ([scriptblock]::Create($function.Extent.Text))}
$container=@'
{"Id":"190fe897960c6616a20b552f6feeacc232edebb0b9bfa359a00f8c2a209af8b8","Image":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Name":"/gateway-e675-compiled-extract03","Config":{"Labels":{"veyviz.extraction-owner":"signed-gateway-compiled-extraction-20261007","veyviz.extraction-request":"REQUEST_HASH"}},"State":{"Status":"created","Running":false,"StartedAt":"0001-01-01T00:00:00Z"},"RestartCount":0,"HostConfig":{"NetworkMode":"none","PortBindings":{}},"Mounts":[]}
'@|ConvertFrom-Json
$requestHash=(Get-FileHash -LiteralPath $requestPath).Hash.ToLowerInvariant()
$container.Config.Labels.'veyviz.extraction-request'=$requestHash
if($container.State.StartedAt -isnot [DateTime] -or $container.State.StartedAt.Ticks -ne $closure.startedAtTicks){throw 'native_Windows_Docker_timestamp_parse_not_reproduced'}
Assert-OwnedStoppedContainer $container $request $container.Id $container.Image $requestHash
if(-not (Test-NeverStartedTimestamp ([DateTimeOffset]::MinValue))){throw 'zero_DateTimeOffset_refused'}
foreach($timestamp in @([DateTime]::UtcNow,[DateTimeOffset]::UtcNow,'0001-01-01T00:00:00Z',$null)){
 if(Test-NeverStartedTimestamp $timestamp){throw 'nonzero_or_untyped_timestamp_accepted'}
}
$container.State.StartedAt=[DateTime]::UtcNow
$refused=$false;try{Assert-OwnedStoppedContainer $container $request $container.Id $container.Image $requestHash}catch{if($_.Exception.Message -cne 'exact_owned_never_started_container_required_no_cleanup_on_mismatch'){throw};$refused=$true}
if(-not $refused){throw 'started_container_not_refused'}
$result=[ordered]@{kind='signed-Gateway-native-parsed-timestamp-control03';passed=$true;engine=$PSVersionTable.PSVersion.ToString();actualClosure=$request.precedingExtractionClosure;extractor=$request.extractor;requestSha256=$requestHash;parsedDockerStartedAtType='System.DateTime';parsedDockerStartedAtTicks=0;zeroDateTimeAccepted=$true;zeroDateTimeOffsetAccepted=$true;nonzeroAndUntypedRefused=$true;fullOwnerGuardAccepted=$true;startedContainerRefused=$true;DockerCalls=0;containerStarts=0;localDistWrites=0}
$path=Join-Path $Base 'gateway-signed-compiled-extract-timestamp-control03-20261007.json'
$stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew);try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($result|ConvertTo-Json -Depth 20)+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
[pscustomobject]@{passed=$true;receiptPath=$path;receiptSha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant();DockerCalls=0}|ConvertTo-Json -Compress
