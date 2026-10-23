$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
function Get-TaskSHA([string]$taskPath) {
  $taskHash = [System.Security.Cryptography.SHA256]::Create()
  try { ([BitConverter]::ToString($taskHash.ComputeHash([IO.File]::ReadAllBytes($taskPath)))).Replace('-', '').ToLowerInvariant() } finally { $taskHash.Dispose() }
}
$taskBase = 'artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP09-LP10-native-postA09-09-20261006-'
$taskDescriptorPath = Join-Path $taskRoot ($taskBase + 'runtime-descriptor.json')
if ((Get-TaskSHA $taskDescriptorPath) -ne '5cb2b7ff02c9f755fd7f5104a474cdd33fceb01c4cc729e555336152a97751e2') { throw 'LP09_exact_descriptor_changed' }
$taskDescriptor = Get-Content -LiteralPath $taskDescriptorPath -Raw | ConvertFrom-Json
$taskPacketPath = Join-Path $taskRoot $taskDescriptor.runPacket
if ((Get-TaskSHA $taskPacketPath) -ne $taskDescriptor.runPacketSHA256) { throw 'LP09_packet_changed' }
$taskPacket = Get-Content -LiteralPath $taskPacketPath -Raw | ConvertFrom-Json
$taskFreezePath = Join-Path $taskRoot $taskPacket.freeze.path
if ((Get-TaskSHA $taskFreezePath) -ne $taskPacket.freeze.sha256) { throw 'LP09_freeze_changed' }
$taskFreeze = Get-Content -LiteralPath $taskFreezePath -Raw | ConvertFrom-Json
$taskPins = @($taskFreeze.sourcePins.PSObject.Properties)
foreach ($taskPin in $taskPins) { if ((Get-TaskSHA (Join-Path $taskRoot $taskPin.Name)) -ne $taskPin.Value) { throw ('LP09_source_pin_changed:' + $taskPin.Name) } }
$taskReadyPath = Join-Path $taskRoot $taskDescriptor.readiness.path
if ((Get-TaskSHA $taskReadyPath) -ne $taskDescriptor.readiness.sha256) { throw 'LP09_readiness_changed' }
$taskReady = Get-Content -LiteralPath $taskReadyPath -Raw | ConvertFrom-Json
$taskExpectedArgv = [string]$taskReady.offlineWindowsArgvContract.expectedChildArgv
foreach ($taskRequired in @($taskPacket.freeze.sha256, $taskDescriptor.prefix, '--execute', '--max-old-space-size=512', 'W06-resume-wrapper.cjs', 'LP09-LP10-native-postA09-wire09-main-20261006.cjs')) { if (!$taskExpectedArgv.Contains([string]$taskRequired)) { throw 'LP09_actual_Windows_Contains_guard_failed' } }
foreach ($taskSuffix in @('.request.json', '.ack.json', '.state.json', '.monitor.json')) { if ([IO.File]::Exists(([string]$taskDescriptor.prefix + $taskSuffix))) { throw 'LP09_prefix_already_used' } }
foreach ($taskPart in @('root-monitor-command.ps1', 'root-PTY-command.ps1')) {
  $taskTokens = $null; $taskErrors = $null
  $taskAst = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $taskRoot ($taskBase + $taskPart)), [ref]$taskTokens, [ref]$taskErrors)
  if (@($taskErrors).Count -ne 0) { throw 'LP09_saved_command_parser_failed' }
}
if ((Get-TaskSHA 'C:/secure/veyviz-A02-ca3e0df5d-session-20261005.dpapi') -ne 'aa73675c7e7f5a665a74cf1e6cddfe500e32ee19caedfefb77796b21216977ce') { throw 'LP09_current_cipher_changed' }
$taskProof = @{ kind='LP09-actual-PowerShell5-source-only-custody-guard'; completed=$true; powershellVersion=$PSVersionTable.PSVersion.ToString(); sourcePins=$taskPins.Count; exactDescriptorSHA256=(Get-TaskSHA $taskDescriptorPath); freezeSHA256=$taskPacket.freeze.sha256; actualWindowsContainsContract=$true; unusedPrefix=$true; savedCommandParserErrors=0; currentCipherCustodyHeldForRootAfterP02=$true; imports=0; monitors=0; owners=0; auth=0; runtimeExecuted=$false; familyAccepted=$false }
$taskProofPath = Join-Path $taskRoot ($taskBase + 'Windows-source-custody-check.json')
if ([IO.File]::Exists($taskProofPath)) { throw 'LP09_guard_receipt_already_exists' }
[IO.File]::WriteAllText($taskProofPath, ($taskProof | ConvertTo-Json -Depth 8) + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
@{ receiptPath=$taskBase+'Windows-source-custody-check.json'; receiptSHA256=(Get-TaskSHA $taskProofPath); sourcePins=$taskPins.Count; actualWindowsContainsContract=$true; powershellVersion=$PSVersionTable.PSVersion.ToString(); imports=0; monitors=0; owners=0; auth=0 } | ConvertTo-Json -Compress
