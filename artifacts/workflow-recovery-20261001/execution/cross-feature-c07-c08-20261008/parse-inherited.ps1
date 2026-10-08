$ErrorActionPreference='Stop'
$taskEntry='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261008-parent06-entry.cjs'
$taskDraft='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261008-parent06-descriptor-DRAFT.json'
$taskResults=@()
foreach($taskPart in @('launcher','monitor')){
 $taskSource=(& node $taskEntry --emit-source --part $taskPart --freeze $taskDraft --freeze-sha 3e86aa82306497038fc740adfbe283cbfa292ad37dedf3180175f5950635faaf | Out-String)
 if($LASTEXITCODE -ne 0){throw 'source_emit_failed'}
 $taskErrors=$null;$taskTokens=$null
 [void][Management.Automation.Language.Parser]::ParseInput($taskSource,[ref]$taskTokens,[ref]$taskErrors)
 if($taskErrors.Count){throw 'source_parser_failed'}
 $taskResults+=@{part=$taskPart;passed=$true;parserErrors=0}
}
$taskOutput=@{kind='existing-executor-emitted-PS5-parser';parts=$taskResults;runtimeLaunches=0;owners=0}
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'parse-inherited.actual02.json'),($taskOutput|ConvertTo-Json -Depth 5)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
$taskOutput|ConvertTo-Json -Depth 5 -Compress
