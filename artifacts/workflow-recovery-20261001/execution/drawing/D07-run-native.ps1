param([Parameter(Mandatory=$true)][ValidateSet('main','cold')][string]$Phase,[Parameter(Mandatory=$true)][string]$InputReceipt,[switch]$RoutingPreparationCheck)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
$taskRun = 'D07-' + $Phase + '-streams-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff')
$taskStdout = Join-Path $PSScriptRoot ($taskRun + '.stdout.log')
$taskStderr = Join-Path $PSScriptRoot ($taskRun + '.stderr.log')
$taskScript = if ($Phase -eq 'main') {'D07-native-selective-withdrawal.cjs'} else {'D07-independent-cold.cjs'}
$taskNode = (Get-Command node.exe -ErrorAction Stop).Source
$taskInput = (Resolve-Path -LiteralPath $InputReceipt).Path
$taskArguments = @('--max-old-space-size=192',('"' + (Join-Path $PSScriptRoot $taskScript) + '"'),('"' + $taskInput + '"'))
$taskV2Flags=@($env:D07_V2_TAIL_PREFIX_RECEIPT,$env:D07_V2_TAIL_PREFIX_SHA256,$env:D07_V2_TAIL_COLD,$env:D07_V2_TAIL_MAIN_SHA256) | Where-Object{$_}
if($taskV2Flags.Count){
 if($Phase -eq 'main'){
  if(!$env:D07_V2_TAIL_PREFIX_RECEIPT -or !$env:D07_V2_TAIL_PREFIX_SHA256 -or $env:D07_V2_TAIL_COLD -or $env:D07_V2_TAIL_MAIN_SHA256){throw 'partial or mixed V2 main routing flags'}
  $taskV2Prefix=(Resolve-Path -LiteralPath $env:D07_V2_TAIL_PREFIX_RECEIPT).Path
  $taskV2Stream=[IO.File]::OpenRead($taskV2Prefix);$taskV2SHA=[Security.Cryptography.SHA256]::Create();try{$taskV2Digest=([BitConverter]::ToString($taskV2SHA.ComputeHash($taskV2Stream))).Replace('-','').ToLowerInvariant()}finally{$taskV2Stream.Dispose();$taskV2SHA.Dispose()}
  if($taskV2Digest -cne $env:D07_V2_TAIL_PREFIX_SHA256){throw 'immutable V2 prefix hash changed'}
  $taskScript='D07-native-v2-missing-tail.cjs';$taskArguments=@('--max-old-space-size=192',('"'+(Join-Path $PSScriptRoot $taskScript)+'"'),('"'+$taskInput+'"'),('"'+$taskV2Prefix+'"'),$taskV2Digest)
 }else{
  if($env:D07_V2_TAIL_COLD -cne '1' -or !$env:D07_V2_TAIL_MAIN_SHA256 -or $env:D07_V2_TAIL_PREFIX_RECEIPT -or $env:D07_V2_TAIL_PREFIX_SHA256){throw 'partial or mixed V2 cold routing flags'}
  $taskArguments+=@('--v2-tail',$env:D07_V2_TAIL_MAIN_SHA256)
 }
}
if($RoutingPreparationCheck){@{workflow='D07';phase=$Phase;script=$taskScript;arguments=$taskArguments;runtimeLaunched=$false;nativeExit=0} | ConvertTo-Json -Depth 4 -Compress;exit 0}
$taskChild = Start-Process -FilePath $taskNode -ArgumentList $taskArguments -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput $taskStdout -RedirectStandardError $taskStderr -PassThru
$taskChild.WaitForExit()
$taskChild.Refresh()
$taskResult = [ordered]@{workflow='D07';phase=$Phase;pid=$taskChild.Id;nativeExit=$taskChild.ExitCode;stdout=$taskStdout;stderr=$taskStderr;input=$taskInput;script=$taskScript;endedAt=[DateTime]::UtcNow.ToString('o')}
$taskResult | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot ($taskRun + '.json')) -Encoding UTF8
Get-Content -LiteralPath $taskStdout -Tail 1
exit $taskChild.ExitCode
