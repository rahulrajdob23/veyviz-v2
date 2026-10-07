param([string]$Stage='before-reload', [switch]$Reload)
$ErrorActionPreference='Stop'
$prefix = 'native-remaining-20261007-metro-restore01'
function Adb([string[]]$Arguments) {
  $value = & rtk proxy adb -s RZ8RB02EZ6B @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'native_ui_read_failed' }
  return ($value -join "`n")
}
$devicePath="/sdcard/$prefix-ui.xml"
$null=Adb -Arguments @('shell','uiautomator','dump',$devicePath)
$raw=Adb -Arguments @('shell','cat',$devicePath)
[xml]$ui=$raw
$nodes=@($ui.SelectNodes('//node'))
$allowed=@('Back','GC','Gated Community','Enter your password','Password','Sign in','Switch account','Continue','Email','Enter your email','Find your workspace','Welcome to Veyviz','That password did not match.','Your password is sent securely and is never stored on this device.','Open debugger to view warnings.','RELOAD','DISMISS','Reload','Open DevTools','Welcome back','Email or username','Enter your email to find the businesses you can access.','Veyviz logo','you@company.com')
function Label([string]$Text) { if (!$Text) { return '' }; if ($Text.StartsWith('Unable to load script.')) { return 'Unable to load script.' }; if ($allowed -contains $Text) { return $Text }; return '[withheld]' }
$controls=@($nodes | Where-Object { $_.package -eq 'ai.veyviz.mobile.v1' -and ($_.text -or $_.'content-desc' -or $_.focusable -eq 'true') } | ForEach-Object {
  [ordered]@{ text=$(if ($_.password -eq 'true') { '[secure field]' } else { Label $_.text }); description=Label $_.'content-desc'; resource=$_.GetAttribute('resource-id'); class=$_.GetAttribute('class'); password=$_.password; focusable=$_.focusable; focused=$_.focused; enabled=$_.enabled; clickable=$_.clickable; bounds=$_.bounds }
})
$result=[ordered]@{ capturedAt=[DateTime]::UtcNow.ToString('o'); stage=$Stage; nativeNodes=@($nodes | Where-Object { $_.package -eq 'ai.veyviz.mobile.v1' }).Count; rotation=$ui.hierarchy.rotation; controls=$controls; accountOrCredentialValuesWithheld=$true; authenticationSubmissions=0; screenReaderSpeechProven=$false }
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $PSScriptRoot "$prefix-$Stage.redacted.json") -Encoding UTF8
Write-Output ([ordered]@{stage=$Stage; nativeNodes=$result.nativeNodes; nativeLabels=@($controls | Where-Object { $_.text -and $_.text -ne '[withheld]' -and $_.text -ne '[secure field]' } | ForEach-Object { $_.text }); focusableCount=@($controls | Where-Object { $_.focusable -eq 'true' }).Count } | ConvertTo-Json -Compress)
if ($Reload) {
  $button=@($nodes | Where-Object { $_.'resource-id' -eq 'ai.veyviz.mobile.v1:id/rn_redbox_reload_button' })
  if ($button.Count -ne 1 -or $button[0].enabled -ne 'true') { throw 'observed_reload_button_missing' }
  if ($button[0].bounds -notmatch '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$') { throw 'invalid_native_reload_bounds' }
  $x=[math]::Floor(([int]$Matches[1]+[int]$Matches[3])/2)
  $y=[math]::Floor(([int]$Matches[2]+[int]$Matches[4])/2)
  $null=Adb -Arguments @('shell','input','tap',"$x","$y")
  Write-Output 'Observed native Reload tapped once; no authentication action.'
}
