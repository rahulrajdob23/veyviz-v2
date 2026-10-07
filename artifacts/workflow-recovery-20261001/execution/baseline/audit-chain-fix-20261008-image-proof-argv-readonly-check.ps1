$ErrorActionPreference='Stop'
$taskPrefix=Join-Path $PSScriptRoot 'audit-chain-fix-20261008-image-proof-'
$taskTokens=$null;$taskErrors=$null
$taskAST=[System.Management.Automation.Language.Parser]::ParseFile(($taskPrefix+'command02.ps1'),[ref]$taskTokens,[ref]$taskErrors)
if($taskErrors.Count){throw 'command02_PS5_parse_failed'}
$taskFunction=$taskAST.Find({param($taskNode) $taskNode -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $taskNode.Name -ceq 'TaskDocker'},$true)
if(!$taskFunction){throw 'native_wrapper_missing'}
Invoke-Expression $taskFunction.Extent.Text
$taskVersion=TaskDocker -TaskArgs @('version','--format','{{.Server.Version}}')
if($taskVersion -notmatch '^\d+\.\d+'){throw 'native_version_boundary_failed'}
$taskProtectedId='4489186894b44fcc4578611c16af9c973cd1420165d7ac71d8896fefda42718b'
$taskInspectId=TaskDocker -TaskArgs @('inspect','--format','{{.Id}}',$taskProtectedId)
if($taskInspectId -cne $taskProtectedId){throw 'native_inspect_boundary_failed'}
$taskUnexpected=@();foreach($taskName in @('native.actual.json','native.actual.json.rows.json','native.actual.json.schema-archive.json','jest.actual.json','extraction.actual.json','terminal.actual.json','extract')){if(Test-Path -LiteralPath ($taskPrefix+$taskName)){$taskUnexpected+=$taskName}}
if($taskUnexpected.Count){throw 'previous_attempt_created_native_output_or_extract'}
$taskContainers=TaskDocker -TaskArgs @('ps','-a','--no-trunc','--filter','name=^/audit-image-proof-','--format','{{json .}}')
if(@($taskContainers|Where-Object{$_}).Count){throw 'proof_container_already_exists'}
$taskHasher=[Security.Cryptography.SHA256]::Create();try{$taskCommandSHA=([BitConverter]::ToString($taskHasher.ComputeHash([IO.File]::ReadAllBytes($taskPrefix+'command02.ps1')))).Replace('-','').ToLowerInvariant()}finally{$taskHasher.Dispose()}
$taskResult=@{kind='actual-PS5-native-Docker-argv-boundary';at=[DateTime]::UtcNow.ToString('o');command02SHA256=$taskCommandSHA;actualFunctionLoadedFromSelectedCommand=$true;nativeServerVersion=$taskVersion;nativeInspectMatchedExactProtectedPGId=$true;nativeDockerCalls=3;proofOutputsAbsent=$true;extractAbsent=$true;proofContainersAbsent=$true;imagePulls=0;containerCreates=0;databaseCalls=0;passed=$true}
[IO.File]::WriteAllText(($taskPrefix+'argv-readonly-check.actual.json'),($taskResult|ConvertTo-Json -Depth 10)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
$taskResult|ConvertTo-Json -Compress
