param([Parameter(Mandatory=$true)][ValidateSet('main','cold')][string]$Phase,[Parameter(Mandatory=$true)][string]$InputReceipt)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
$taskRun = 'D07-' + $Phase + '-streams-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff')
$taskStdout = Join-Path $PSScriptRoot ($taskRun + '.stdout.log')
$taskStderr = Join-Path $PSScriptRoot ($taskRun + '.stderr.log')
$taskScript = if ($Phase -eq 'main') {'D07-native-selective-withdrawal.cjs'} else {'D07-independent-cold.cjs'}
$taskNode = (Get-Command node.exe -ErrorAction Stop).Source
$taskInput = (Resolve-Path -LiteralPath $InputReceipt).Path
$taskArguments = @('--max-old-space-size=192',('"' + (Join-Path $PSScriptRoot $taskScript) + '"'),('"' + $taskInput + '"'))
$taskChild = Start-Process -FilePath $taskNode -ArgumentList $taskArguments -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput $taskStdout -RedirectStandardError $taskStderr -PassThru
$taskChild.WaitForExit()
$taskChild.Refresh()
$taskResult = [ordered]@{workflow='D07';phase=$Phase;pid=$taskChild.Id;nativeExit=$taskChild.ExitCode;stdout=$taskStdout;stderr=$taskStderr;input=$taskInput;script=$taskScript;endedAt=[DateTime]::UtcNow.ToString('o')}
$taskResult | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot ($taskRun + '.json')) -Encoding UTF8
Get-Content -LiteralPath $taskStdout -Tail 1
exit $taskChild.ExitCode
