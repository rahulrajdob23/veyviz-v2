$ErrorActionPreference = 'Stop'
$drive = Get-PSDrive -Name C
$memory = Get-CimInstance Win32_OperatingSystem
$receipt = [ordered]@{
  capturedUtc = (Get-Date).ToUniversalTime().ToString('o')
  cFreeBytes = [int64]$drive.Free
  hostFreePhysicalMemoryKiB = [int64]$memory.FreePhysicalMemory
  hostTotalVisibleMemoryKiB = [int64]$memory.TotalVisibleMemorySize
  scope = 'Single read-only C: and host RAM recheck after V04 closed; no process, Docker image, container, cache, or build mutation.'
}
$output = Join-Path $PSScriptRoot 'local-compose-runtime-20261003-after-v04-capacity.json'
$receipt | ConvertTo-Json | Set-Content -LiteralPath $output -Encoding utf8
Write-Output "AFTER_V04_CAPACITY $($receipt.capturedUtc) CFreeBytes=$($receipt.cFreeBytes) HostFreeKiB=$($receipt.hostFreePhysicalMemoryKiB) file=$output"
