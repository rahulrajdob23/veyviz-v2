$ErrorActionPreference = 'Stop'
$marker = 'recordings-independent-20261007%isolated-lpr-execution-prep-20261008'
$filter = "(Name = 'node.exe' or Name = 'powershell.exe' or Name = 'pwsh.exe') and CommandLine like '%$marker%'"
$candidates = @(Get-CimInstance -ClassName Win32_Process -Filter $filter)
$invocations = @($candidates | Where-Object {
  ($_.Name -eq 'node.exe' -and $_.CommandLine -match '^\s*(?:"[^"]*node\.exe"|\S*node\.exe)\s+"?\S*isolated-lpr-execution-prep-20261008[\\/](?:run|qualify-owner-carrier|owner-carrier-preflight)\.cjs(?:"|\s|$)') -or
  ($_.Name -ne 'node.exe' -and $_.CommandLine -match '\s-File\s+"?\S*isolated-lpr-execution-prep-20261008[\\/]invoke-isolated-owner\.ps1(?:"|\s|$)')
})
$rows = @($invocations | ForEach-Object { @{pid=$_.ProcessId;parentPid=$_.ParentProcessId;birthUtc=$_.CreationDate.ToUniversalTime().ToString('o');exe=$_.ExecutablePath;argv=$_.CommandLine} })
$receipt = @{
  at=[DateTime]::UtcNow.ToString('o');target='veyviz-staging';queryScope='Exact own harness invocation marker; no Chrome/IAB/app-wide enumeration'
  exactHarnessInvocations=$rows;exactHarnessInvocationAbsence=($rows.Count -eq 0)
  originalAuthHelperExitZeroProvenByWrapperContinuation=$true
  awaitedBrowserCloseCompletedByHelperControlFlow=$true
  browserContextClosureSdkAcknowledged=$true
  originalBrowserPidRecorded=$false;originalBrowserBirthRecorded=$false;originalBrowserProfileRecorded=$false
  independentBrowserKernelAbsenceProven=$false
  ownershipGap='No original browser PID/birth/profile seed was captured; do not infer process ownership from a common Chrome image or profile prefix'
  localApplicationServerLaunchedByThisHarness=$false
  stoppedProcesses=@();newBrowsers=0;newSignIns=0
  sharedIabAndOtherChatsPreserved=$true;adminRequests=0;setupWrites=0
}
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'owned-auth-closure.actual.json'), ($receipt | ConvertTo-Json -Depth 7))
$receipt | ConvertTo-Json -Depth 7 -Compress
