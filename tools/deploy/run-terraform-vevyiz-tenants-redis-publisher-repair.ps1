param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$TerraformArgs
)

$ErrorActionPreference = "Stop"

if (-not $TerraformArgs -or $TerraformArgs.Count -eq 0) {
  throw "Usage: powershell -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-repair.ps1 <plan|apply> <terraform args...>"
}

$terraformCommand = $TerraformArgs[0]
if ($terraformCommand -notin @("plan", "apply")) {
  throw "Redis publisher repair helper only supports Terraform plan/apply, not: $terraformCommand"
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$terraformDir = Join-Path $repoRoot "deploy\terraform\envs\prod"
$defaultVarFile = "-var-file=../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json"

$redisPublisherTargets = @(
  'module.tenant_cell.random_password.runtime_secret[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password\"]',
  'module.tenant_cell.google_secret_manager_secret.tenant[\"vevyiz-tenants-premium-cell-redis-publisher-acl-fragment\"]',
  'module.tenant_cell.google_secret_manager_secret.tenant[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password\"]',
  'module.tenant_cell.google_secret_manager_secret.tenant[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-url\"]',
  'module.tenant_cell.google_secret_manager_secret_version.runtime[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password\"]',
  'module.tenant_cell.google_secret_manager_secret_version.runtime[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-url\"]',
  'module.tenant_cell.google_service_account.workload[\"redis-publisher-bridge\"]',
  'module.tenant_cell.google_service_account.workload[\"redis-publisher-gateway\"]',
  'module.tenant_cell.google_service_account_iam_member.workload_identity[\"redis-publisher-bridge\"]',
  'module.tenant_cell.google_service_account_iam_member.workload_identity[\"redis-publisher-gateway\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-api-internal-service-token:redis-publisher-bridge\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-redis-publisher-acl-fragment:redis-publisher-bridge\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password:redis-publisher-gateway\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-redis-publisher-gateway-url:redis-publisher-bridge\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-analytics-redis-url:redis-publisher-bridge\"]',
  'module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[\"vevyiz-tenants-premium-cell-topology-redis-url:redis-publisher-bridge\"]'
)

$targetArgs = @(
  foreach ($target in $redisPublisherTargets) {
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
