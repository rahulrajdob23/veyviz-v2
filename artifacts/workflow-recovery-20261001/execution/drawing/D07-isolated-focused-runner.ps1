param([ValidateSet('camera','utils','domain')][string]$Suite='camera')
$ErrorActionPreference = 'Stop'
$env:NODE_OPTIONS = '--max-old-space-size=512'
Set-Location 'E:/vw/veyviz-mobile-app-v2'
$taskSuites = @{ camera = 'src/services/camera-calibrations.service.spec.ts'; utils = 'src/services/topology-sync.utils.spec.ts'; domain = 'src/domains/topology/topology.service.spec.ts' }
try {
  $taskPreviousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath $taskSuites[$Suite] *> (Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '.log'))
    $taskNativeExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $taskPreviousErrorActionPreference
  }
  $taskRunnerResult = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-runner-result.json')
  if ($null -eq $taskNativeExitCode -or $taskNativeExitCode -isnot [int]) {
    [ordered]@{ stage = 'wrapperfail'; nativeExitCode = $null; error = 'Native exit code missing or non-integer' } | ConvertTo-Json | Set-Content $taskRunnerResult
    exit 1
  }
  [ordered]@{ stage = 'native_exit_captured'; nativeExitCode = $taskNativeExitCode } | ConvertTo-Json | Set-Content $taskRunnerResult
  exit $taskNativeExitCode
} catch {
  [ordered]@{ stage = 'runner_exception'; errorType = $_.Exception.GetType().FullName; errorId = $_.FullyQualifiedErrorId; message = $_.Exception.Message; scriptName = $_.InvocationInfo.ScriptName; scriptLineNumber = $_.InvocationInfo.ScriptLineNumber; capturedLastExitCode = $LASTEXITCODE } | ConvertTo-Json | Set-Content (Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-runner-error.json'))
  [Console]::Error.WriteLine($_.Exception.GetType().FullName + ': ' + $_.Exception.Message)
  exit 1
}
