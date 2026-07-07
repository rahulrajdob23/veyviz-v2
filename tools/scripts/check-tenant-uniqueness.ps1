param(
  [string]$ComposeFile = "docker-compose.vm.yml",
  [string]$EnvFile = ".env.local.vm",
  [string]$MongoDb = "veyviz",
  [string]$OutputPath = ""
)

$ErrorActionPreference = "Stop"

function Invoke-Compose {
  param([string[]]$ComposeArgsInput)
  $composeArgs = @("compose", "-f", $ComposeFile, "--env-file", $EnvFile) + $ComposeArgsInput
  & docker @composeArgs
}

function New-Check {
  param(
    [string]$Name,
    [string]$Collection,
    [string[]]$Keys,
    [string[]]$Required = @()
  )
  return @{
    name = $Name
    collection = $Collection
    keys = $Keys
    required = $Required
  }
}

$checks = @(
  (New-Check -Name "recordings.tenantId+id" -Collection "recordings" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "perimeters.tenantId+id" -Collection "perimeters" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "sites.tenantId+id" -Collection "sites" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "agents.tenantId+id" -Collection "agents" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "cameras.tenantId+id" -Collection "cameras" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "cameras.tenantId+agentId+cameraId" -Collection "cameras" -Keys @("tenantId", "agentId", "cameraId") -Required @("tenantId", "agentId", "cameraId")),
  (New-Check -Name "zones.tenantId+id" -Collection "zones" -Keys @("tenantId", "id") -Required @("tenantId", "id")),
  (New-Check -Name "zones.tenantId+floorId+name" -Collection "zones" -Keys @("tenantId", "floorId", "name") -Required @("tenantId", "floorId", "name")),
  (New-Check -Name "alerts.tenantId+dedupeKey" -Collection "alerts" -Keys @("tenantId", "dedupeKey") -Required @("tenantId", "dedupeKey")),
  (New-Check -Name "alerts.tenantId+id(sparse)" -Collection "alerts" -Keys @("tenantId", "id") -Required @("tenantId", "id"))
)

$checksJson = $checks | ConvertTo-Json -Depth 8 -Compress
$dbNameJson = ('"{0}"' -f ($MongoDb.Replace('\', '\\').Replace('"', '\"')))

$jsTemplate = @'
const dbName = __DB_NAME__;
const checks = __CHECKS_JSON__;
const dbRef = db.getSiblingDB(dbName);

function buildMatch(required) {
  const match = {};
  for (const field of required || []) {
    match[field] = { $exists: true, $ne: null, $ne: '' };
  }
  return match;
}

function buildGroupId(keys) {
  const id = {};
  for (const key of keys) id[key] = `$${key}`;
  return id;
}

const results = [];
for (const check of checks) {
  const pipeline = [
    { $match: buildMatch(check.required || check.keys) },
    { $group: { _id: buildGroupId(check.keys), count: { $sum: 1 }, sampleDocIds: { $push: '$_id' } } },
    { $match: { count: { $gt: 1 } } },
    { $project: { _id: 1, count: 1, sampleDocIds: { $slice: ['$sampleDocIds', 5] } } },
    { $sort: { count: -1 } },
    { $limit: 200 }
  ];

  const duplicates = dbRef.getCollection(check.collection).aggregate(pipeline).toArray();
  const duplicateRowCount = duplicates.reduce((acc, row) => acc + Number(row.count || 0), 0);
  results.push({
    name: check.name,
    collection: check.collection,
    keys: check.keys,
    duplicateGroupCount: duplicates.length,
    duplicateRowCount,
    duplicates
  });
}

const report = {
  generatedAtUtc: new Date().toISOString(),
  dbName,
  hasDuplicates: results.some((row) => row.duplicateGroupCount > 0),
  checks: results
};

print(JSON.stringify(report));
'@

$js = $jsTemplate.Replace('__DB_NAME__', $dbNameJson).Replace('__CHECKS_JSON__', $checksJson)

$tmpDir = Join-Path ".tmp" "scripts"
if (-not (Test-Path $tmpDir)) {
  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
}
$tmpJsPath = Join-Path $tmpDir "tenant-uniqueness-check.js"
Set-Content -Path $tmpJsPath -Value $js -Encoding utf8

try {
  Invoke-Compose @("cp", $tmpJsPath, "mongo:/tmp/tenant-uniqueness-check.js") | Out-Null
  $rawOutput = Invoke-Compose @("exec", "-T", "mongo", "mongosh", "--quiet", "/tmp/tenant-uniqueness-check.js")
}
finally {
  Remove-Item -Path $tmpJsPath -ErrorAction SilentlyContinue
}

if ($null -eq $rawOutput) {
  throw "Tenant uniqueness check produced no output."
}

$outputLines =
if ($rawOutput -is [string]) {
  $rawOutput -split "`r?`n"
} else {
  @($rawOutput)
}

$jsonLine = ($outputLines | Where-Object { $_ -and $_.Trim().StartsWith("{") } | Select-Object -Last 1)
if (-not $jsonLine) {
  throw "Failed to parse mongosh output from tenant uniqueness check. Raw output: $($outputLines -join ' | ')"
}

$report = $jsonLine | ConvertFrom-Json

if (-not $OutputPath) {
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $OutputPath = Join-Path "artifacts/tenant-hygiene" "tenant-uniqueness-$stamp.json"
}

$outputDir = Split-Path -Parent $OutputPath
if ($outputDir -and -not (Test-Path $outputDir)) {
  New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$report | ConvertTo-Json -Depth 100 | Set-Content -Path $OutputPath -Encoding utf8

Write-Host "Tenant uniqueness report: $OutputPath"
Write-Host ""

$rows = @()
foreach ($check in $report.checks) {
  $rows += [PSCustomObject]@{
    Check = $check.name
    Collection = $check.collection
    DuplicateGroups = [int]$check.duplicateGroupCount
    DuplicateRows = [int]$check.duplicateRowCount
  }
}

$rows | Format-Table -AutoSize

if ($report.hasDuplicates) {
  Write-Error "Tenant uniqueness check found duplicates. Resolve collisions before applying unique index migrations."
  exit 2
}

Write-Host ""
Write-Host "Tenant uniqueness check passed: no duplicate key groups found."
