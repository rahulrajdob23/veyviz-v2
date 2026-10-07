$ErrorActionPreference='Stop'
$taskReceipt=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'original-mongo-resume-again-20261007.json') -Raw | ConvertFrom-Json
foreach($taskRef in @(@{path=$taskReceipt.exe;sha=$taskReceipt.exeSHA256},@{path=$taskReceipt.config;sha=$taskReceipt.configSHA256})){$taskStream=[IO.File]::OpenRead($taskRef.path);$taskHasher=[Security.Cryptography.SHA256]::Create();try{$taskSHA=([BitConverter]::ToString($taskHasher.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskHasher.Dispose()};if($taskSHA -cne $taskRef.sha){throw 'original_mongo_pin_mismatch'}}
if(@(Get-Process mongod -ErrorAction SilentlyContinue).Count){throw 'mongo_process_already_exists_no_duplicate'}
& $taskReceipt.exe --config $taskReceipt.config
exit $LASTEXITCODE
