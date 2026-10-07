$ErrorActionPreference='Stop'
$taskRoot='C:/Users/rahul/.codex/worktrees/policy-audit-integrity-v2/veyviz-mobile-app-v2'
$taskEvidence='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/audit-unit-check-20261008-attempt03'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hasher=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}}
$taskExpected=@{
 'services/policy-audit/src/policy-audit-runtime.service.ts'='b44184d7139882ee98ae401499fc94162842086c1f3db358c6b4776914ee9100'
 'services/policy-audit/src/policy-audit-runtime.service.spec.ts'='47d1eecc00ed05c53935d0381566c1850212071c3bc0cae2d37f227fbb5176c6'
 'services/policy-audit/src/policy-audit-chain-integrity.spec.ts'='6e79751514f98db8723cd9d7785289b708b4a4703700db8d3993b3db92d385c9'
 'services/policy-audit/package.json'='1e5e61d5582e7d333843a953a852d794274cd64c421f892d57638292ee10ddf2'
}
foreach($taskFile in $taskExpected.Keys){if((TaskHash (Join-Path $taskRoot $taskFile)) -cne $taskExpected[$taskFile]){throw 'unit_input_pin_changed'}}
if(@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq 27396 -or ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*jest/bin/jest.js*' -and $_.CommandLine -like '*policy-audit-integrity-v2*') }).Count -ne 0){throw 'previous_unit_runner_not_closed'}
$taskFreeMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
$taskAdmission=@{at=[DateTime]::UtcNow.ToString('o');hostFreeMiB=$taskFreeMiB;hostFloorMiB=1536;heapMaximumMiB=384;unitOnly=$true;dbOwners=0;passed=($taskFreeMiB -ge 1536);sourcePins=$taskExpected}
$taskAdmission|ConvertTo-Json -Depth 10|Set-Content -LiteralPath ($taskEvidence+'-admission.actual.json') -Encoding UTF8
if(!$taskAdmission.passed){Write-Output ('unit_admission_refused_host_'+$taskFreeMiB);exit 3}
if(Test-Path -LiteralPath ($taskEvidence+'-result.actual.json')){throw 'unit_result_already_exists_no_duplicate'}
Set-Location -LiteralPath $taskRoot
$ErrorActionPreference='Continue'
& 'C:/Program Files/nodejs/node.exe' --max-old-space-size=384 'E:/vw/veyviz-mobile-app-v2/node_modules/jest/bin/jest.js' --config (Join-Path $taskRoot 'services/policy-audit/package.json') --runInBand --runTestsByPath (Join-Path $taskRoot 'services/policy-audit/src/policy-audit-runtime.service.spec.ts') (Join-Path $taskRoot 'services/policy-audit/src/policy-audit-chain-integrity.spec.ts') --no-cache --cacheDirectory 'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/audit-unit-check-20261008-cache' --json --outputFile ($taskEvidence+'-result.actual.json') 2>&1 | Tee-Object -FilePath ($taskEvidence+'-runner.log')
$taskExit=$LASTEXITCODE
$ErrorActionPreference='Stop'
@{at=[DateTime]::UtcNow.ToString('o');nativeExit=$taskExit;unitOnly=$true;dbOwners=0;heapMaximumMiB=384}|ConvertTo-Json|Set-Content -LiteralPath ($taskEvidence+'-terminal.actual.json') -Encoding UTF8
exit $taskExit
