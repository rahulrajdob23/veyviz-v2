$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$prefix='iam-bootstrap-build-20261008-r02'
$helper=Join-Path $PSScriptRoot "$prefix-command.ps1"
$packet=Join-Path $PSScriptRoot "$prefix-PREPARED.json"
$pwsh=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$root=Join-Path $PSScriptRoot "$prefix-check-fixtures"
if(Test-Path -LiteralPath $root){throw 'immutable test attempt already exists'}
New-Item -ItemType Directory -Path $root|Out-Null
$results=[Collections.Generic.List[object]]::new()
function SHA($f){(Get-FileHash -LiteralPath $f).Hash.ToLowerInvariant()}
function Record($name,$passed){if(-not $passed){throw "control failed: $name"};$results.Add([pscustomobject]@{control=$name;passed=$true})}
function Variant($name,$edit,$expected,[switch]$Execute){
 $p=Get-Content -LiteralPath $packet -Raw|ConvertFrom-Json
 & $edit $p
 $f=Join-Path $root "$name.json"
 [IO.File]::WriteAllText($f,($p|ConvertTo-Json -Depth 100)+"`n",[Text.UTF8Encoding]::new($false))
 $args=@('-NoProfile','-File',$helper,'-PacketPath',$f,'-RootReviewedPacketSHA256',(SHA $f))
 if($Execute){$args+='-Execute'}
 $out=@(& $pwsh @args 2>&1);$exit=$LASTEXITCODE
 Record $name ($exit -ne 0 -and ($out -join "`n") -match [regex]::Escape($expected))
}
$dry=@(& $pwsh -NoProfile -File $helper -PacketPath $packet -RootReviewedPacketSHA256 (SHA $packet) 2>&1)
if($LASTEXITCODE -ne 0){throw ($dry -join "`n")}
$dryJson=($dry -join "`n")|ConvertFrom-Json
Record 'actual-dry-run-one-iam-source-config' ($dryJson.preparedOnly -and $dryJson.build.Count -eq 1 -and $dryJson.build[0] -ceq 'iam-service' -and $dryJson.canonicalSteps -eq 3 -and $dryJson.arguments -contains '--revision=e26c058cff96ffa6c74691eee7a5e996a2860471')
$out=@(& $pwsh -NoProfile -File $helper -PacketPath $packet -RootReviewedPacketSHA256 ('0'*64) 2>&1)
Record 'packet-hash-tamper-refused' ($LASTEXITCODE -ne 0 -and ($out -join "`n") -match 'reviewed packet changed')
Variant 'extra-image-refused' {$args[0].ExpectedBuildImages='iam-service,web'} 'exact reviewed single-service target required'
Variant 'wrong-project-refused' {$args[0].project='wrong-target'} 'exact reviewed single-service target required'
Variant 'wrong-source-refused' {$args[0].sourceCommit='870cd5bf5a05a77c23a130f42edde2c62bcd5f67'} 'exact reviewed single-service target required'
Variant 'config-digest-refused' {$args[0].releaseConfig.digest='sha256:'+('0'*64)} 'canonical release config required'
Variant 'source-custody-refused' {$args[0].sourcePins[0].sha256='0'*64} 'custody file changed'
Variant 'canonical-config-inventory-refused' {$args[0].releaseConfig.files[0].sha256='sha256:'+('0'*64)} 'release config inventory changed'
Variant 'source-tree-refused' {$args[0].sourceTree='0'*40} 'exact source tree required'
Variant 'unadmitted-execution-refused' {} 'ROOT-admitted one-image derivative required' -Execute
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
Record 'helper-parser-clean' (@($errors).Count -eq 0)
foreach($name in @('Assert-FreshMemory','Save-NativeId')){
 $node=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$false))
 if($node.Count -ne 1){throw 'expected actual guard function missing'}
 . ([scriptblock]::Create($node[0].Extent.Text))
}
function Get-CimInstance { [pscustomobject]@{FreePhysicalMemory=$script:taskMockRamKiB} }
$script:taskMockRamKiB=1535*1024
try{Assert-FreshMemory|Out-Null;throw 'control did not refuse'}catch{Record '1535MiB-refused' ($_.Exception.Message -match 'below required 1536MiB')}
$script:taskMockRamKiB=1536*1024
$memory=Assert-FreshMemory
Record '1536MiB-boundary-admitted' ($memory.freeMiB -eq 1536 -and $memory.minimumMiB -eq 1536)
Remove-Item Function:/Get-CimInstance
$actualMemory=Assert-FreshMemory
$occupied=Join-Path $root 'unknown-submission-attempt'
New-Item -ItemType Directory -Path $occupied|Out-Null
[IO.File]::WriteAllText((Join-Path $occupied 'submit-native.json'),'{}')
try{Save-NativeId '{}' $occupied|Out-Null;throw 'control did not refuse'}catch{Record 'unknown-native-id-refused' ($_.Exception.Message -match 'native ID missing')}
Record 'unknown-attempt-preserved' (Test-Path -LiteralPath $occupied)
$id='11111111-2222-3333-4444-555555555555'
Record 'one-native-id-captured' ((Save-NativeId ('{"id":"'+$id+'"}') $occupied) -ceq $id)
try{Save-NativeId ('{"id":"'+$id+'"}') $occupied|Out-Null;throw 'control did not refuse'}catch{Record 'native-id-overwrite-refused' ($_.Exception.Message -match 'already exists')}
# Locate by exact existing refusal text; this executes the actual helper statement.
$occupancy=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.Contains("throw 'attempt exists: read saved native ID; never resubmit'")})
Record 'actual-occupancy-guard-unique' ($occupancy.Count -eq 1)
$attempt=$occupied
try{. ([scriptblock]::Create($occupancy[0].Extent.Text));throw 'control did not refuse'}catch{Record 'occupied-attempt-refused-no-retry' ($_.Exception.Message -match 'attempt exists')}
$budget=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.Contains("throw 'one build and zero signing/rollout budget required'")})
$p=[pscustomobject]@{submissionBudget=2;signatureBudget=0;rolloutBudget=0;canonicalSteps=3}
try{. ([scriptblock]::Create($budget[0].Extent.Text));throw 'control did not refuse'}catch{Record 'budget-expansion-refused' ($_.Exception.Message -match 'zero signing/rollout budget')}
$text=Get-Content -LiteralPath $helper -Raw
Record 'single-submit-call-no-retry-loop' (([regex]::Matches($text,'\$submitted=Native gcloud.cmd \$arguments')).Count -eq 1 -and -not $text.Contains('while(') -and -not $text.Contains('do {'))
Record 'fresh-memory-before-immutable-attempt-before-submit' ($text.IndexOf('$memory=Assert-FreshMemory') -lt $text.IndexOf('New-Item -ItemType Directory -Path $attempt') -and $text.IndexOf('submission-once.lock') -lt $text.IndexOf('$submitted=Native gcloud.cmd'))
$result=[pscustomobject]@{checkedAt=[DateTime]::UtcNow.ToString('o');pass=$true;helperSHA256=(SHA $helper);packetSHA256=(SHA $packet);controls=$results;freshActualRam=$actualMemory;cloudCalls=0;submissionCalls=0;fullExecuteInvokedOnlyWithPendingAdmission=$true;guardTestsUseActualParsedHelper=$true;nativeIdTestsUseLocalFixturesOnly=$true;acceptance=$false}
$output=Join-Path $PSScriptRoot "$prefix-check.actual.json"
[IO.File]::WriteAllText($output,($result|ConvertTo-Json -Depth 8)+"`n",[Text.UTF8Encoding]::new($false))
@{pass=$true;controls=$results.Count;receipt=$output;receiptSHA256=(SHA $output);helperSHA256=(SHA $helper);packetSHA256=(SHA $packet);cloudCalls=0;buildSubmissions=0}|ConvertTo-Json -Compress
