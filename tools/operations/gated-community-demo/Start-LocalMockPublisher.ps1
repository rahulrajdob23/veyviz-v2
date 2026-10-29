param(
  [string]$ConfigPath='C:/secure/veyviz-gated-local-mock-20261029/local-mock.json',
  [string]$NodePath='C:/Program Files/nodejs/node.exe',
  [string]$OutputRoot='E:/vw/veyviz-mobile-app-v2/artifacts/gated-community-demo-20261029/local-publisher'
)
$ErrorActionPreference='Stop'
$config=[IO.Path]::GetFullPath($ConfigPath)
$script=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'local-mock-publisher.cjs'))
if(-not $config.StartsWith('C:\secure\',[StringComparison]::OrdinalIgnoreCase)){throw 'Protected configuration path required.'}
if(-not [IO.File]::Exists($NodePath) -or -not [IO.File]::Exists($config)){throw 'Node or protected publisher configuration is missing.'}
$null=[IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($OutputRoot))
$pidPath=Join-Path $OutputRoot 'publisher.pid.json'
if([IO.File]::Exists($pidPath)){
  $prior=Get-Content -LiteralPath $pidPath -Raw|ConvertFrom-Json
  if(Get-Process -Id $prior.pid -ErrorAction SilentlyContinue){throw 'Recorded publisher process is still running; inspect it before starting another.'}
}
$stamp=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$stdout=Join-Path $OutputRoot ($stamp+'.stdout.jsonl')
$stderr=Join-Path $OutputRoot ($stamp+'.stderr.jsonl')
$arguments=@(('"'+$script+'"'),'--config',('"'+$config+'"'))
$process=Start-Process -FilePath $NodePath -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
@{pid=$process.Id;startedAt=[DateTime]::UtcNow.ToString('o');script=$script;configPath=$config;stdout=$stdout;stderr=$stderr;label='SIMULATED LOCAL FEED'}|ConvertTo-Json|Set-Content -LiteralPath $pidPath -Encoding utf8
Write-Output ('Mock publisher PID: '+$process.Id)
Write-Output ('Receipts: '+$stdout)
Write-Output ('Stop this exact process: Stop-Process -Id '+$process.Id)
