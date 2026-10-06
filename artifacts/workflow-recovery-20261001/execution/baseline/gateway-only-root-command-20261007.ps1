[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RootAdmittedPacketPath,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RootAdmittedPacketSha256
)
$ErrorActionPreference='Stop'
$taskEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName,[IO.Path]::GetFullPath($taskEngine))){throw 'root command requires reviewed pwsh7.6.5/en-IN'}
& (Join-Path $PSScriptRoot 'gateway-only-root-build-executor-20261007.ps1') -ExpectedBuildImages api-gateway -PacketPath $RootAdmittedPacketPath -ApprovedPacketSha256 $RootAdmittedPacketSha256 -ApprovedExecutorSha256 '216a3344b841792732482e65f36bcd270ddd0a20007c46dcec67233e10ba773e' -RunId 'acceptance-gateway-c0724751-20261007-build01' -Execute
