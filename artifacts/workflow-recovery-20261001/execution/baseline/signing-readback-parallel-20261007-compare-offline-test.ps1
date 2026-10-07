$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
function Assert($Condition,[string]$Message) { if (-not $Condition) { throw $Message } }
$driver=Join-Path $PSScriptRoot 'signing-readback-parallel-20261007-compare-root.ps1'
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($driver,[ref]$tokens,[ref]$parseErrors)
Assert ($parseErrors.Count -eq 0) 'driver parse refused'
foreach ($name in @('Get-ComparisonValidatorDirectories','Get-ComparisonValidatorProofs','ConvertTo-ComparisonTypedJson')) {
  $fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ $name)
  Assert ($fn.Count -eq 1) 'comparison dependency missing'
  Set-Item -LiteralPath "Function:$name" -Value $fn[0].Body.GetScriptBlock()
}
function Get-SigningContinuationHash([string]$Path) { (Get-FileHash -LiteralPath $Path).Hash.ToLowerInvariant() }
function Write-TestJson([string]$Path,$Document) { [IO.File]::WriteAllText($Path,($Document|ConvertTo-Json -Depth 100)) }
$c=[pscustomobject]@{schema=1;marker='offline only'}
$validatorDirectory=Join-Path $PSScriptRoot ('signing-readback-parallel-comparison-offline-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $validatorDirectory
$guidDirectory=Join-Path $validatorDirectory ('signing-validator-readback-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $guidDirectory
$objects=@(foreach($name in @('sbom','provenance','vulnerabilities')) {
  $path=Join-Path $guidDirectory "$name.json"; [IO.File]::WriteAllText($path,$name)
  [pscustomobject]@{uri="gs://offline/$name";generation='007';md5='offline-md5';sha256=(Get-SigningContinuationHash $path);metadataPath="$path.metadata";contentPath=$path}
})
$readback=[pscustomobject]@{key='CaseSensitive';buildId='Case-ID';sourceRevision='ABC123';status='SUCCESS';buildPath='serial-output';buildSHA256='exact-hash';objects=$objects;security=[pscustomobject]@{expiresAt='2099-01-01T00:00:00Z'}}
$request=[pscustomobject]@{job=[pscustomobject]@{key=$readback.key;id=$readback.buildId};continuation=$c;buildPath='own-build';originPath='own-origin';projectPath='own-project';outputDirectory='own-output';objects=$objects}
Write-TestJson (Join-Path $guidDirectory 'CaseSensitive.proof.request.json') $request
Write-TestJson (Join-Path $guidDirectory 'CaseSensitive.proof.result.json') @{valid=$true;proof=@{buildId=$readback.buildId;objects=$objects}}
Write-TestJson (Join-Path $guidDirectory 'report.json') @{allAdmitted=$true;results=@(@{admitted=$true});submittedIds=1;nativeSuccesses=1;cloudSubmissions=0;remoteObjectWrites=0;permissionsChanges=0;deployments=0}
$proofs=@(Get-ComparisonValidatorProofs @() @($readback))
Assert ($proofs.Count -eq 1 -and $proofs[0].directory -ceq $guidDirectory) 'fresh GUID proof custody failed'
$copy=$readback|ConvertTo-Json -Depth 100|ConvertFrom-Json; $copy.buildPath='parallel-output'
foreach($object in $copy.objects){$object.metadataPath='new-metadata';$object.contentPath='new-content'}
$baseline=ConvertTo-ComparisonTypedJson $readback Readback
Assert ($baseline -ceq (ConvertTo-ComparisonTypedJson $copy Readback)) 'allowed output paths were not normalized'
foreach($name in @('buildId','sourceRevision','buildSHA256')){
  $modified=$copy|ConvertTo-Json -Depth 100|ConvertFrom-Json; $modified.$name=$modified.$name.ToLowerInvariant()+'changed'
  Assert ($baseline -cne (ConvertTo-ComparisonTypedJson $modified Readback)) "identity/source hash removed: $name"
}
$copy.objects[0].generation='008'
Assert ($baseline -cne (ConvertTo-ComparisonTypedJson $copy Readback)) 'generation removed'
$copy.objects[0].generation='007';$copy.security.expiresAt='2099-01-02T00:00:00Z'
Assert ($baseline -cne (ConvertTo-ComparisonTypedJson $copy Readback)) 'security expiry removed'
$requestCopy=$request|ConvertTo-Json -Depth 100|ConvertFrom-Json
foreach($name in @('buildPath','originPath','projectPath','outputDirectory')){$requestCopy.$name='changed-output-path'}
Assert ((ConvertTo-ComparisonTypedJson $request Request) -ceq (ConvertTo-ComparisonTypedJson $requestCopy Request)) 'validator project/capture output path normalization failed'
$duplicate=Join-Path $validatorDirectory ('signing-validator-readback-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $duplicate
Write-TestJson (Join-Path $duplicate 'CaseSensitive.proof.request.json') $request
$failure=$null;try{$null=Get-ComparisonValidatorProofs @() @($readback)}catch{$failure=$_.Exception.Message}
Assert ($failure -ceq 'Comparison fresh validator GUID ownership ambiguous or missing.') 'ambiguous proof directory was accepted'
$pairs=@(@($readback,$copy,'Readback'),@($request,$requestCopy,'Request'),@($proofs[0].result,$proofs[0].result,'Proof'),@($proofs[0].report,$proofs[0].report,'Report'))
Assert ($pairs.Count -eq 4 -and ($pairs|ForEach-Object {$_[2]}) -join ',' -ceq 'Readback,Request,Proof,Report') 'typed pair iteration flattened'
Write-Output ('PASS: offline typed normalization preserves identity/source/hash/generation/expiry; fresh GUID custody; ambiguity refusal. No native/cloud calls. Fixtures: '+$validatorDirectory)
