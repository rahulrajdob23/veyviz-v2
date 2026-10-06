param([Parameter(Mandatory)][string]$PacketPath,[Parameter(Mandatory)][string]$OutputPath)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$executor=Join-Path $PSScriptRoot 'gateway-only-root-signing-executor-20261007.ps1'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($executor,[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'executor parse failure'}
foreach($function in $ast.EndBlock.Statements|Where-Object{$_ -is [Management.Automation.Language.FunctionDefinitionAst]}){. ([scriptblock]::Create($function.Extent.Text))}
$packet=Get-Content -LiteralPath $PacketPath -Raw|ConvertFrom-Json
Assert-OneGateway $packet
function Refuses($Mutate){$copy=$packet|ConvertTo-Json -Depth 100|ConvertFrom-Json;& $Mutate $copy;$refused=$false;try{Assert-OneGateway $copy}catch{$refused=$true};if(-not $refused){throw 'unsafe mutation accepted'}}
Refuses {param($x)$x.record.imageRef=$x.record.imageRef.Replace('e675','e676')};Refuses {param($x)$x.record.originBuildId='00000000-0000-0000-0000-000000000000'};Refuses {param($x)$x.record.sourceRevision='0'*40};Refuses {param($x)$x.releaseConfigDigest='sha256:'+('0'*64)};Refuses {param($x)$x.record.classification='mirrored-support'};Refuses {param($x)$x.serviceAccount='wrong'};Refuses {param($x)$x.kmsKey='wrong'};Refuses {param($x)$x.submissionBudget=2}
# Execute the actual canonical substitution constructor and record-source resolver; no native command.
$controller=Join-Path $packet.repoRoot 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$canonical=[Management.Automation.Language.Parser]::ParseFile($controller,[ref]$tokens,[ref]$errors)
$assignment=@($canonical.FindAll({param($n)$n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -ceq '$substitutions' -and $n.Right.Extent.Text.Contains('"_IMAGE_REF=')},$true));if($assignment.Count -ne 1){throw 'canonical substitution constructor boundary missing'}
$helper=[Management.Automation.Language.Parser]::ParseFile((Join-Path $packet.repoRoot 'tools/deploy/operator-assertion-rotation.ps1'),[ref]$tokens,[ref]$errors)
$resolver=@($helper.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Resolve-RecordSourceRevision'},$true));if($resolver.Count -ne 1){throw 'native record-source resolver missing'}
. ([scriptblock]::Create($resolver[0].Extent.Text))
$record=$packet.record;$recordSourceRevision=Resolve-RecordSourceRevision -RunSourceRevision $packet.sourceCommit -Record $record;$kmsKeyRef=$packet.kmsKey;$SourceUri=$packet.sourceUri;$ReleaseServiceAccount=$packet.serviceAccount;$ReleaseConfigDigest=$packet.releaseConfigDigest;$EvidenceBucket=$packet.evidenceBucket;$evidencePrefix="release-evidence/$($packet.runId)/continuations/$($packet.signingAttemptId)/api-gateway"
. ([scriptblock]::Create($assignment[0].Extent.Text))
$nativeArguments=Signing-Arguments $packet;if($nativeArguments[7] -cne '--substitutions='+$substitutions){throw 'canonical substitution bytes changed'}
$Execute=$false;$snapshot=Get-ActualGatewayConfiguration $packet.configCollector;if($Execute -or $snapshot.config.digest -cne $packet.releaseConfigDigest -or $snapshot.source.commit -cne $packet.sourceCommit -or -not $snapshot.source.clean -or @($snapshot.config.files).Count -ne 123){throw 'native configuration/mode isolation failed'}
$origin=Get-Content -LiteralPath $packet.originBuild.path -Raw|ConvertFrom-Json;$registry=Get-Content -LiteralPath $packet.registryReadback.path -Raw|ConvertFrom-Json;Assert-Origin $packet $origin $registry
$badOrigin=$origin|ConvertTo-Json -Depth 100|ConvertFrom-Json;$badOrigin.substitutions._SOURCE_REVISION='0'*40;$refused=$false;try{Assert-Origin $packet $badOrigin $registry}catch{$refused=$true};if(-not $refused){throw 'mismatched native origin accepted'}
$result=[ordered]@{kind='one-Gateway-signing-source-control';passed=$true;executorSha256=(Hash $executor);packetSha256=(Hash $PacketPath);exactCanonicalSubstitutionConstructorExecuted=$true;nativeRecordSourceResolverExecuted=$true;nativeActualConfigDigest=$snapshot.config.digest;inputFiles=123;actualCleanSourceCommit=$snapshot.source.commit;collectorExecuteCannotChangePreparationMode=$true;exactRecordedNativeOrigin=$origin.id;imageDigest=$origin.results.images[0].digest;imageOriginSourceConfigClassIdentityKmsBudgetMutationsRefused=8;nativeOriginSourceMismatchRefused=$true;unchangedSigningPolicySHA256=$packet.signingConfig.sha256;nativeCloudCalls=0;paidSubmissions=0;proofEligible=$false;terminalAuthenticatedProofRequired=$true;full38ReleaseChainStillRequired=$true}
Write-New $OutputPath $result
$result|ConvertTo-Json -Depth 5 -Compress
