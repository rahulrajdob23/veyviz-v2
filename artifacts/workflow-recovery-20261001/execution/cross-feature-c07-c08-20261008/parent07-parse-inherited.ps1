$ErrorActionPreference='Stop'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hasher=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}}
$taskBase='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/cross-feature/'
$taskEntry=$taskBase+'C08-20261008-parent07-entry.cjs'
$taskDraft=$taskBase+'C08-20261008-parent07-descriptor-DRAFT.json'
$taskCommand=$taskBase+'C08-20261008-parent07-command.ps1'
$taskDraftSHA=TaskHash $taskDraft
$taskResults=@()
foreach($taskPart in @('launcher','monitor','command')){
 if($taskPart -eq 'command'){$taskSource=Get-Content -LiteralPath $taskCommand -Raw}else{$taskSource=(& node $taskEntry --emit-source --part $taskPart --freeze $taskDraft --freeze-sha $taskDraftSHA | Out-String);if($LASTEXITCODE -ne 0){throw 'source_emit_failed'}}
 $taskErrors=$null;$taskTokens=$null
 [void][Management.Automation.Language.Parser]::ParseInput($taskSource,[ref]$taskTokens,[ref]$taskErrors)
 if($taskErrors.Count){throw 'source_parser_failed'}
 $taskResults+=@{part=$taskPart;passed=$true;parserErrors=0}
}
$taskOutput=@{kind='C08-parent07-existing-executor-and-lease-command-PS5-parser';parts=$taskResults;descriptorSHA256=$taskDraftSHA;commandSHA256=(TaskHash $taskCommand);runtimeLaunches=0;owners=0}
$taskOutputPath=Join-Path $PSScriptRoot 'parent07-parse-inherited.actual.json'
if(Test-Path -LiteralPath $taskOutputPath){throw 'single_append_only_parser_receipt'}
[IO.File]::WriteAllText($taskOutputPath,($taskOutput|ConvertTo-Json -Depth 5)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
$taskOutput|ConvertTo-Json -Depth 5 -Compress
