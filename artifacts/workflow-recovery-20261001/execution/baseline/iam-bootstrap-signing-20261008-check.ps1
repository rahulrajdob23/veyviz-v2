$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$prefix='iam-bootstrap-signing-20261008'
$helper=Join-Path $PSScriptRoot "$prefix-executor.ps1"
$packet=Join-Path $PSScriptRoot "$prefix-DRAFT.json"
$pwsh=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$root=Join-Path $PSScriptRoot "$prefix-check-fixtures"
if(Test-Path -LiteralPath $root){throw 'immutable check attempt exists'}
New-Item -ItemType Directory -Path $root|Out-Null
$results=[Collections.Generic.List[object]]::new()
function SHA($f){(Get-FileHash -LiteralPath $f).Hash.ToLowerInvariant()}
function Record($name,$pass){if(-not $pass){throw "control failed: $name"};$results.Add([pscustomobject]@{control=$name;passed=$true})}
function FileJson($name,$p){$f=Join-Path $root "$name.json";[IO.File]::WriteAllText($f,($p|ConvertTo-Json -Depth 100)+"`n",[Text.UTF8Encoding]::new($false));return $f}
function Variant($name,$edit,$expected,[switch]$Execute){
 $p=Get-Content -LiteralPath $packet -Raw|ConvertFrom-Json
 & $edit $p
 $f=FileJson $name $p
 $args=@('-NoProfile','-File',$helper,'-PacketPath',$f,'-ApprovedPacketSha256',(SHA $f))
 if($Execute){$args+='-Execute'}
 $out=@(& $pwsh @args 2>&1);$exit=$LASTEXITCODE
 Record $name ($exit -ne 0 -and ($out -join "`n") -match [regex]::Escape($expected))
}
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
Record 'actual-helper-parser-clean' (@($errors).Count -eq 0)
foreach($name in @('Assert-OneIAM','Assert-Origin','Assert-SecurityContract','Assert-FreshMemory','Save-NativeId','Signing-Arguments','Write-New')){
 $n=@($ast.FindAll({param($x)$x -is [Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -ceq $name},$false));if($n.Count -ne 1){throw 'actual guard missing'}
 . ([scriptblock]::Create($n[0].Extent.Text))
}
$dry=@(& $pwsh -NoProfile -File $helper -PacketPath $packet -ApprovedPacketSha256 (SHA $packet) 2>&1)
if($LASTEXITCODE -ne 0){throw ($dry -join "`n")}
$d=($dry -join "`n")|ConvertFrom-Json
Record 'actual-historical-e26-dryrun-pass' ($d.preparedOnly -and $d.files -eq 123 -and $d.paidSubmissions -eq 0 -and $d.record.key -ceq 'iam-service')
Variant 'source-tuple-refused' {$args[0].sourceCommit='870cd5bf5a05a77c23a130f42edde2c62bcd5f67'} 'exact_policy_iam_source_config_target_required'
Variant 'config-tuple-refused' {$args[0].releaseConfigDigest='sha256:'+('0'*64)} 'exact_policy_iam_source_config_target_required'
Variant 'origin-tuple-refused' {$args[0].record.originBuildId='00b0e5b9-e9fe-4388-b3f8-ee2a227b4dec'} 'exact_single_first_party_IAM_record_required'
Variant 'old-digest-refused' {$args[0].record.imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:cb84767e400f4b40093d7ad4809becf0c91899e3c7ef71a606f809f44833ed30'} 'exact_single_first_party_IAM_record_required'
Variant 'second-image-refused' {$args[0].record.key='policy-audit-service'} 'exact_single_first_party_IAM_record_required'
Variant 'wrong-kms-refused' {$args[0].kmsKey='gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/other/cryptoKeys/other'} 'canonical_signing_identity_KMS_evidence_required'
Variant 'budget-expanded-refused' {$args[0].submissionBudget=2} 'canonical_signing_identity_KMS_evidence_required'
Variant 'unique-attempt-id-change-refused' {$args[0].signingAttemptId='retry02'} 'canonical_signing_identity_KMS_evidence_required'
Variant 'critical-gate-waiver-refused' {$args[0].postTerminalCustody.requireActiveCriticalZero=$false} 'unchanged_security_expiry_compiled_custody_required'
Variant 'freshness-age-expansion-refused' {$args[0].postTerminalCustody.maximumDatabaseAgeNanoseconds=864000000000000} 'unchanged_security_expiry_compiled_custody_required'
Variant 'native-kms-verification-waiver-refused' {$args[0].postTerminalCustody.requireNativeCosignVerifications=$false} 'unchanged_security_expiry_compiled_custody_required'
Variant 'compiled-proof-waiver-refused' {$args[0].postTerminalCustody.requireCompiledIamBootstrapQualification=$false} 'unchanged_security_expiry_compiled_custody_required'
Variant 'historical-native-evidence-pin-refused' {$args[0].originBuild.sha256='0'*64} 'consumed_source_or_native_evidence_pin_mismatch'
Variant 'unadmitted-execute-refused' {} 'root_reviewed_packet_and_executor_required' -Execute
$p=Get-Content -LiteralPath $packet -Raw|ConvertFrom-Json
$native=Get-Content -LiteralPath $p.originBuild.path -Raw|ConvertFrom-Json
$registry=Get-Content -LiteralPath $p.registryReadback.path -Raw|ConvertFrom-Json
Assert-Origin $p $native $registry
Record 'actual-native-origin-pass' $true
$native.results.images[0].digest='sha256:'+('0'*64)
try{Assert-Origin $p $native $registry;throw 'control did not refuse'}catch{Record 'native-origin-result-tamper-refused' ($_.Exception.Message -match 'native_IAM_origin_digest_source_identity_mismatch')}
$security=Get-Content -LiteralPath $p.retainedAuditSecurity.path -Raw|ConvertFrom-Json
$security.security.expiresAt='2000-01-01T00:00:00Z'
$p.retainedAuditSecurity.path=FileJson 'expired-retained-security' $security
try{Assert-SecurityContract $p;throw 'control did not refuse'}catch{Record 'retained-security-expiry-refused' ($_.Exception.Message -match 'retained_Audit_security_expired_or_invalid')}
function Get-CimInstance {[pscustomobject]@{FreePhysicalMemory=$script:taskMockKiB}}
$script:taskMockKiB=1535*1024
try{Assert-FreshMemory|Out-Null;throw 'control did not refuse'}catch{Record '1535MiB-refused' ($_.Exception.Message -match 'below required 1536MiB')}
$script:taskMockKiB=1536*1024
Record '1536MiB-boundary-passed' ((Assert-FreshMemory).freeMiB -eq 1536)
Remove-Item Function:/Get-CimInstance
$actualMemory=Assert-FreshMemory
$attempt=Join-Path $root 'unknown-submission';New-Item -ItemType Directory -Path $attempt|Out-Null
Write-New (Join-Path $attempt 'iam-service.native-submit.json') @{}
try{Save-NativeId '{}' $attempt|Out-Null;throw 'control did not refuse'}catch{Record 'unknown-submission-id-refused' ($_.Exception.Message -match 'native ID missing')}
Record 'unknown-attempt-remains-occupied' (Test-Path -LiteralPath $attempt)
$id='11111111-2222-3333-4444-555555555555'
Record 'native-id-captured-once' ((Save-NativeId ('{"id":"'+$id+'"}') $attempt) -ceq $id)
try{Save-NativeId ('{"id":"'+$id+'"}') $attempt|Out-Null;throw 'control did not refuse'}catch{Record 'native-id-overwrite-refused' ($_.Exception.Message -match 'already exists')}
$guard=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.Contains("throw 'immutable_attempt_already_exists_read_ID_never_resubmit'")})
Record 'actual-occupied-guard-unique' ($guard.Count -eq 1)
try{. ([scriptblock]::Create($guard[0].Extent.Text));throw 'control did not refuse'}catch{Record 'occupied-attempt-retry-refused' ($_.Exception.Message -match 'immutable_attempt_already_exists')}
$text=Get-Content -LiteralPath $helper -Raw
Record 'single-submit-site-no-loop' (([regex]::Matches($text,'\$submittedRaw=Native gcloud.cmd \$arguments')).Count -eq 1 -and -not $text.Contains('while('))
Record 'historical-source-not-current-head' (-not $text.Contains("'rev-parse','HEAD'") -and $text.Contains("'historical'"))
Record 'no-current-source-clean-claim' ($text.Contains('historicalCleanAtBuildAdmission=$true'))
$h=Get-Content -LiteralPath $p.buildAdmission.path -Raw|ConvertFrom-Json
$h.releaseConfig.files[0].sha256='sha256:'+('0'*64)
$historicalBad=FileJson 'historical-inventory-tamper' $h
$out=@(& node --max-old-space-size=100 $p.nativeReadbackHelper.path historical $historicalBad unused unused 2>&1)
Record 'immutable-git-config-inventory-tamper-refused' ($LASTEXITCODE -ne 0 -and ($out -join "`n") -match 'immutable config')
$result=[pscustomobject]@{checkedAt=[DateTime]::UtcNow.ToString('o');pass=$true;controls=$results;packetSHA256=(SHA $packet);executorSHA256=(SHA $helper);nativeHelperSHA256=(SHA $p.nativeReadbackHelper.path);actualMemory=$actualMemory;cloudCalls=0;signerSubmissions=0;actualParsedGuardsExecuted=$true;nativeIdFixturesOnly=$true;fullExecuteOnlyPendingAdmission=$true;acceptance=$false}
$out=Join-Path $PSScriptRoot "$prefix-check.actual.json"
[IO.File]::WriteAllText($out,($result|ConvertTo-Json -Depth 8)+"`n",[Text.UTF8Encoding]::new($false))
@{pass=$true;controls=$results.Count;receipt=$out;receiptSHA256=(SHA $out);packetSHA256=(SHA $packet);executorSHA256=(SHA $helper);cloudCalls=0;signerSubmissions=0}|ConvertTo-Json -Compress
