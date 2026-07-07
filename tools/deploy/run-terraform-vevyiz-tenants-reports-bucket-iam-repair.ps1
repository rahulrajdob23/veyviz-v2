param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$TerraformArgs
)

$ErrorActionPreference = "Stop"

if (-not $TerraformArgs -or $TerraformArgs.Count -eq 0) {
  throw "Usage: powershell -File tools/deploy/run-terraform-vevyiz-tenants-reports-bucket-iam-repair.ps1 <plan|apply> <terraform args...>"
}

$terraformCommand = $TerraformArgs[0]
if ($terraformCommand -notin @("plan", "apply")) {
  throw "Reports bucket IAM repair helper only supports Terraform plan/apply, not: $terraformCommand"
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$terraformDir = Join-Path $repoRoot "deploy\terraform\envs\prod"
$defaultVarFile = "-var-file=../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json"

$reportsBucketIamTargets = @(
  'module.tenant_cell.google_storage_bucket_iam_member.workload_bucket_access[\"vevyiz-tenants-reports:roles/storage.objectAdmin:reports-service\"]'
)

$targetArgs = @(
  foreach ($target in $reportsBucketIamTargets) {
    "-target=$target"
  }
)

$remainingArgs = @()
if ($TerraformArgs.Count -gt 1) {
  $remainingArgs = $TerraformArgs[1..($TerraformArgs.Count - 1)]
}

$hasVarFile = $remainingArgs | Where-Object { $_ -eq "-var-file" -or $_ -like "-var-file=*" }
if (-not $hasVarFile) {
  $remainingArgs = @($defaultVarFile) + $remainingArgs
}

$targetedArgs = @($terraformCommand) + $targetArgs + $remainingArgs

Push-Location $terraformDir
try {
  & terraform @targetedArgs
  exit $LASTEXITCODE
}
finally {
  Pop-Location
}
