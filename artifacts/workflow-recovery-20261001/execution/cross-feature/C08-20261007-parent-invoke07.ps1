param([string]$DescriptorPath,[string]$DescriptorSHA256,[string]$Freeze,[string]$FreezeSHA256,[string]$Prefix,[ValidateSet('business')][string]$Mode='business',[switch]$PreparationCheck)
$ErrorActionPreference='Stop'
$taskC08ActualScript=$PSCommandPath;$taskC08ActualDirectory=$PSScriptRoot
$taskC08Source=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'C08-20261007-parent-invoke.ps1'))
$taskC08SHA=[Security.Cryptography.SHA256]::Create()
try{$taskC08Hash=([BitConverter]::ToString($taskC08SHA.ComputeHash([Text.Encoding]::UTF8.GetBytes($taskC08Source)))).Replace('-','').ToLowerInvariant()}finally{$taskC08SHA.Dispose()}
if($taskC08Hash -cne 'cbc2ec42351204fa20a529839d566f1851d4ac6d100b7efacc29109283213578'){throw 'C08_original_invocation_bytes_changed'}
$taskC08Source=$taskC08Source.Replace('C08-20261007-parent-entry.cjs','C08-20261007-parent-entry07.cjs').Replace('$PSCommandPath','$taskC08ActualScript').Replace('$PSScriptRoot','$taskC08ActualDirectory')
& ([scriptblock]::Create($taskC08Source)) @PSBoundParameters
