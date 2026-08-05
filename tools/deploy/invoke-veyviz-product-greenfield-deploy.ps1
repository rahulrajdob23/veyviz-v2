[CmdletBinding()]
param(
  [ValidateSet('All', 'BootstrapProject', 'BootstrapState', 'Foundation', 'Builds', 'Runtime', 'Edge', 'Dns', 'Certificates', 'Proof')]
  [string[]]$Phase = @('All'),
  [ValidateSet('Plan', 'ApplyApprovedPlan')]
  [string]$TerraformAction = 'Plan',
  [string]$ApprovedPlanDigest = '',
  [string]$PlanStorePath = '',
  [string]$BootstrapAuthorityStatePath = '',
  [string]$PrivateConfigPath = '',
  [string]$TargetProfilePath = '',
  [string]$EnvironmentName = '',
  [string]$GoogleCredentialsPath = '',
  [string]$ProjectBootstrapTfvarsPath = '',
  [string]$ExpectedOperatorAccount = '',
  [string]$ConfirmBackupMode = '',
  [string]$RunId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ'),
  [string]$BuildTag = '',
  [string]$DeclaredSourceRemote = 'origin',
  [string]$DeclaredSourceRepository = 'https://github.com/accumenbridge/veyviz-mobile-app-v1.git',
  [ValidateRange(1, 240)]
  [int]$CertificatePollAttempts = 40,
  [ValidateRange(1, 300)]
  [int]$CertificatePollIntervalSeconds = 30,
  [switch]$Execute,
  [switch]$DryRun,
  [switch]$AllowOrchestratorOnlyResume,
  [switch]$AllowInfrastructureOnlyResume,
  # Submit Cloud Build from a `git archive HEAD` tarball instead of letting
  # gcloud walk and tar the working directory itself.
  #
  # Why this exists: gcloud's own source archiver is broken on Windows. It dies
  # with `PermissionError [WinError 32] ... file.tgz` while gzipping, holding
  # its own temp file. Measured 2026-08-04 across seven runs: it fails at 431
  # MB, 383 MB and 54 MB alike, on C: and on a fresh directory on E:, with an
  # antivirus exclusion in place, before and after a full SDK update
  # (563.0.0 -> 579.0.0), using its own bundled interpreter. Size, scanner,
  # temp location and SDK version are all ruled out.
  #
  # Why it is not merely a workaround: this phase already refuses a dirty
  # worktree and an unpushed HEAD so that image provenance is reproducible.
  # gcloud walks the WORKING DIRECTORY, which can sweep in files that are not
  # in the commit. `git archive HEAD` is exactly the commit and nothing else,
  # so the tarball matches the provenance the phase already claims.
  #
  # Off by default: the default path stays byte-identical to what has shipped.
  [switch]$UseGitArchiveSource
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

if ($Execute -and $DryRun) {
  throw 'Choose either -Execute or -DryRun, not both.'
}
if ($TargetProfilePath -and $EnvironmentName) {
  throw ('Choose either -TargetProfilePath (a rendered portable handoff pack) or -EnvironmentName ' +
    '(a committed deploy/config/environments/<name>.json), not both. They name the target two ' +
    'different ways and the two answers can disagree.')
}

$preview = -not $Execute
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$project = 'veyviz-product'
$region = 'asia-south1'
# Where the CLUSTER lives, which is not always the region. A regional cluster's
# location is the region; a zonal one's is a single zone, and `get-credentials`
# refuses to find it by region ("Could not find [...] in [asia-south1]. Did you
# mean [...] in [asia-south1-b]?"). Production is regional so the two match;
# staging is zonal, so it must be told the zone.
$clusterLocation = 'asia-south1'
$cluster = 'veyviz-product-gke-asia-south1'
$namespace = 'veyviz-product'
$release = 'veyviz-product'
$registry = 'asia-south1-docker.pkg.dev/veyviz-product/veyviz'
$stateBucket = 'veyviz-tfstate-veyviz-product'
$projectBootstrapDir = Join-Path $repoRoot 'deploy\terraform\bootstrap-project'
$bootstrapDir = Join-Path $repoRoot 'deploy\terraform\bootstrap-state'
$terraformDir = Join-Path $repoRoot 'deploy\terraform\envs\prod'
$backendPath = Join-Path $terraformDir 'backend-veyviz-product.hcl'
$tfvarsPath = Join-Path $repoRoot 'deploy\config\tenants\veyviz-product.premium-shared-cost.tfvars.json'
$chartPath = Join-Path $repoRoot 'deploy\helm\veyviz-hub'
$baseValuesPath = Join-Path $chartPath 'values.yaml'
$productValuesPath = Join-Path $chartPath 'veyviz-product-premium-shared-cost.yaml'
$tailscaleChartPath = Join-Path $repoRoot 'deploy\helm\tailscale-operator'
$tailscaleValuesPath = Join-Path $tailscaleChartPath 'values.yaml'
$firstPartyCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.images.yaml'
$externalCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.external-images.yaml'
$signingCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.sign-image.yaml'
$targetRendererPath = Join-Path $repoRoot 'tools\deploy\render-greenfield-target-profile.mjs'
$gcloudCommand = if ([System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT) { 'gcloud.cmd' } else { 'gcloud' }
$targetProfile = $null
$resolvedTargetProfilePath = ''
# Initialised before the target branch below so Set-StrictMode 2.0 can never read
# an environment-derived value on a run that did not pass -EnvironmentName.
$environmentInput = $null
$environmentInputPath = ''
$environmentSecretPrefix = ''
$environmentBaseDomain = ''
$environmentAppDomain = ''
$environmentIngestDomain = ''
$environmentReleaseServiceAccountId = ''
$environmentReleaseSourceBucket = ''
$environmentReleaseEvidenceBucket = ''
if ($TargetProfilePath) {
  $resolvedTargetProfilePath = (Resolve-Path -LiteralPath $TargetProfilePath).Path
  $targetProfile = Get-Content -LiteralPath $resolvedTargetProfilePath -Raw | ConvertFrom-Json
  $requiredTargetFields = @(
    'project', 'region', 'cluster', 'namespace', 'release', 'registry', 'stateBucket',
    'backendPath', 'tfvarsPath', 'productValuesPath', 'secretPrefix', 'baseDomain', 'appDomain',
    'ingestDomain', 'dnsManagedZone', 'releaseServiceAccountId', 'releaseSourceBucket',
    'releaseEvidenceBucket'
  )
  foreach ($field in $requiredTargetFields) {
    if (-not [string]$targetProfile.$field) {
      throw "TargetProfilePath is missing required field $field."
    }
  }
  $profileRoot = Split-Path -Parent $resolvedTargetProfilePath
  $resolveProfileFile = {
    param([string]$Value)
    $candidate = if ([System.IO.Path]::IsPathRooted($Value)) { $Value } else { Join-Path $profileRoot $Value }
    return [System.IO.Path]::GetFullPath($candidate)
  }
  $project = [string]$targetProfile.project
  $region = [string]$targetProfile.region
  $clusterLocation = if ($targetProfile.PSObject.Properties['clusterLocation'] -and
    "$($targetProfile.clusterLocation)") { [string]$targetProfile.clusterLocation } else { $region }
  $cluster = [string]$targetProfile.cluster
  $namespace = [string]$targetProfile.namespace
  $release = [string]$targetProfile.release
  $registry = [string]$targetProfile.registry
  $stateBucket = [string]$targetProfile.stateBucket
  $backendPath = & $resolveProfileFile ([string]$targetProfile.backendPath)
  $tfvarsPath = & $resolveProfileFile ([string]$targetProfile.tfvarsPath)
  $productValuesPath = & $resolveProfileFile ([string]$targetProfile.productValuesPath)
  if ($targetProfile.projectBootstrapTfvarsPath -and -not $ProjectBootstrapTfvarsPath) {
    $ProjectBootstrapTfvarsPath = & $resolveProfileFile ([string]$targetProfile.projectBootstrapTfvarsPath)
  }
} elseif ($EnvironmentName) {
  # Committed environment. The three deployment inputs are generated and tracked, so
  # every name below must match tools/deploy/render-greenfield-target-profile.mjs
  # (normalizeEnvironmentInput). Preflight re-runs that renderer in --check mode, which
  # is what stops a hand-edited tfvars or Helm values file from being deployed.
  if ($EnvironmentName -notmatch '^[a-z][a-z0-9-]{1,40}$') {
    throw "EnvironmentName must be a lowercase file name under deploy\config\environments; got '$EnvironmentName'."
  }
  $environmentsDirectory = Join-Path $repoRoot 'deploy\config\environments'
  $environmentInputPath = Join-Path $environmentsDirectory "$EnvironmentName.json"
  if (-not (Test-Path -LiteralPath $environmentInputPath -PathType Leaf)) {
    $availableEnvironments = @(
      Get-ChildItem -LiteralPath $environmentsDirectory -Filter '*.json' -ErrorAction SilentlyContinue |
        ForEach-Object { $_.BaseName }
    ) -join ', '
    if (-not $availableEnvironments) { $availableEnvironments = '<none>' }
    throw ("Unknown environment '$EnvironmentName': expected $environmentInputPath. " +
      "Available environments: $availableEnvironments.")
  }
  $environmentInput = Get-Content -LiteralPath $environmentInputPath -Raw | ConvertFrom-Json
  $environmentField = {
    param([string]$Name, [string]$Default = '')
    $property = $environmentInput.PSObject.Properties[$Name]
    if ($property -and "$($property.Value)") { return [string]$property.Value }
    return $Default
  }
  foreach ($field in @('gcpProjectId', 'region', 'hubDomain', 'ingestDomain')) {
    if (-not (& $environmentField $field)) {
      throw "Environment input $environmentInputPath is missing required field $field."
    }
  }
  $project = & $environmentField 'gcpProjectId'
  $region = & $environmentField 'region'
  # A zonal cluster is addressed by its zone, not the region it sits in. Reading
  # this from the same `zone` field the Terraform inputs are rendered from keeps
  # one source of truth for the location.
  $environmentZone = & $environmentField 'zone'
  $clusterLocation = if ((& $environmentField 'zonalCluster') -eq 'True' -or
    (& $environmentField 'zonalCluster') -eq 'true') {
    if (-not $environmentZone) {
      throw "Environment input $environmentInputPath sets zonalCluster but no zone."
    }
    $environmentZone
  } else { $region }
  $isolationTier = & $environmentField 'isolationTier' 'premium-cell'
  $environmentProfile = & $environmentField 'profile' 'premium-shared-cost'
  $artifactRegistryRepository = & $environmentField 'artifactRegistryRepository' 'veyviz'
  $cluster = "$project-gke-$region"
  $namespace = $project
  $release = $project
  $registry = "$region-docker.pkg.dev/$project/$artifactRegistryRepository"
  $stateBucket = "veyviz-tfstate-$project"
  $backendPath = Join-Path $terraformDir "backend-$project.hcl"
  $tfvarsPath = Join-Path $repoRoot "deploy\config\tenants\$project.$environmentProfile.tfvars.json"
  $productValuesPath = Join-Path $chartPath "$project-$environmentProfile.yaml"
  $environmentSecretPrefix = "$project-$isolationTier"
  $environmentAppDomain = & $environmentField 'hubDomain'
  $environmentIngestDomain = & $environmentField 'ingestDomain'
  # The base domain is the zone whose authoritative name servers the DNS/TLS verifier
  # queries for the parent delegation (verify-greenfield-dns-tls.mjs resolvePublicNs).
  # It is therefore the registrable parent of hubDomain: staging.veyviz.com -> veyviz.com.
  #
  # ponytail: last two labels, no public-suffix list. An environment on a multi-label
  # public suffix (hub.example.co.uk) would derive co.uk and query the wrong zone. That
  # is not silently wrong for any Veyviz domain today, and the correct fix when it
  # matters is an explicit baseDomain field, not a bigger guess.
  $appLabels = $environmentAppDomain.Split('.')
  if ($appLabels.Count -lt 2) {
    throw ("hubDomain ($environmentAppDomain) in $environmentInputPath must have at least " +
      'two DNS labels so the base domain can be derived.')
  }
  $environmentBaseDomain = ($appLabels[-2], $appLabels[-1]) -join '.'
  # ingestDomain must sit in the same zone, because one base domain is used to verify the
  # delegation covering BOTH hostnames. Two registrable parents need two delegation checks,
  # which this orchestrator does not model: fail loudly rather than verify only the hub.
  # (Keep this file pure ASCII. PowerShell reads it as ANSI here, so a stray em-dash is a
  # parse error, not a typo.)
  if ($environmentIngestDomain -ne $environmentBaseDomain -and
      -not $environmentIngestDomain.EndsWith(".$environmentBaseDomain")) {
    throw ("ingestDomain ($environmentIngestDomain) in $environmentInputPath is not inside the " +
      "base domain derived from hubDomain ($environmentBaseDomain). Both hostnames must share " +
      'one registrable domain so a single parent delegation check covers them.')
  }
  $environmentReleaseServiceAccountId = "$project-release-build"
  $environmentReleaseSourceBucket = "$project-cloudbuild-release-source"
  $environmentReleaseEvidenceBucket = "$project-release-evidence"
}
if ($ProjectBootstrapTfvarsPath) {
  $ProjectBootstrapTfvarsPath = [System.IO.Path]::GetFullPath($ProjectBootstrapTfvarsPath)
}
# Repo-relative form of the resolved tfvars file. Assert-OrchestratorOnlyResume compares
# against `git diff --name-only` and the release-config snapshot, both of which use forward
# slashes relative to the repo root. It must follow the target, or a staging
# infrastructure-only resume would allow and exclude PRODUCTION's tfvars file.
$tfvarsRepoPath = if ($tfvarsPath.StartsWith($repoRoot.TrimEnd('\') + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
  $tfvarsPath.Substring($repoRoot.Length + 1).Replace('\', '/')
} else {
  'external/' + [System.IO.Path]::GetFileName($tfvarsPath)
}
$secretPrefix = if ($targetProfile) { [string]$targetProfile.secretPrefix } elseif ($environmentInput) { $environmentSecretPrefix } else { 'veyviz-product-premium-cell' }
$baseDomain = if ($targetProfile) { [string]$targetProfile.baseDomain } elseif ($environmentInput) { $environmentBaseDomain } else { 'veyviz.com' }
$appDomain = if ($targetProfile) { [string]$targetProfile.appDomain } elseif ($environmentInput) { $environmentAppDomain } else { 'hub.veyviz.com' }
$ingestDomain = if ($targetProfile) { [string]$targetProfile.ingestDomain } elseif ($environmentInput) { $environmentIngestDomain } else { 'hubingest.veyviz.com' }
$dnsManagedZone = if ($targetProfile) { [string]$targetProfile.dnsManagedZone } else { '' }
$releaseServiceAccountId = if ($targetProfile) { [string]$targetProfile.releaseServiceAccountId } elseif ($environmentInput) { $environmentReleaseServiceAccountId } else { 'veyviz-product-release-build' }
$releaseSourceBucket = if ($targetProfile) { [string]$targetProfile.releaseSourceBucket } elseif ($environmentInput) { $environmentReleaseSourceBucket } else { 'veyviz-product-cloudbuild-release-source' }
$releaseEvidenceBucket = if ($targetProfile) { [string]$targetProfile.releaseEvidenceBucket } elseif ($environmentInput) { $environmentReleaseEvidenceBucket } else { 'veyviz-product-release-evidence' }
$expectedOperatorAccount = if ($ExpectedOperatorAccount) { $ExpectedOperatorAccount } elseif ($targetProfile -or $environmentInput) { '' } else { 'cloud.admin@veyviz.com' }

# Terraform authenticates with Application Default Credentials, NOT the gcloud active
# configuration. This host's ADC is a user account whose quota project is veyviz-product,
# so an operator following the runbook literally can apply a staging plan with production
# credentials. Pinning the key file here removes the ambiguity for the life of the script.
if ($GoogleCredentialsPath) {
  if (-not (Test-Path -LiteralPath $GoogleCredentialsPath -PathType Leaf)) {
    throw "GoogleCredentialsPath does not exist: $GoogleCredentialsPath"
  }
  $resolvedGoogleCredentialsPath = (Resolve-Path -LiteralPath $GoogleCredentialsPath).Path
  $googleCredentialDocument = Get-Content -LiteralPath $resolvedGoogleCredentialsPath -Raw | ConvertFrom-Json
  $googleCredentialProjectProperty = $googleCredentialDocument.PSObject.Properties['project_id']
  $googleCredentialProject = if ($googleCredentialProjectProperty) { [string]$googleCredentialProjectProperty.Value } else { '' }
  if (-not $googleCredentialProject) {
    throw "GoogleCredentialsPath $resolvedGoogleCredentialsPath has no project_id, so it cannot be checked against target project $project."
  }
  if ($googleCredentialProject -ne $project) {
    throw ("GoogleCredentialsPath $resolvedGoogleCredentialsPath belongs to project " +
      "$googleCredentialProject but this run targets $project. Terraform reads Application " +
      'Default Credentials, so continuing would apply this plan to the wrong project.')
  }
  $env:GOOGLE_APPLICATION_CREDENTIALS = $resolvedGoogleCredentialsPath
} elseif ($Execute) {
  Write-Warning ("No -GoogleCredentialsPath was supplied, so Terraform will authenticate with this " +
    "host's ambient Application Default Credentials. Terraform does NOT read the gcloud active " +
    "configuration, so a matching 'gcloud config get-value project' proves nothing. Confirm those " +
    "credentials belong to $project before approving or applying any plan.")
}

$phaseOrder = @()
if ($ProjectBootstrapTfvarsPath) { $phaseOrder += 'BootstrapProject' }
$phaseOrder += @('BootstrapState', 'Foundation', 'Builds', 'Runtime', 'Edge', 'Dns', 'Certificates', 'Proof')
$selectedPhases = if ($Phase -contains 'All') {
  $phaseOrder
} else {
  @($phaseOrder | Where-Object { $Phase -contains $_ })
}

if (@($selectedPhases).Count -eq 0) {
  $unavailable = @($Phase | Where-Object { $phaseOrder -notcontains $_ })
  if ($unavailable -contains 'BootstrapProject') {
    throw ('BootstrapProject is not available for this target. It is only offered when ' +
      '-ProjectBootstrapTfvarsPath is supplied, or when -TargetProfilePath points at a rendered ' +
      'target-profile.json containing projectBootstrapTfvarsPath. Re-render the target profile ' +
      'with tools/deploy/render-greenfield-target-profile.mjs, or skip this phase when the ' +
      'project already exists.')
  }
  throw ("No runnable phase was selected. Requested: $($Phase -join ', '). " +
    "Available for this target: $($phaseOrder -join ', ').")
}

if ($RunId -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$' -or $RunId.Contains('..')) {
  throw 'RunId must be 1-80 safe filename characters and cannot contain "..".'
}
if (-not $BuildTag) {
  $BuildTag = "greenfield-$($RunId.ToLowerInvariant())"
}
if ($BuildTag.Length -gt 128 -or $BuildTag -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*$') {
  throw 'BuildTag is not a valid container tag.'
}

$artifactDir = Join-Path $repoRoot "artifacts\deploy\$project-greenfield\$RunId"
$planStoreRoot = if ($PlanStorePath) {
  [System.IO.Path]::GetFullPath($PlanStorePath)
} else {
  Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Veyviz\release-plans\$RunId"
}
$repoPrefix = $repoRoot.TrimEnd('\') + '\'
if ($planStoreRoot.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'PlanStorePath must be outside the Git repository because saved plans can contain sensitive values.'
}

$bootstrapAuthorityStatePath = if ($BootstrapAuthorityStatePath) {
  [System.IO.Path]::GetFullPath($BootstrapAuthorityStatePath)
} else {
  Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Veyviz\bootstrap-authority\$project\terraform.tfstate"
}
if ($bootstrapAuthorityStatePath.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'BootstrapAuthorityStatePath must be outside the Git repository.'
}
$projectBootstrapPlanEvidencePath = Join-Path $artifactDir 'bootstrap-project.plan.txt'
$bootstrapPlanEvidencePath = Join-Path $artifactDir 'bootstrap-state.plan.txt'
$foundationPlanEvidencePath = Join-Path $artifactDir 'foundation-no-edge.plan.txt'
$edgePlanEvidencePath = Join-Path $artifactDir 'edge.plan.txt'
$projectBootstrapPlanMetadataPath = Join-Path $artifactDir 'bootstrap-project.plan.json'
$bootstrapPlanMetadataPath = Join-Path $artifactDir 'bootstrap-state.plan.json'
$foundationPlanMetadataPath = Join-Path $artifactDir 'foundation-no-edge.plan.json'
$edgePlanMetadataPath = Join-Path $artifactDir 'edge.plan.json'
$runManifestPath = Join-Path $artifactDir 'release-run.json'
$dnsHandoffPath = Join-Path $artifactDir 'dns-handoff.json'
$certificateProofPath = Join-Path $artifactDir 'certificate-status-proof.json'
$dnsTlsProofPath = Join-Path $artifactDir 'dns-tls-proof.json'
$helmStatusPath = Join-Path $artifactDir 'helm-release-status.json'
$firstPartyBuildPath = Join-Path $artifactDir 'cloudbuild-first-party.json'
$externalBuildPath = Join-Path $artifactDir 'cloudbuild-external.json'
$externalEvidencePath = Join-Path $artifactDir 'external-image-evidence.json'
$signingManifestPath = Join-Path $artifactDir 'image-signing-manifest.json'
$signingEvidenceDir = Join-Path $artifactDir 'image-signing-builds'
$signingSummaryPath = Join-Path $artifactDir 'image-signing-summary.json'
$tailscaleImageOverlayPath = Join-Path $artifactDir 'tailscale-image-digests.values.yaml'
$tailscaleRuntimePath = Join-Path $artifactDir 'terraform-tailscale-runtime-values.json'
$tailscaleRuntimeOverlayPath = Join-Path $artifactDir 'tailscale-runtime.values.yaml'
$terraformRuntimePath = Join-Path $artifactDir 'terraform-helm-runtime-values.json'
$runtimeOverlayPath = Join-Path $artifactDir 'terraform-runtime.values.yaml'
$imageOverlayPath = Join-Path $artifactDir 'image-digests.values.yaml'
$productProofPath = Join-Path $artifactDir 'product-proof.log'

if ($Execute -and $Phase -contains 'All') {
  throw 'Execute requires exactly one explicit phase; -Phase All is preview-only.'
}
if ($Execute -and @($selectedPhases).Count -ne 1) {
  throw 'Execute requires exactly one explicit phase per invocation so Terraform approval gates and operator handoffs cannot be bypassed.'
}
$selectedTerraformPhases = @($selectedPhases | Where-Object { $_ -in @('BootstrapProject', 'BootstrapState', 'Foundation', 'Edge') })
if ($TerraformAction -eq 'ApplyApprovedPlan' -and $selectedTerraformPhases.Count -ne 1) {
  throw 'ApplyApprovedPlan requires exactly one of BootstrapState, Foundation, or Edge.'
}
if ($TerraformAction -eq 'Plan' -and $ApprovedPlanDigest) {
  throw 'ApprovedPlanDigest is valid only with -TerraformAction ApplyApprovedPlan.'
}

# MongoDB backup gate. Foundation is the phase that creates whichever backup
# mechanism this target is configured for, and the two mechanisms are mutually
# exclusive: applying the other one deletes the mechanism in use and leaves a gap
# until the new one first runs. So the operator states which one they mean instead
# of inheriting it from a file they may not have read.
#
# The configured value is read from the target's OWN tfvars, never re-derived, so
# the notice can never disagree with what Terraform applies. Missing key means the
# Terraform default, which is snapshot.
#
# (Keep this file pure ASCII. PowerShell reads it as ANSI here, so a stray em-dash
# is a parse error, not a typo.)
if (($selectedPhases -contains 'Foundation') -and (Test-Path -LiteralPath $tfvarsPath -PathType Leaf)) {
  $backupTfvars = Get-Content -LiteralPath $tfvarsPath -Raw | ConvertFrom-Json
  $backupTfvarsField = {
    param([string]$Name, [string]$Default = '')
    $property = $backupTfvars.PSObject.Properties[$Name]
    if ($property -and "$($property.Value)") { return [string]$property.Value }
    return $Default
  }
  $configuredBackupMode = & $backupTfvarsField 'mongodb_backup_mode' 'snapshot'
  $adoptsNamedDisk = (& $backupTfvarsField 'mongodb_data_disk_enabled' 'False') -eq 'True'

  $backupModeMeaning = switch ($configuredBackupMode) {
    'snapshot' {
      'daily Compute Engine snapshots of the MongoDB disk, kept for the configured retention. Nothing under Backup for GKE is created.'
    }
    'gke-backup' {
      'Backup for GKE. This enables the gkebackup API, bills per protected GiB, and creates NO disk snapshot schedule.'
    }
    default {
      throw ("mongodb_backup_mode in $tfvarsPath is '$configuredBackupMode'. " +
        'It must be snapshot or gke-backup. Fix the environment input and re-render; do not hand-edit the generated tfvars.')
    }
  }

  Write-Output "MongoDB backup mode: $configuredBackupMode"
  Write-Output "  What this creates: $backupModeMeaning"
  Write-Output "  Read from: $tfvarsPath (mongodb_backup_mode)"
  Write-Output '  The two modes are mutually exclusive. Switching a live environment stops the mechanism it is using now and leaves it uncovered until the new one first runs.'
  if ($adoptsNamedDisk) {
    Write-Output '  MongoDB will bind to the Terraform-owned named disk (mongodb_data_disk_enabled is true, paired with mongodb.adoptDisk in the Helm values).'
    Write-Output '  That is safe ONLY on a first install into an empty namespace. An environment that already holds data would come up EMPTY, with the real disk left detached.'
  }

  if ($ConfirmBackupMode) {
    if ($ConfirmBackupMode -ne $configuredBackupMode) {
      throw ("-ConfirmBackupMode says '$ConfirmBackupMode' but $tfvarsPath is configured for " +
        "'$configuredBackupMode'. Nothing was applied. Either confirm '$configuredBackupMode', or " +
        "change the environment input to '$ConfirmBackupMode' and re-render the profile.")
    }
  } elseif ($preview) {
    Write-Output "  Preview only. The Execute run of this phase requires -ConfirmBackupMode $configuredBackupMode, or an operator answering the prompt at the console."
  } elseif (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) {
    # Fail closed. An unattended run has nobody to ask, and silence is not consent.
    throw ("MongoDB backup mode '$configuredBackupMode' needs an operator confirmation and this run " +
      'has no interactive console. Read the notice above, then re-run with ' +
      "-ConfirmBackupMode $configuredBackupMode.")
  } else {
    $backupModeAnswer = Read-Host "Type the backup mode to confirm you have read the above ($configuredBackupMode)"
    if ("$backupModeAnswer".Trim() -ne $configuredBackupMode) {
      throw ("Backup mode confirmation did not match '$configuredBackupMode'. Nothing was applied.")
    }
  }
}

$allowedRuntimeSecretNames = @(
  "$secretPrefix-alerts-aisensy-api-campaign-key",
  "$secretPrefix-alerts-smtp-password",
  "$secretPrefix-alerts-twilio-auth-token",
  "$secretPrefix-forensics-processor-bearer-token",
  "$secretPrefix-keycloak-smtp-password",
  "$secretPrefix-reports-smtp-pass",
  "$secretPrefix-reports-smtp-user",
  "$secretPrefix-reports-summary-llm-api-key"
)
$requiredRuntimeSecretNames = @(
  "$secretPrefix-alerts-aisensy-api-campaign-key",
  "$secretPrefix-alerts-smtp-password",
  "$secretPrefix-keycloak-smtp-password",
  "$secretPrefix-reports-smtp-pass",
  "$secretPrefix-reports-smtp-user"
)
$tailscaleOAuthClientIdSecret = "$secretPrefix-tailscale-oauth-client-id"
$tailscaleOAuthClientSecretSecret = "$secretPrefix-tailscale-oauth-client-secret"

function Format-CommandArgument {
  param([string]$Value)
  if ($Value -match '[\s"]') {
    return '"' + ($Value -replace '"', '\"') + '"'
  }
  return $Value
}

function Write-PlannedCommand {
  param(
    [string]$Stage,
    [string]$FilePath,
    [string[]]$Arguments
  )
  $rendered = @($Arguments | ForEach-Object { Format-CommandArgument $_ }) -join ' '
  Write-Output "[DRY-RUN][$Stage] $FilePath $rendered"
}

function Invoke-NativeCommand {
  param(
    [string]$Stage,
    [string]$FilePath,
    [string[]]$Arguments,
    [string[]]$DisplayArguments = $Arguments
  )
  if ($preview) {
    Write-PlannedCommand -Stage $Stage -FilePath $FilePath -Arguments $DisplayArguments
    return
  }
  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Stage failed while running $FilePath (exit $LASTEXITCODE)."
  }
}

function Invoke-NativeCapture {
  param(
    [string]$Stage,
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$OutputPath,
    [string[]]$DisplayArguments = $Arguments
  )
  if ($preview) {
    Write-PlannedCommand -Stage $Stage -FilePath $FilePath -Arguments $DisplayArguments
    Write-Output "[DRY-RUN][$Stage] write safe output to $OutputPath"
    return
  }
  $output = & $FilePath @Arguments
  $exitCode = $LASTEXITCODE
  if ($exitCode -ne 0) {
    throw "$Stage failed while running $FilePath (exit $exitCode)."
  }
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText(
    $OutputPath,
    ($output -join [Environment]::NewLine),
    $encoding
  )
}

function Get-NativeValue {
  param(
    [string]$Stage,
    [string]$FilePath,
    [string[]]$Arguments
  )
  if ($preview) {
    Write-PlannedCommand -Stage $Stage -FilePath $FilePath -Arguments $Arguments
    return $null
  }
  $output = & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Stage failed while running $FilePath (exit $LASTEXITCODE)."
  }
  return ($output -join [Environment]::NewLine).Trim()
}

function Write-SafeJson {
  param([string]$Path, [object]$Value)
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, (($Value | ConvertTo-Json -Depth 12) + [Environment]::NewLine), $encoding)
}

function Get-Sha256Digest {
  param([string]$Path)
  return 'sha256:' + (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-TextSha256Digest {
  param([string]$Value)
  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Value)
    return 'sha256:' + ([System.BitConverter]::ToString($algorithm.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $algorithm.Dispose()
  }
}

function Get-ReleaseConfigSnapshot {
  $paths = [System.Collections.Generic.List[string]]::new()
  foreach ($path in @($PSCommandPath, $firstPartyCloudBuildConfigPath, $externalCloudBuildConfigPath,
      $signingCloudBuildConfigPath, $targetRendererPath, $tfvarsPath, $backendPath, $resolvedTargetProfilePath, $ProjectBootstrapTfvarsPath) | Where-Object { $_ }) {
    $paths.Add((Resolve-Path -LiteralPath $path).Path)
  }
  foreach ($root in @((Join-Path $repoRoot 'deploy\terraform\bootstrap-project'), (Join-Path $repoRoot 'deploy\terraform\bootstrap-state'), (Join-Path $repoRoot 'deploy\terraform\modules'), $terraformDir, $chartPath, $tailscaleChartPath)) {
    foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object {
        $_.Extension -in @('.tf', '.hcl', '.yaml', '.yml')
      }) {
      $paths.Add($file.FullName)
    }
  }
  $entries = @($paths | Sort-Object -Unique | ForEach-Object {
      [pscustomobject]@{
        path = if ($_.StartsWith($repoRoot.TrimEnd('\') + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
          $_.Substring($repoRoot.Length + 1).Replace('\', '/')
        } else {
          'external/' + [System.IO.Path]::GetFileName($_)
        }
        sha256 = Get-Sha256Digest -Path $_
      }
    })
  $canonical = @($entries | ForEach-Object { "$($_.path)=$($_.sha256)" }) -join "`n"
  return [pscustomobject]@{ digest = Get-TextSha256Digest -Value $canonical; files = $entries }
}

function Get-SourceProvenance {
  param([switch]$RequirePushed)
  if ($preview) {
    return [pscustomobject]@{
      commit = '<HEAD>'; branch = '<current-branch>'; remote = $DeclaredSourceRemote
      remoteUrl = $DeclaredSourceRepository; upstream = "${DeclaredSourceRemote}/<current-branch>"
      upstreamCommit = '<remote-commit>'; clean = $true; pushedReachable = $RequirePushed.IsPresent
    }
  }

  $dirty = Get-NativeValue -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
    '-C', $repoRoot, 'status', '--porcelain=v1', '--untracked-files=all'
  )
  $commit = Get-NativeValue -Stage 'SourceProvenance' -FilePath 'git' -Arguments @('-C', $repoRoot, 'rev-parse', 'HEAD')
  $branch = Get-NativeValue -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
    '-C', $repoRoot, 'symbolic-ref', '--quiet', '--short', 'HEAD'
  )
  $remoteUrl = Get-NativeValue -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
    '-C', $repoRoot, 'remote', 'get-url', $DeclaredSourceRemote
  )
  $upstreamLines = & git -C $repoRoot rev-parse '--abbrev-ref' '--symbolic-full-name' '@{upstream}' 2>$null
  $upstream = if ($LASTEXITCODE -eq 0) { ($upstreamLines -join '').Trim() } else { '' }
  $upstreamCommit = ''
  $pushedReachable = $false

  if ($RequirePushed) {
    if ($dirty) { throw 'Builds requires a clean committed worktree so image provenance is reproducible.' }
    if ($remoteUrl.TrimEnd('/') -ne $DeclaredSourceRepository.TrimEnd('/')) {
      throw "Builds requires declared remote $DeclaredSourceRemote to resolve to $DeclaredSourceRepository; found $remoteUrl."
    }
    if (-not $upstream -or -not $upstream.StartsWith("$DeclaredSourceRemote/", [System.StringComparison]::Ordinal)) {
      throw "Builds requires the current branch to track the declared remote $DeclaredSourceRemote."
    }
    Invoke-NativeCommand -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
      '-C', $repoRoot, 'fetch', '--quiet', '--prune', $DeclaredSourceRemote
    )
    $upstreamCommit = Get-NativeValue -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
      '-C', $repoRoot, 'rev-parse', $upstream
    )
    & git -C $repoRoot merge-base --is-ancestor $commit $upstreamCommit
    if ($LASTEXITCODE -ne 0) {
      throw "Builds refuses HEAD $commit because it is not pushed/reachable from $upstream at the declared origin."
    }
    $pushedReachable = $true
  } elseif ($upstream) {
    $upstreamCommitLines = & git -C $repoRoot rev-parse $upstream 2>$null
    if ($LASTEXITCODE -eq 0) { $upstreamCommit = ($upstreamCommitLines -join '').Trim() }
  }

  return [pscustomobject]@{
    commit = $commit; branch = $branch; remote = $DeclaredSourceRemote; remoteUrl = $remoteUrl
    upstream = $upstream; upstreamCommit = $upstreamCommit; clean = -not [bool]$dirty
    pushedReachable = $pushedReachable
  }
}

function Update-ReleaseRunManifest {
  if ($preview) { return }
  $artifactRecords = @(
    Get-ChildItem -LiteralPath $artifactDir -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -ne $runManifestPath } | Sort-Object FullName | ForEach-Object {
        [pscustomobject]@{
          path = $_.FullName.Substring($artifactDir.Length + 1).Replace('\', '/')
          sha256 = Get-Sha256Digest -Path $_.FullName
        }
      }
  )
  Write-SafeJson -Path $runManifestPath -Value ([ordered]@{
      schemaVersion = 1; runId = $RunId
      target = [ordered]@{ project = $project; region = $region; cluster = $cluster; namespace = $namespace }
      source = $script:sourceProvenance; executor = $script:executorProvenance
      config = $script:releaseConfigSnapshot; artifacts = $artifactRecords
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    })
}

function Assert-OrchestratorOnlyResume {
  param($Existing, $CurrentSource, $CurrentConfig)

  if ($AllowOrchestratorOnlyResume -and $AllowInfrastructureOnlyResume) {
    throw 'Choose only one guarded Runtime resume mode.'
  }
  if (-not $AllowOrchestratorOnlyResume -and -not $AllowInfrastructureOnlyResume) {
    throw 'RunId resume refused because source commit or release configuration hashes changed.'
  }
  if (@($selectedPhases).Count -ne 1 -or @($selectedPhases)[0] -ne 'Runtime') {
    throw 'AllowOrchestratorOnlyResume is permitted only for the Runtime phase.'
  }

  $pushedSource = Get-SourceProvenance -RequirePushed
  if ($pushedSource.commit -ne $CurrentSource.commit) {
    throw 'Orchestrator-only resume could not verify the current pushed commit.'
  }
  & git -C $repoRoot merge-base --is-ancestor $Existing.source.commit $CurrentSource.commit
  if ($LASTEXITCODE -ne 0) {
    throw 'Orchestrator-only resume requires the image source commit to be an ancestor of the executor commit.'
  }

  $allowedChanges = @(
    'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',
    'tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs'
  )
  if ($AllowInfrastructureOnlyResume) {
    $allowedChanges += @(
      $tfvarsRepoPath,
      'deploy/terraform/envs/prod/main.tf',
      'deploy/terraform/envs/prod/variables.tf',
      'deploy/terraform/modules/tenant-cell/main.tf',
      'deploy/terraform/modules/tenant-cell/variables.tf',
      'tools/deploy/validate-veyviz-product-greenfield-config.mjs',
      'tools/deploy/validate-veyviz-product-greenfield-config.test.mjs',
      'tools/deploy/secret-security-boundaries.test.mjs',
      # A validator decides whether a run may proceed; it is not an input to what
      # gets deployed. The images and the chart are unchanged from what this run
      # already recorded, so allowing a validator fix here does not let a resume
      # deploy anything the manifest did not describe. Same precedent as
      # validate-veyviz-product-greenfield-config.mjs directly above.
      'tools/deploy/validate-helm-runtime-chart.mjs',
      'tools/deploy/helm-runtime-chart.test.mjs'
    )
  }
  $changedPaths = @(
    & git -C $repoRoot diff --name-only "$($Existing.source.commit)..$($CurrentSource.commit)" --
  )
  if ($LASTEXITCODE -ne 0) {
    throw 'Orchestrator-only resume could not compare source commits.'
  }
  $unexpectedChanges = @($changedPaths | Where-Object { $_ -and $_ -notin $allowedChanges })
  if ($unexpectedChanges.Count -gt 0) {
    throw "Orchestrator-only resume found non-orchestrator source changes: $($unexpectedChanges -join ', ')."
  }

  $orchestratorPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
  $excludedReleaseInputs = @($orchestratorPath)
  if ($AllowInfrastructureOnlyResume) {
    $excludedReleaseInputs += @($tfvarsRepoPath)
  }
  $existingFiles = @($Existing.config.files.GetEnumerator() | Where-Object {
      $_.path -notin $excludedReleaseInputs -and
      (-not $AllowInfrastructureOnlyResume -or -not $_.path.StartsWith('deploy/terraform/'))
    })
  $currentFiles = @($CurrentConfig.files.GetEnumerator() | Where-Object {
      $_.path -notin $excludedReleaseInputs -and
      (-not $AllowInfrastructureOnlyResume -or -not $_.path.StartsWith('deploy/terraform/'))
    })
  if ($existingFiles.Count -ne $currentFiles.Count) {
    throw 'Orchestrator-only resume found a declarative release file set change.'
  }
  foreach ($existingFile in $existingFiles) {
    $currentMatch = @($currentFiles | Where-Object { $_.path -eq $existingFile.path })
    if ($currentMatch.Count -ne 1 -or $currentMatch[0].sha256 -ne $existingFile.sha256) {
      throw "Orchestrator-only resume found changed release input $($existingFile.path)."
    }
  }
}

function Initialize-ReleaseRun {
  $currentSource = Get-SourceProvenance
  $currentConfig = Get-ReleaseConfigSnapshot
  $script:sourceProvenance = $currentSource
  $script:executorProvenance = $currentSource
  $script:releaseConfigSnapshot = $currentConfig
  if ($preview) { return }
  if (Test-Path -LiteralPath $runManifestPath) {
    $existing = Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json
    if ($existing.source.commit -ne $currentSource.commit -or
        $existing.config.digest -ne $currentConfig.digest) {
      Assert-OrchestratorOnlyResume -Existing $existing -CurrentSource $currentSource -CurrentConfig $currentConfig
      $script:sourceProvenance = $existing.source
      $script:releaseConfigSnapshot = $existing.config
    }
  }
  Update-ReleaseRunManifest
}
function Get-HelmMongoState {
  if ($preview) {
    return [pscustomobject]@{ Exists = $false; Phase = ''; NetworkMode = '' }
  }

  # A missing release is the expected greenfield state. PowerShell 5.1 turns
  # native stderr into a terminating error while the script preference is Stop,
  # so relax it only for this existence probe and restore it immediately.
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $null = & helm status $release '--namespace' $namespace '--output' 'json' 2>$null
    $statusExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($statusExitCode -ne 0) {
    return [pscustomobject]@{ Exists = $false; Phase = ''; NetworkMode = '' }
  }
  $rawValues = & helm get values $release '--namespace' $namespace '--output' 'json'
  if ($LASTEXITCODE -ne 0) {
    throw 'Runtime could not inspect the existing Helm release values.'
  }
  $values = ($rawValues -join [Environment]::NewLine) | ConvertFrom-Json
  $phase = [string]$values.mongodb.auth.phase
  $networkMode = [string]$values.mongodb.networkPolicy.mode
  return [pscustomobject]@{
    Exists = $true
    Phase = $phase
    NetworkMode = $networkMode
  }
}

function Write-HelmConvergenceEvidence {
  if ($preview) {
    Write-PlannedCommand -Stage 'Runtime' -FilePath 'helm' -Arguments @(
      'status', $release, '--namespace', $namespace, '--output', 'json'
    )
    Write-Output "[DRY-RUN][Runtime] write redacted Helm convergence status to $helmStatusPath"
    return
  }

  $rawStatus = Get-NativeValue -Stage 'Runtime' -FilePath 'helm' -Arguments @(
    'status', $release, '--namespace', $namespace, '--output', 'json'
  )
  $statusDocument = $rawStatus | ConvertFrom-Json
  $status = ([string]$statusDocument.info.status).ToLowerInvariant()
  $statusRelease = [string]$statusDocument.name
  $statusNamespace = [string]$statusDocument.namespace
  if ($statusRelease -ne $release -or $statusNamespace -ne $namespace) {
    throw 'Runtime Helm status returned an unexpected release or namespace.'
  }

  # Retain only convergence metadata. Raw Helm status can include notes,
  # rendered manifests, hooks, and values that do not belong in evidence.
  Write-SafeJson -Path $helmStatusPath -Value ([ordered]@{
      schemaVersion = 1; runId = $RunId
      sourceCommit = $script:sourceProvenance.commit
      configDigest = $script:releaseConfigSnapshot.digest
      command = @('helm', 'status', $release, '--namespace', $namespace, '--output', 'json')
      release = $statusRelease; namespace = $statusNamespace
      revision = [int]$statusDocument.version; status = $status
      complete = $status -eq 'deployed'
      observedAt = (Get-Date).ToUniversalTime().ToString('o')
    })
  if ($status -ne 'deployed') {
    throw "Runtime Helm release did not converge to deployed; observed $status."
  }
}

function Assert-Tool {
  param([string]$Name)
  if (-not $preview -and -not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command is unavailable: $Name"
  }
}

function Assert-Artifact {
  param([string]$Path, [string]$Description)
  if (-not $preview -and -not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "Missing $Description at $Path. Re-run the prerequisite phase with the same RunId."
  }
}

function Test-PlaceholderValue {
  param([object]$Value)
  if ($Value -isnot [string]) { return $true }
  $trimmed = $Value.Trim()
  if (-not $trimmed) { return $true }
  return $trimmed -match '^(<[^>]+>|CHANGE[_-]?ME|CHANGEME|TODO)$'
}

function Read-PrivateConfig {
  param([string]$Path)
  if (-not $Path) {
    throw 'PrivateConfigPath is required for Foundation, Runtime, and Edge phases.'
  }
  $resolvedPath = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).Path
  $repoPrefix = $repoRoot.TrimEnd('\') + '\'
  if ($resolvedPath.StartsWith($repoPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'PrivateConfigPath must be outside the Git repository.'
  }

  try {
    $config = Get-Content -LiteralPath $resolvedPath -Raw | ConvertFrom-Json
  } catch {
    throw 'PrivateConfigPath must contain valid JSON.'
  }

  $tailscaleProperty = $config.PSObject.Properties['tailscale']
  $tailscale = if ($null -eq $tailscaleProperty) { $null } else { $tailscaleProperty.Value }
  if ($null -eq $tailscale) {
    # Read each flat alias through its property object. Indexing a property that is
    # absent returns $null, and `.Value` on $null is a Set-StrictMode 2.0 error that
    # replaces the actionable "tailscale.clientId must be non-empty" message below
    # with "The property 'Value' cannot be found on this object". A private file that
    # simply omits the Tailscale keys is the common case, not an exotic one.
    $flatClientIdProperty = $config.PSObject.Properties['_tailscaleOAuthClientId']
    $flatClientSecretProperty = $config.PSObject.Properties['_tailscaleOAuthClientSecret']
    $tailscale = [pscustomobject]@{
      clientId = if ($null -eq $flatClientIdProperty) { $null } else { $flatClientIdProperty.Value }
      clientSecret = if ($null -eq $flatClientSecretProperty) { $null } else { $flatClientSecretProperty.Value }
    }
  }
  foreach ($field in @('clientId', 'clientSecret')) {
    $property = $tailscale.PSObject.Properties[$field]
    if ($null -eq $property -or (Test-PlaceholderValue $property.Value)) {
      throw "Private config tailscale.$field must be a non-empty, non-placeholder string."
    }
  }

  $overridesProperty = $config.PSObject.Properties['runtimeSecretValueOverrides']
  $overrides = if ($null -eq $overridesProperty) { $null } else { $overridesProperty.Value }
  if ($null -eq $overrides) {
    $flatOverrides = [ordered]@{}
    foreach ($name in $allowedRuntimeSecretNames) {
      $property = $config.PSObject.Properties[$name]
      if ($null -ne $property -and -not (Test-PlaceholderValue $property.Value)) {
        $flatOverrides[$name] = $property.Value
      }
    }
    $overrides = [pscustomobject]$flatOverrides
  }
  # Enumerated one property at a time: the flat reader above keeps only names that
  # match this target's secret prefix, so a private file written for another target
  # yields an empty object, and `.Properties.Name` on an empty collection is a
  # Set-StrictMode 2.0 error that hides the real "required secret is missing" message.
  $actualNames = @($overrides.PSObject.Properties | ForEach-Object { $_.Name })
  $unknownNames = @($actualNames | Where-Object { $allowedRuntimeSecretNames -notcontains $_ })
  if ($unknownNames.Count -gt 0) {
    throw "Private config contains unsupported runtime secret names: $($unknownNames -join ', ')"
  }
  foreach ($name in $requiredRuntimeSecretNames) {
    $property = $overrides.PSObject.Properties[$name]
    if ($null -eq $property -or (Test-PlaceholderValue $property.Value)) {
      throw "Private config runtime secret $name must be a non-empty, non-placeholder string."
    }
  }

  $versionsProperty = $config.PSObject.Properties['runtimeSecretValueOverrideVersions']
  $versions = if ($null -eq $versionsProperty) {
    [pscustomobject]([ordered]@{})
  } else {
    $versionsProperty.Value
  }
  $normalizedVersions = [ordered]@{}
  foreach ($name in $actualNames) {
    $property = $overrides.PSObject.Properties[$name]
    if (Test-PlaceholderValue $property.Value) {
      continue
    }
    $versionProperty = $versions.PSObject.Properties[$name]
    $version = if ($null -eq $versionProperty) { 1 } else { [int]$versionProperty.Value }
    if ($version -lt 1) {
      throw "Private config runtime secret version for $name must be a positive integer."
    }
    $normalizedVersions[$name] = $version
  }

  $terraformOverrides = [ordered]@{}
  foreach ($property in $overrides.PSObject.Properties) {
    if (-not (Test-PlaceholderValue $property.Value)) {
      $terraformOverrides[$property.Name] = $property.Value
    }
  }
  $terraformOverrides[$tailscaleOAuthClientIdSecret] = $tailscale.clientId
  $terraformOverrides[$tailscaleOAuthClientSecretSecret] = $tailscale.clientSecret
  foreach ($name in @($tailscaleOAuthClientIdSecret, $tailscaleOAuthClientSecretSecret)) {
    $versionProperty = $versions.PSObject.Properties[$name]
    $version = if ($null -eq $versionProperty) { 1 } else { [int]$versionProperty.Value }
    if ($version -lt 1) {
      throw "Private config runtime secret version for $name must be a positive integer."
    }
    $normalizedVersions[$name] = $version
  }

  return [pscustomobject]@{
    Path = $resolvedPath
    RuntimeSecretValueOverrides = [pscustomobject]$terraformOverrides
    RuntimeSecretValueOverrideVersions = [pscustomobject]$normalizedVersions
  }
}

function Invoke-WithTerraformSecretOverrides {
  param(
    [object]$PrivateConfig,
    [scriptblock]$Action
  )
  $hadPrevious = Test-Path Env:TF_VAR_runtime_secret_value_overrides
  $previous = $env:TF_VAR_runtime_secret_value_overrides
  $hadPreviousVersions = Test-Path Env:TF_VAR_runtime_secret_value_override_versions
  $previousVersions = $env:TF_VAR_runtime_secret_value_override_versions
  try {
    $env:TF_VAR_runtime_secret_value_overrides =
      $PrivateConfig.RuntimeSecretValueOverrides | ConvertTo-Json -Compress
    $env:TF_VAR_runtime_secret_value_override_versions =
      $PrivateConfig.RuntimeSecretValueOverrideVersions | ConvertTo-Json -Compress
    & $Action
  } finally {
    if ($hadPrevious) {
      $env:TF_VAR_runtime_secret_value_overrides = $previous
    } else {
      Remove-Item Env:TF_VAR_runtime_secret_value_overrides -ErrorAction SilentlyContinue
    }
    if ($hadPreviousVersions) {
      $env:TF_VAR_runtime_secret_value_override_versions = $previousVersions
    } else {
      Remove-Item Env:TF_VAR_runtime_secret_value_override_versions -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-ProjectBootstrapPlanGate {
  param([string]$PlanEvidencePath, [string]$PlanMetadataPath)
  if (-not $ProjectBootstrapTfvarsPath) {
    throw 'BootstrapProject requires ProjectBootstrapTfvarsPath or a target profile that contains it.'
  }
  $stage = 'BootstrapProject'
  $planFileName = 'bootstrapproject.tfplan'
  $savedPlanPath = Join-Path $planStoreRoot $planFileName
  $statePath = Join-Path $planStoreRoot 'bootstrap-project.tfstate'
  if ($preview) {
    if ($TerraformAction -eq 'Plan') {
      Write-Output "[DRY-RUN][$stage] create billing-linked project plan outside Git at $savedPlanPath"
      Write-PlannedCommand -Stage $stage -FilePath 'terraform' -Arguments @(
        "-chdir=$projectBootstrapDir", 'init', '-reconfigure', "-backend-config=path=$statePath",
        '-input=false', '-no-color'
      )
      Write-PlannedCommand -Stage $stage -FilePath 'terraform' -Arguments @(
        "-chdir=$projectBootstrapDir", 'plan', "-var-file=$ProjectBootstrapTfvarsPath",
        '-input=false', '-no-color', '-out=<private-saved-plan>'
      )
      Write-Output "[DRY-RUN][$stage] emit exact-plan SHA-256 approval digest and safe metadata"
    } else {
      Write-PlannedCommand -Stage $stage -FilePath 'terraform' -Arguments @(
        "-chdir=$projectBootstrapDir", 'apply', '-input=false', '-no-color',
        '<approved-private-saved-plan>'
      )
      Write-Output "[DRY-RUN][$stage] require ApprovedPlanDigest=$ApprovedPlanDigest without re-planning"
    }
    return
  }
  New-Item -ItemType Directory -Path $planStoreRoot -Force | Out-Null
  Invoke-NativeCommand -Stage $stage -FilePath 'terraform' -Arguments @(
    "-chdir=$projectBootstrapDir", 'init', '-reconfigure', "-backend-config=path=$statePath",
    '-input=false', '-no-color'
  )
  Invoke-NativeCommand -Stage $stage -FilePath 'terraform' -Arguments @(
    "-chdir=$projectBootstrapDir", 'validate', '-no-color'
  )
  if ($TerraformAction -eq 'Plan') {
    if ((Test-Path -LiteralPath $savedPlanPath) -or (Test-Path -LiteralPath $PlanMetadataPath)) {
      throw "$stage plan already exists for RunId $RunId. Use a new RunId."
    }
    Invoke-NativeCommand -Stage $stage -FilePath 'terraform' -Arguments @(
      "-chdir=$projectBootstrapDir", 'plan', "-var-file=$ProjectBootstrapTfvarsPath",
      '-input=false', '-no-color', "-out=$savedPlanPath"
    )
    Invoke-NativeCapture -Stage $stage -FilePath 'terraform' -Arguments @(
      "-chdir=$projectBootstrapDir", 'show', '-no-color', $savedPlanPath
    ) -OutputPath $PlanEvidencePath
    $planDigest = Get-Sha256Digest -Path $savedPlanPath
    Write-SafeJson -Path $PlanMetadataPath -Value ([ordered]@{
        schemaVersion = 1; runId = $RunId; stage = $stage; action = 'Plan'
        planFile = $planFileName; planDigest = $planDigest
        sourceCommit = $script:sourceProvenance.commit
        configDigest = $script:releaseConfigSnapshot.digest
        createdAt = (Get-Date).ToUniversalTime().ToString('o')
      })
    Write-Output "Terraform $stage approval digest: $planDigest"
    return
  }
  if (-not $ApprovedPlanDigest) {
    throw 'ApplyApprovedPlan requires -ApprovedPlanDigest sha256:<64 lowercase hex characters>.'
  }
  $normalizedApprovedDigest = if ($ApprovedPlanDigest.StartsWith('sha256:')) {
    $ApprovedPlanDigest.ToLowerInvariant()
  } else {
    'sha256:' + $ApprovedPlanDigest.ToLowerInvariant()
  }
  if ($normalizedApprovedDigest -notmatch '^sha256:[a-f0-9]{64}$') {
    throw 'ApprovedPlanDigest must be a SHA-256 digest.'
  }
  Assert-Artifact -Path $PlanMetadataPath -Description "$stage plan metadata"
  Assert-Artifact -Path $savedPlanPath -Description "$stage private saved plan"
  $metadata = Get-Content -LiteralPath $PlanMetadataPath -Raw | ConvertFrom-Json
  $actualDigest = Get-Sha256Digest -Path $savedPlanPath
  if ($metadata.stage -ne $stage -or $metadata.runId -ne $RunId -or
      $metadata.sourceCommit -ne $script:sourceProvenance.commit -or
      $metadata.configDigest -ne $script:releaseConfigSnapshot.digest -or
      $metadata.planDigest -ne $actualDigest -or $normalizedApprovedDigest -ne $actualDigest) {
    throw "$stage ApplyApprovedPlan refused because exact plan approval or provenance does not match."
  }
  Invoke-NativeCommand -Stage $stage -FilePath 'terraform' -Arguments @(
    "-chdir=$projectBootstrapDir", 'apply', '-input=false', '-no-color', $savedPlanPath
  )
}

function Invoke-TerraformPlanGate {
  param(
    [string]$Stage,
    [bool]$CreateGlobalEdge,
    [bool]$PublishMongoServiceUris,
    [string]$PlanEvidencePath,
    [string]$PlanMetadataPath,
    [object]$PrivateConfig,
    [switch]$BootstrapState
  )
  $planFileName = "$($Stage.ToLowerInvariant()).tfplan"
  $savedPlanPath = Join-Path $planStoreRoot $planFileName
  $edgeValue = $CreateGlobalEdge.ToString().ToLowerInvariant()
  $mongoPublishValue = $PublishMongoServiceUris.ToString().ToLowerInvariant()

  if ($preview) {
    if ($TerraformAction -eq 'Plan') {
      Write-Output "[DRY-RUN][$Stage] create saved plan outside Git at $savedPlanPath"
      if ($BootstrapState) {
        Write-PlannedCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$bootstrapDir", 'plan', '-input=false', '-no-color',
          "-var=gcp_project_id=$project", "-var=region=$region", "-var=bucket_name=$stateBucket",
          '-out=<private-saved-plan>'
        )
      } else {
        Write-PlannedCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'plan', "-var-file=$tfvarsPath",
          "-var=create_global_edge=$edgeValue", '-input=false', '-no-color',
          "-var=mongodb_authority_publish_service_uris=$mongoPublishValue",
          '-lock-timeout=5m', '-out=<private-saved-plan>'
        )
      }
      Write-Output "[DRY-RUN][$Stage] emit exact-plan SHA-256 approval digest and safe metadata"
    } else {
      Write-PlannedCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
        "-chdir=$(if ($BootstrapState) { $bootstrapDir } else { $terraformDir })", 'apply',
        '-input=false', '-no-color', '-lock-timeout=5m', '-parallelism=3', '<approved-private-saved-plan>'
      )
      Write-Output "[DRY-RUN][$Stage] require ApprovedPlanDigest=$ApprovedPlanDigest without re-planning"
    }
    return
  }

  if ($TerraformAction -eq 'Plan') {
    if ((Test-Path -LiteralPath $savedPlanPath) -or (Test-Path -LiteralPath $PlanMetadataPath)) {
      throw "$Stage plan already exists for RunId $RunId. Use a new RunId instead of replacing an approval candidate."
    }
    New-Item -ItemType Directory -Path $planStoreRoot -Force | Out-Null
    $planAction = {
      if ($BootstrapState) {
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$bootstrapDir", 'init', '-reconfigure', "-backend-config=path=$bootstrapAuthorityStatePath", '-input=false', '-no-color'
        )
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$bootstrapDir", 'validate', '-no-color'
        )
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$bootstrapDir", 'plan', '-input=false', '-no-color',
          "-var=gcp_project_id=$project", "-var=region=$region", "-var=bucket_name=$stateBucket",
          "-out=$savedPlanPath"
        )
        Invoke-NativeCapture -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$bootstrapDir", 'show', '-no-color', $savedPlanPath
        ) -OutputPath $PlanEvidencePath
      } else {
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'init', "-backend-config=$backendPath", '-reconfigure',
          '-input=false', '-no-color'
        )
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'validate', '-no-color'
        )
        Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'plan', "-var-file=$tfvarsPath",
          "-var=create_global_edge=$edgeValue", '-input=false', '-no-color',
          "-var=mongodb_authority_publish_service_uris=$mongoPublishValue",
          '-lock-timeout=5m', "-out=$savedPlanPath"
        )
        Invoke-NativeCapture -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'show', '-no-color', $savedPlanPath
        ) -OutputPath $PlanEvidencePath
      }
    }
    if ($BootstrapState) {
      & $planAction
    } else {
      Invoke-WithTerraformSecretOverrides -PrivateConfig $PrivateConfig -Action $planAction
    }
    $planDigest = Get-Sha256Digest -Path $savedPlanPath
    Write-SafeJson -Path $PlanMetadataPath -Value ([ordered]@{
        schemaVersion = 1; runId = $RunId; stage = $Stage; action = 'Plan'
        planFile = $planFileName; planDigest = $planDigest
        sourceCommit = $script:sourceProvenance.commit
        configDigest = $script:releaseConfigSnapshot.digest
        createGlobalEdge = $CreateGlobalEdge
        publishMongoServiceUris = $PublishMongoServiceUris
        createdAt = (Get-Date).ToUniversalTime().ToString('o')
      })
    Write-Output "Terraform $Stage approval digest: $planDigest"
    return
  }

  if (-not $ApprovedPlanDigest) {
    throw 'ApplyApprovedPlan requires -ApprovedPlanDigest sha256:<64 lowercase hex characters>.'
  }
  $normalizedApprovedDigest = if ($ApprovedPlanDigest.StartsWith('sha256:')) {
    $ApprovedPlanDigest.ToLowerInvariant()
  } else {
    'sha256:' + $ApprovedPlanDigest.ToLowerInvariant()
  }
  if ($normalizedApprovedDigest -notmatch '^sha256:[a-f0-9]{64}$') {
    throw 'ApprovedPlanDigest must be a SHA-256 digest.'
  }
  Assert-Artifact -Path $PlanMetadataPath -Description "$Stage plan metadata"
  Assert-Artifact -Path $savedPlanPath -Description "$Stage private saved plan"
  $metadata = Get-Content -LiteralPath $PlanMetadataPath -Raw | ConvertFrom-Json
  $actualDigest = Get-Sha256Digest -Path $savedPlanPath
  if ($metadata.stage -ne $Stage -or $metadata.runId -ne $RunId -or
      $metadata.sourceCommit -ne $script:sourceProvenance.commit -or
      $metadata.configDigest -ne $script:releaseConfigSnapshot.digest -or
      $metadata.planDigest -ne $actualDigest -or $normalizedApprovedDigest -ne $actualDigest) {
    throw "$Stage ApplyApprovedPlan refused because the exact plan, approval digest, source commit, or config digest does not match."
  }
  if ($BootstrapState) {
    Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
      "-chdir=$bootstrapDir", 'init', '-reconfigure', "-backend-config=path=$bootstrapAuthorityStatePath", '-input=false', '-no-color'
    )
    $applyDir = $bootstrapDir
  } else {
    Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
      "-chdir=$terraformDir", 'init', "-backend-config=$backendPath", '-reconfigure',
      '-input=false', '-no-color'
    )
    $applyDir = $terraformDir
  }
  Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
    "-chdir=$applyDir", 'apply', '-input=false', '-no-color',
    '-lock-timeout=5m', '-parallelism=3', $savedPlanPath
  )
}
function Convert-ExternalBuildEvidence {
  $normalizer = @'
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [inputPath, outputPath, registry, generatorPath] = process.argv.slice(1);
const moduleUrl = pathToFileURL(path.resolve(generatorPath)).href;
const { EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES } = await import(moduleUrl);
const build = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const results = Array.isArray(build?.results?.images) ? build.results.images : [];
const images = {};
for (const entry of results) {
  const ref = entry.name ?? entry.tag ?? '';
  const repository = ref.split('@')[0].split(':')[0];
  const key = repository.split('/').at(-1) ?? '';
  if (!EXTERNAL_IMAGES.includes(key) || !repository.startsWith(`${registry}/`)) continue;
  if (!/^sha256:[a-f0-9]{64}$/.test(entry.digest ?? '')) {
    throw new Error(`external image ${key} is missing an immutable digest`);
  }
  images[key] = { repository, digest: entry.digest, source: EXPECTED_EXTERNAL_SOURCES.get(key) };
}

const missing = EXTERNAL_IMAGES.filter((key) => !images[key]);
if (missing.length) throw new Error(`external build evidence is missing: ${missing.join(', ')}`);
fs.writeFileSync(outputPath, `${JSON.stringify({ images }, null, 2)}\n`, 'utf8');
'@
  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    '--input-type=module', '-e', $normalizer, $externalBuildPath, $externalEvidencePath, $registry,
    (Join-Path $repoRoot 'tools\deploy\generate-helm-image-values.mjs')
  ) -DisplayArguments @(
    '<canonical-external-evidence-normalizer>', $externalBuildPath, $externalEvidencePath, $registry
  )
}

function Invoke-ReleaseImageSigning {
  param([string]$SourceRevision, [string]$SourceUri, [string]$ReleaseServiceAccount, [string]$ReleaseConfigDigest, [string]$EvidenceBucket)

  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\generate-image-signing-manifest.mjs'),
    '--build', $firstPartyBuildPath, '--external-build', $externalBuildPath,
    '--external-evidence', $externalEvidencePath, '--out', $signingManifestPath
  )
  if ($preview) { return }

  New-Item -ItemType Directory -Path $signingEvidenceDir -Force | Out-Null
  $kmsKeyRef = Get-NativeValue -Stage 'Builds' -FilePath 'terraform' -Arguments @(
    "-chdir=$terraformDir", 'output', '-raw', 'release_signing_kms_key_ref'
  )
  if ($kmsKeyRef -notmatch "^gcpkms://projects/$([regex]::Escape($project))/") {
    throw "Builds did not receive the $project release signing KMS key."
  }

  $manifest = Get-Content -LiteralPath $signingManifestPath -Raw | ConvertFrom-Json
  $summary = [System.Collections.Generic.List[object]]::new()
  $records = @($manifest.records)
  for ($offset = 0; $offset -lt $records.Count; $offset += 5) {
    $batch = @($records | Select-Object -Skip $offset -First 5)
    $submitted = [System.Collections.Generic.List[object]]::new()
    foreach ($record in $batch) {
      $submissionPath = Join-Path $signingEvidenceDir "$($record.key).submitted.json"
      $evidencePrefix = "release-evidence/$RunId/$($record.key)"
      $substitutions = @(
        "_IMAGE_REF=$($record.imageRef)",
        "_KMS_KEY_REF=$kmsKeyRef",
        "_SOURCE_URI=$SourceUri",
        "_SOURCE_REVISION=$SourceRevision",
        "_ORIGIN_BUILD_ID=$($record.originBuildId)",
        "_IMAGE_CLASSIFICATION=$($record.classification)",
        "_MIRRORED_SOURCE=$($record.mirroredSource)",
        "_RELEASE_SERVICE_ACCOUNT=$ReleaseServiceAccount",
        "_RELEASE_CONFIG_DIGEST=$ReleaseConfigDigest",
        "_EVIDENCE_BUCKET=$EvidenceBucket",
        "_EVIDENCE_PREFIX=$evidencePrefix"
      ) -join ','
      Invoke-NativeCapture -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
        'builds', 'submit', '--no-source', "--project=$project", "--region=$region",
        "--service-account=$ReleaseServiceAccount",
        "--config=$(Join-Path $repoRoot 'cloudbuild.sign-image.yaml')",
        "--substitutions=$substitutions", '--async', '--format=json', '--quiet'
      ) -OutputPath $submissionPath -DisplayArguments @(
        'builds', 'submit', '--no-source', "--project=$project", "--region=$region",
        '--service-account=<terraform-owned-release-service-account>',
        '--config=<cloudbuild.sign-image.yaml>', '--substitutions=<safe-image-metadata>',
        '--async', '--format=json', '--quiet'
      )
      $submission = Get-Content -LiteralPath $submissionPath -Raw | ConvertFrom-Json
      if (-not $submission.id) {
        throw "Signing submission for $($record.key) did not return a Cloud Build id."
      }
      $submitted.Add([pscustomobject]@{ Record = $record; BuildId = [string]$submission.id; EvidencePrefix = $evidencePrefix })
    }

    foreach ($item in $submitted) {
      do {
        Start-Sleep -Seconds 15
        $status = Get-NativeValue -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
          'builds', 'describe', $item.BuildId, "--project=$project", "--region=$region",
          '--format=value(status)'
        )
      } while ($status -in @('PENDING', 'QUEUED', 'WORKING'))
      $finalPath = Join-Path $signingEvidenceDir "$($item.Record.key).json"
      Invoke-NativeCapture -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
        'builds', 'describe', $item.BuildId, "--project=$project", "--region=$region",
        '--format=json'
      ) -OutputPath $finalPath
      if ($status -ne 'SUCCESS') {
        throw "Signing build $($item.BuildId) for $($item.Record.key) ended with $status."
      }
      $sbomEvidenceUri = "gs://$EvidenceBucket/$($item.EvidencePrefix)/image-sbom.cdx.json"
      $provenanceEvidenceUri = "gs://$EvidenceBucket/$($item.EvidencePrefix)/image-provenance.json"
      $vulnerabilityEvidenceUri = "gs://$EvidenceBucket/$($item.EvidencePrefix)/image-vulnerabilities.json"
      Invoke-NativeCapture -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
        'storage', 'objects', 'describe', $sbomEvidenceUri, '--format=json'
      ) -OutputPath (Join-Path $signingEvidenceDir "$($item.Record.key).sbom-object.json")
      Invoke-NativeCapture -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
        'storage', 'objects', 'describe', $provenanceEvidenceUri, '--format=json'
      ) -OutputPath (Join-Path $signingEvidenceDir "$($item.Record.key).provenance-object.json")
      Invoke-NativeCapture -Stage 'Builds' -FilePath $gcloudCommand -Arguments @(
        'storage', 'objects', 'describe', $vulnerabilityEvidenceUri, '--format=json'
      ) -OutputPath (Join-Path $signingEvidenceDir "$($item.Record.key).vulnerability-object.json")

      $summary.Add([pscustomobject]@{
        key = [string]$item.Record.key
        imageRef = [string]$item.Record.imageRef
        buildId = $item.BuildId
        status = $status
        sourceRevision = $SourceRevision
        releaseConfigDigest = $ReleaseConfigDigest
        sbomEvidenceUri = $sbomEvidenceUri
        provenanceEvidenceUri = $provenanceEvidenceUri
        vulnerabilityEvidenceUri = $vulnerabilityEvidenceUri
      })
    }
  }

  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText(
    $signingSummaryPath,
    (($summary | ConvertTo-Json -Depth 5) + [Environment]::NewLine),
    $encoding
  )
}

function Assert-ReleaseImageSigningEvidence {
  Assert-Artifact -Path $signingManifestPath -Description 'image signing manifest'
  Assert-Artifact -Path $signingSummaryPath -Description 'image signing summary'
  if ($preview) { return }
  $manifest = Get-Content -LiteralPath $signingManifestPath -Raw | ConvertFrom-Json
  $summaryDocument = Get-Content -LiteralPath $signingSummaryPath -Raw | ConvertFrom-Json
  # Windows PowerShell 5.1 preserves a top-level JSON array as one pipeline object.
  $summary = @($summaryDocument.GetEnumerator())
  if ($summary.Count -ne @($manifest.records).Count) {
    throw 'Runtime requires successful signing evidence for every release image.'
  }
  foreach ($record in @($manifest.records)) {
    $proof = @($summary | Where-Object { $_.key -eq $record.key -and $_.imageRef -eq $record.imageRef })
    if ($proof.Count -ne 1 -or $proof[0].status -ne 'SUCCESS' -or
        -not $proof[0].sbomEvidenceUri -or -not $proof[0].provenanceEvidenceUri -or
        -not $proof[0].vulnerabilityEvidenceUri) {
      throw "Runtime signing evidence is missing or failed for $($record.key)."
    }
    Assert-Artifact -Path (Join-Path $signingEvidenceDir "$($record.key).sbom-object.json") -Description "SBOM object evidence for $($record.key)"
    Assert-Artifact -Path (Join-Path $signingEvidenceDir "$($record.key).provenance-object.json") -Description "provenance object evidence for $($record.key)"
    Assert-Artifact -Path (Join-Path $signingEvidenceDir "$($record.key).vulnerability-object.json") -Description "vulnerability object evidence for $($record.key)"
  }
}

$privateConfig = $null
if (($selectedPhases -contains 'Foundation') -or
    ($selectedPhases -contains 'Runtime') -or
    ($selectedPhases -contains 'Edge')) {
  $privateConfig = Read-PrivateConfig -Path $PrivateConfigPath
}

foreach ($requiredPath in @($backendPath, $tfvarsPath, $baseValuesPath, $productValuesPath,
    $ProjectBootstrapTfvarsPath, $tailscaleValuesPath, $firstPartyCloudBuildConfigPath, $externalCloudBuildConfigPath,
    $signingCloudBuildConfigPath, $targetRendererPath) | Where-Object { $_ }) {
  if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
    # For an -EnvironmentName target the backend, tfvars and values files are GENERATED
    # from deploy/config/environments/<name>.json, so "missing" almost always means the
    # profile was never rendered. Name the remedy here: this check runs before Preflight,
    # so the renderer's own "run pnpm run deploy:profile:render" message is never reached.
    $remedy = if ($environmentInput -and
        @($backendPath, $tfvarsPath, $productValuesPath) -contains $requiredPath) {
      (" Environment '{0}' is not rendered. Run: npx pnpm@9.12.3 run deploy:profile:render" -f $EnvironmentName)
    } else {
      ''
    }
    throw ("Required deployment input is missing: {0}.{1}" -f $requiredPath, $remedy)
  }
}

Assert-Tool 'terraform'
Assert-Tool $gcloudCommand
Assert-Tool 'node'
Assert-Tool 'helm'

if ($targetProfile) {
  Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
    $targetRendererPath,
    '--validate-profile', $resolvedTargetProfilePath
  )
} elseif ($EnvironmentName) {
  # The committed backend/tfvars/Helm values for this environment are generated files.
  # Re-render them in --check mode so a hand edit fails Preflight instead of deploying.
  # The product validator below is not usable here: it hard-codes PROJECT_ID veyviz-product.
  Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
    $targetRendererPath,
    '--environments', '--check', '--env', $EnvironmentName
  )
} else {
  Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\validate-veyviz-product-greenfield-config.mjs')
  )
}
Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
  (Join-Path $repoRoot 'tools\k8s\validate-production-day-one-parity.mjs')
)
Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
  (Join-Path $repoRoot 'tools\k8s\validate-all-kustomize.mjs')
)
Invoke-NativeCommand -Stage 'Preflight' -FilePath 'node' -Arguments @(
  (Join-Path $repoRoot 'tools\deploy\audit-helm-runtime-bundle-parity.mjs'), '--enforce'
)
if (-not $preview) {
  $activeAccount = Get-NativeValue -Stage 'Preflight' -FilePath $gcloudCommand -Arguments @(
    'config', 'get-value', 'account', '--quiet'
  )
  if ($expectedOperatorAccount -and $activeAccount -ne $expectedOperatorAccount) {
    throw "Preflight requires active gcloud account $expectedOperatorAccount; found $activeAccount."
  }
  $activeProject = Get-NativeValue -Stage 'Preflight' -FilePath $gcloudCommand -Arguments @(
    'config', 'get-value', 'project', '--quiet'
  )
  if (-not ($selectedPhases -contains 'BootstrapProject') -and $activeProject -ne $project) {
    throw "Preflight requires active gcloud project $project; found $activeProject."
  }
}

if (-not $preview) {
  New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null
  New-Item -ItemType Directory -Path (Split-Path -Parent $bootstrapAuthorityStatePath) -Force | Out-Null
}
Initialize-ReleaseRun
if (-not $preview -and -not $script:executorProvenance.clean) {
  throw 'Execute requires a clean committed worktree for every phase so infrastructure and runtime provenance cannot diverge.'
}

Write-Output "Mode: $(if ($preview) { 'DRY-RUN' } else { 'EXECUTE' })"
Write-Output "Target: project=$project region=$region cluster=$cluster namespace=$namespace release=$release"
Write-Output "RunId: $RunId"

# deploy/terraform/envs/prod is ONE working directory shared by veyviz-product and
# every -EnvironmentName target, and .terraform/terraform.tfstate remembers whichever
# backend was configured last. Only Foundation and Edge run `init -reconfigure`; the
# phases below merely READ state with `terraform output` and would otherwise silently
# read whatever target the directory was left pointing at. That is not hypothetical:
# this working copy was found initialised against veyviz-tfstate-veyviz-product while
# a staging deploy was being prepared, so a Runtime run would have fed production
# outputs into a staging Helm release. Pin the backend before any read.
$terraformReadPhases = @('Builds', 'Runtime', 'Dns', 'Certificates')

foreach ($currentPhase in $selectedPhases) {
  Write-Output "PHASE $currentPhase"
  try {
    if ($terraformReadPhases -contains $currentPhase) {
      if ($preview) {
        Write-PlannedCommand -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'init', "-backend-config=$backendPath", '-reconfigure',
          '-input=false', '-no-color'
        )
      } else {
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'init', "-backend-config=$backendPath", '-reconfigure',
          '-input=false', '-no-color'
        )
      }
    }
    switch ($currentPhase) {
    'BootstrapProject' {
      Invoke-ProjectBootstrapPlanGate -PlanEvidencePath $projectBootstrapPlanEvidencePath `
        -PlanMetadataPath $projectBootstrapPlanMetadataPath
    }
    'BootstrapState' {
      Invoke-TerraformPlanGate -Stage $currentPhase -CreateGlobalEdge $false `
        -PublishMongoServiceUris $false -PlanEvidencePath $bootstrapPlanEvidencePath `
        -PlanMetadataPath $bootstrapPlanMetadataPath -BootstrapState
    }
    'Foundation' {
      Invoke-TerraformPlanGate -Stage $currentPhase -CreateGlobalEdge $false `
        -PublishMongoServiceUris $true -PlanEvidencePath $foundationPlanEvidencePath `
        -PlanMetadataPath $foundationPlanMetadataPath -PrivateConfig $privateConfig
    }
    'Builds' {
      $buildSource = Get-SourceProvenance -RequirePushed
      if (-not $preview -and $buildSource.commit -ne $script:sourceProvenance.commit) {
        throw 'Builds source commit does not match the RunId provenance manifest.'
      }
      $script:sourceProvenance = $buildSource
      $sourceRevision = $buildSource.commit
      if ($preview) {
        $releaseServiceAccount = "projects/$project/serviceAccounts/$releaseServiceAccountId@$project.iam.gserviceaccount.com"
        $sourceStagingDir = "gs://$releaseSourceBucket/source"
        $evidenceBucket = $releaseEvidenceBucket
      } else {
        $releaseServiceAccount = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'output', '-raw', 'cloud_build_release_service_account_resource'
        )
        $sourceStagingDir = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'output', '-raw', 'cloud_build_release_source_staging_dir'
        )
        $evidenceBucket = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'output', '-raw', 'cloud_build_release_evidence_bucket'
        )
      }
      $expectedReleaseServiceAccount = "projects/$project/serviceAccounts/$releaseServiceAccountId@$project.iam.gserviceaccount.com"
      $expectedSourceStagingDir = "gs://$releaseSourceBucket/source"
      if ($releaseServiceAccount -ne $expectedReleaseServiceAccount -or
          $sourceStagingDir -ne $expectedSourceStagingDir -or
          $evidenceBucket -ne $releaseEvidenceBucket) {
        throw 'Builds requires Terraform outputs for the dedicated release service account and source staging bucket.'
      }
      # The staging Keycloak 26.7 trial ran on 2026-08-05 and FAILED, which is what a
      # staging trial is for. 26 rejects the config 24 accepts:
      #   ERROR: Provided hostname-admin is not a valid URL
      # `hostname-admin` took a bare hostname in 24 and must be a full URL from 25 on -
      # part of the hostname v2 rework. That value is rendered by the shared chart, so
      # fixing it correctly means making it version-aware for two Keycloak majors at
      # once, and the hostname option is only the first thing 26 changed. Owner decision
      # the same day: revert staging, unblock everything else, and schedule the upgrade
      # as its own piece of work with its own testing.
      #
      # Both environments therefore build the cloudbuild.images.yaml default, 24.0.4,
      # and no environment overrides the base image. Its Bouncy Castle critical is
      # carried by a dated acceptance in cloudbuild.sign-image.yaml, not ignored.
      $firstPartySubstitutions = @(
        "_REGISTRY=$registry", "_TAG=$BuildTag", "_RELEASE_SERVICE_ACCOUNT=$releaseServiceAccount",
        "_SOURCE_REVISION=$sourceRevision", "_RELEASE_CONFIG_DIGEST=$($script:releaseConfigSnapshot.digest)"
      ) -join ','
      $externalSubstitutions = @(
        "_REGISTRY=$registry", "_MIRROR_TAG=$BuildTag", "_RELEASE_SERVICE_ACCOUNT=$releaseServiceAccount",
        "_SOURCE_REVISION=$sourceRevision", "_RELEASE_CONFIG_DIGEST=$($script:releaseConfigSnapshot.digest)"
      ) -join ','
      # What we hand gcloud as "source". Default is the working directory, which
      # is what has always shipped. -UseGitArchiveSource hands it a tarball of
      # exactly HEAD instead; see the switch's own comment for why.
      $firstPartySource = $repoRoot
      if ($UseGitArchiveSource) {
        $gitArchivePath = Join-Path $artifactDir 'cloudbuild-source.tar.gz'
        # HEAD, not the worktree. SourceProvenance has already refused a dirty
        # worktree and an unpushed HEAD by this point, so HEAD is the commit
        # this release claims to be built from.
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'git' -Arguments @(
          '-C', $repoRoot, 'archive', '--format=tar.gz', '-o', $gitArchivePath, $sourceRevision
        )
        if (-not (Test-Path -LiteralPath $gitArchivePath)) {
          throw "Builds could not create the git archive source at $gitArchivePath."
        }
        $archiveBytes = (Get-Item -LiteralPath $gitArchivePath).Length
        if ($archiveBytes -le 0) {
          throw "Builds created an EMPTY git archive at $gitArchivePath; refusing to submit it."
        }
        Write-Output "Builds source: git archive of $sourceRevision ($archiveBytes bytes)"
        $firstPartySource = $gitArchivePath
      }
      Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
        'builds', 'submit', $firstPartySource, "--project=$project", "--region=$region",
        "--service-account=$releaseServiceAccount", "--gcs-source-staging-dir=$sourceStagingDir",
        "--config=$firstPartyCloudBuildConfigPath", "--substitutions=$firstPartySubstitutions",
        '--format=json', '--quiet'
      ) -OutputPath $firstPartyBuildPath
      Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
        'builds', 'submit', '--no-source', "--project=$project", "--region=$region",
        "--service-account=$releaseServiceAccount",
        "--config=$externalCloudBuildConfigPath", "--substitutions=$externalSubstitutions",
        '--format=json', '--quiet'
      ) -OutputPath $externalBuildPath
      Convert-ExternalBuildEvidence
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-helm-image-values.mjs'),
        '--build', $firstPartyBuildPath, '--external', $externalEvidencePath,
        '--registry', $registry, '--out', $imageOverlayPath
      )
      Invoke-ReleaseImageSigning -SourceRevision $sourceRevision `
        -SourceUri $buildSource.remoteUrl `
        -ReleaseServiceAccount $releaseServiceAccount `
        -ReleaseConfigDigest $script:releaseConfigSnapshot.digest -EvidenceBucket $evidenceBucket
    }
    'Runtime' {
      Assert-Artifact -Path $firstPartyBuildPath -Description 'first-party Cloud Build evidence'
      Assert-Artifact -Path $externalEvidencePath -Description 'external image mirror evidence'
      Assert-ReleaseImageSigningEvidence

      Invoke-NativeCapture -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-json', 'helm_runtime_values'
      ) -OutputPath $terraformRuntimePath
      Invoke-NativeCapture -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-json', 'tailscale_operator_runtime'
      ) -OutputPath $tailscaleRuntimePath
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-terraform-helm-runtime-values.mjs'),
        '--input', $terraformRuntimePath, '--out', $runtimeOverlayPath
      )
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-helm-image-values.mjs'),
        '--build', $firstPartyBuildPath, '--external', $externalEvidencePath,
        '--registry', $registry, '--out', $imageOverlayPath
      )
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-tailscale-image-values.mjs'),
        '--input', $externalEvidencePath, '--registry', $registry,
        '--out', $tailscaleImageOverlayPath
      )
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-tailscale-runtime-values.mjs'),
        '--input', $tailscaleRuntimePath, '--out', $tailscaleRuntimeOverlayPath,
        '--project', $project, '--secret-prefix', $secretPrefix
      )

      $temporaryRenderedManifestPath = Join-Path ([System.IO.Path]::GetTempPath()) `
        "$project-render-$PID-$([guid]::NewGuid().ToString('N')).yaml"
      try {
        Invoke-NativeCommand -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
          'container', 'clusters', 'get-credentials', $cluster,
          "--location=$clusterLocation", "--project=$project", '--quiet'
        )
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments @(
          'upgrade', '--install', 'tailscale-operator', $tailscaleChartPath,
          '--namespace', 'tailscale', '--create-namespace', '--values', $tailscaleValuesPath,
          '--values', $tailscaleImageOverlayPath, '--values', $tailscaleRuntimeOverlayPath,
          '--atomic', '--wait', '--wait-for-jobs',
          '--timeout', '20m', '--history-max', '20'
        )

        $helmValueArguments = @(
          '--values', $baseValuesPath,
          '--values', $productValuesPath,
          '--values', $runtimeOverlayPath,
          '--values', $imageOverlayPath
        )
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          (Join-Path $repoRoot 'tools\deploy\validate-helm-runtime-chart.mjs'),
          '-f', $baseValuesPath, '-f', $productValuesPath,
          '-f', $runtimeOverlayPath, '-f', $imageOverlayPath,
          '--reject-placeholders', '--require-digests'
        )
        $bootstrapHelmValueArguments = $helmValueArguments + @(
          '--set-string', 'mongodb.auth.phase=bootstrap',
          '--set-string', 'mongodb.networkPolicy.mode=closed'
        )
        $enforcedHelmValueArguments = $helmValueArguments + @(
          '--set-string', 'mongodb.auth.phase=enforced',
          '--set-string', 'mongodb.networkPolicy.mode=clients',
          '--set-string', "mongodb.auth.rolloutNonce=$RunId-enforced"
        )
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'lint', $chartPath
          ) + $bootstrapHelmValueArguments)
        Invoke-NativeCapture -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'template', $release, $chartPath, '--namespace', $namespace
          ) + $bootstrapHelmValueArguments) -OutputPath $temporaryRenderedManifestPath

        $mongoState = Get-HelmMongoState
        if (-not $mongoState.Exists -or
            ($mongoState.Phase -eq 'bootstrap' -and $mongoState.NetworkMode -eq 'closed')) {
          # Do not use --wait or --atomic here: post-install user reconciliation
          # must run before unrelated application readiness. The closed policy
          # keeps unauthenticated Mongo reachable only by its Helm bootstrap jobs.
          Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
              'upgrade', '--install', $release, $chartPath,
              '--namespace', $namespace, '--create-namespace'
            ) + $bootstrapHelmValueArguments + @(
              '--timeout', '30m', '--history-max', '20'
            ))
        } elseif ($mongoState.Phase -ne 'enforced' -or
                  $mongoState.NetworkMode -notin @('closed', 'clients')) {
          throw "Runtime refuses unsupported Mongo release state phase=$($mongoState.Phase) networkMode=$($mongoState.NetworkMode)."
        }

        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'lint', $chartPath
          ) + $enforcedHelmValueArguments)
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'upgrade', $release, $chartPath, '--namespace', $namespace
          ) + $enforcedHelmValueArguments + @(
            '--atomic', '--wait', '--wait-for-jobs', '--timeout', '30m', '--history-max', '20'
          ))
        Write-HelmConvergenceEvidence
      } finally {
        if (Test-Path -LiteralPath $temporaryRenderedManifestPath) {
          Remove-Item -LiteralPath $temporaryRenderedManifestPath -Force
        }
      }
    }
    'Edge' {
      Invoke-TerraformPlanGate -Stage $currentPhase -CreateGlobalEdge $true `
        -PublishMongoServiceUris $true -PlanEvidencePath $edgePlanEvidencePath `
        -PlanMetadataPath $edgePlanMetadataPath -PrivateConfig $privateConfig
    }
    'Dns' {
      $appIp = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-raw', 'browser_admin_global_ip'
      )
      $edgeJson = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-json', 'global_edge'
      )
      if ($preview) {
        Write-Output "[DRY-RUN][Dns] write safe DNS evidence to $dnsHandoffPath for $appDomain and $ingestDomain"
      } else {
        $edge = $edgeJson | ConvertFrom-Json
        $records = @(
          [ordered]@{ type = 'A'; hostname = $appDomain; value = [string]$appIp; ttlSeconds = 300 },
          [ordered]@{ type = 'A'; hostname = $ingestDomain; value = [string]$edge.ingest_ip_address; ttlSeconds = 300 }
        )
        foreach ($record in $records) {
          $parsedIp = $null
          if (-not [System.Net.IPAddress]::TryParse($record.value, [ref]$parsedIp) -or
              $parsedIp.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
            throw "Terraform did not return a valid IPv4 address for $($record.hostname)."
          }
        }
        Write-SafeJson -Path $dnsHandoffPath -Value ([ordered]@{
            schemaVersion = 1; runId = $RunId; sourceCommit = $script:sourceProvenance.commit
            configDigest = $script:releaseConfigSnapshot.digest
            provider = $(if ($dnsManagedZone) { 'terraform-cloud-dns' } else { 'external-operator-handoff' })
            nameServers = @($edge.dns_name_servers)
            records = $records; generatedAt = (Get-Date).ToUniversalTime().ToString('o')
          })
        Write-Output "DNS handoff: $dnsHandoffPath"
      }
    }
    'Certificates' {
      if ($preview) {
        Write-PlannedCommand -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
          'certificate-manager', 'certificates', 'describe', '<terraform-output-certificate-name>',
          '--location=global', "--project=$project", '--format=json'
        )
        Write-Output "[DRY-RUN][Certificates] poll managed.state and write proof to $certificateProofPath"
      } else {
        Assert-Artifact -Path $dnsHandoffPath -Description 'DNS handoff JSON'
        $dnsEvidence = Get-Content -LiteralPath $dnsHandoffPath -Raw | ConvertFrom-Json
        if ($dnsEvidence.runId -ne $RunId -or
            $dnsEvidence.sourceCommit -ne $script:sourceProvenance.commit -or
            $dnsEvidence.configDigest -ne $script:releaseConfigSnapshot.digest) {
          throw 'DNS handoff evidence does not belong to this exact release run.'
        }
        $appDnsRecord = @($dnsEvidence.records | Where-Object { $_.hostname -eq $appDomain -and $_.type -eq 'A' })
        $ingestDnsRecord = @($dnsEvidence.records | Where-Object { $_.hostname -eq $ingestDomain -and $_.type -eq 'A' })
        if ($appDnsRecord.Count -ne 1 -or $ingestDnsRecord.Count -ne 1) {
          throw 'DNS handoff evidence does not contain the exact App and Ingest A records.'
        }
        $certificateNamesJson = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'output', '-json', 'managed_certificate_names'
        )
        $certificateNames = $certificateNamesJson | ConvertFrom-Json
        $certificateEntries = [System.Collections.Generic.List[object]]::new()
        foreach ($group in @('browser_admin', 'ingest')) {
          foreach ($certificateName in @($certificateNames.$group)) {
            $certificateEntries.Add(@($group, [string]$certificateName))
          }
        }
        if ($certificateEntries.Count -eq 0) {
          throw 'Terraform returned no managed certificate names to poll.'
        }
        $attempts = [System.Collections.Generic.List[object]]::new()
        $active = $false
        for ($attempt = 1; $attempt -le $CertificatePollAttempts; $attempt++) {
          $states = [ordered]@{}
          foreach ($entry in $certificateEntries) {
            $raw = Get-NativeValue -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
              'certificate-manager', 'certificates', 'describe', $entry[1],
              '--location=global', "--project=$project", '--format=json'
            )
            $description = $raw | ConvertFrom-Json
            $states["$($entry[0])/$($entry[1])"] = [string]$description.managed.state
          }
          $groupReady = [ordered]@{}
          foreach ($group in @($certificateEntries | ForEach-Object { [string]$_[0] } | Select-Object -Unique)) {
            $groupCertificateNames = @(
              $certificateEntries |
                Where-Object { [string]$_[0] -eq $group } |
                ForEach-Object { [string]$_[1] }
            )
            $groupReady[$group] = @(
              $groupCertificateNames |
                Where-Object { $states["$group/$_"] -eq 'ACTIVE' }
            ).Count -gt 0
          }
          $attempts.Add([ordered]@{
              attempt = $attempt; observedAt = (Get-Date).ToUniversalTime().ToString('o')
              states = $states; groupReady = $groupReady
            })
          $active = @($groupReady.Values | Where-Object { -not $_ }).Count -eq 0
          Write-SafeJson -Path $certificateProofPath -Value ([ordered]@{
              schemaVersion = 1; runId = $RunId; sourceCommit = $script:sourceProvenance.commit
              configDigest = $script:releaseConfigSnapshot.digest
              appDomain = $appDomain; ingestDomain = $ingestDomain
              commands = @($certificateEntries | ForEach-Object {
                  @('gcloud', 'certificate-manager', 'certificates', 'describe', [string]$_[1], '--location=global', "--project=$project", '--format=json')
                })
              attempts = $attempts; complete = $active; generatedAt = (Get-Date).ToUniversalTime().ToString('o')
            })
          if ($active) { break }
          if ($attempt -lt $CertificatePollAttempts) { Start-Sleep -Seconds $CertificatePollIntervalSeconds }
        }
        if (-not $active) { throw 'Managed certificates did not reach ACTIVE before the polling limit.' }
        $nameServers = @($dnsEvidence.nameServers | ForEach-Object { [string]$_ }) -join ','
        Invoke-NativeCapture -Stage $currentPhase -FilePath 'node' -Arguments @(
          (Join-Path $repoRoot 'tools\deploy\verify-greenfield-dns-tls.mjs'),
          '--app-domain', $appDomain, '--ingest-domain', $ingestDomain,
          '--base-domain', $baseDomain,
          '--app-ip', [string]$appDnsRecord[0].value,
          '--ingest-ip', [string]$ingestDnsRecord[0].value,
          '--name-servers', $nameServers,
          '--run-id', $RunId,
          '--source-commit', $script:sourceProvenance.commit,
          '--config-digest', $script:releaseConfigSnapshot.digest
        ) -OutputPath $dnsTlsProofPath
      }
    }
    'Proof' {
      if (-not $preview) {
        Assert-Artifact -Path $certificateProofPath -Description 'active certificate proof'
        Assert-Artifact -Path $dnsHandoffPath -Description 'DNS handoff JSON'
        Assert-Artifact -Path $dnsTlsProofPath -Description 'authoritative DNS and TLS proof'
        $certificateEvidence = Get-Content -LiteralPath $certificateProofPath -Raw | ConvertFrom-Json
        if (-not $certificateEvidence.complete -or
            $certificateEvidence.runId -ne $RunId -or
            $certificateEvidence.sourceCommit -ne $script:sourceProvenance.commit -or
            $certificateEvidence.configDigest -ne $script:releaseConfigSnapshot.digest -or
            $certificateEvidence.appDomain -ne $appDomain -or
            $certificateEvidence.ingestDomain -ne $ingestDomain) {
          throw 'Certificate proof is incomplete or belongs to a different release target.'
        }
        $dnsHandoffEvidence = Get-Content -LiteralPath $dnsHandoffPath -Raw | ConvertFrom-Json
        $dnsTlsEvidence = Get-Content -LiteralPath $dnsTlsProofPath -Raw | ConvertFrom-Json
        $proofAppRecord = @($dnsHandoffEvidence.records | Where-Object { $_.hostname -eq $appDomain -and $_.type -eq 'A' })
        $proofIngestRecord = @($dnsHandoffEvidence.records | Where-Object { $_.hostname -eq $ingestDomain -and $_.type -eq 'A' })
        $handoffNameServers = @(
          $dnsHandoffEvidence.nameServers |
            ForEach-Object { ([string]$_).Trim().ToLowerInvariant().TrimEnd([char]'.') } |
            Sort-Object -Unique
        )
        $proofConfiguredNameServers = @(
          $dnsTlsEvidence.configuredNameServers |
            ForEach-Object { ([string]$_).Trim().ToLowerInvariant().TrimEnd([char]'.') } |
            Sort-Object -Unique
        )
        $verifiedAt = [DateTimeOffset]::MinValue
        $freshTimestamp = [DateTimeOffset]::TryParse([string]$dnsTlsEvidence.verifiedAt, [ref]$verifiedAt) -and
          $verifiedAt -le [DateTimeOffset]::UtcNow -and
          $verifiedAt -ge [DateTimeOffset]::UtcNow.AddHours(-2)
        if (-not $dnsTlsEvidence.complete -or
            $dnsTlsEvidence.runId -ne $RunId -or
            $dnsTlsEvidence.sourceCommit -ne $script:sourceProvenance.commit -or
            $dnsTlsEvidence.configDigest -ne $script:releaseConfigSnapshot.digest -or
            $dnsHandoffEvidence.runId -ne $RunId -or
            $dnsHandoffEvidence.sourceCommit -ne $script:sourceProvenance.commit -or
            $dnsHandoffEvidence.configDigest -ne $script:releaseConfigSnapshot.digest -or
            $dnsTlsEvidence.baseDomain -ne $baseDomain -or
            $dnsTlsEvidence.records.app.hostname -ne $appDomain -or
            $dnsTlsEvidence.records.ingest.hostname -ne $ingestDomain -or
            $proofAppRecord.Count -ne 1 -or $proofIngestRecord.Count -ne 1 -or
            $dnsTlsEvidence.records.app.expectedIp -ne [string]$proofAppRecord[0].value -or
            $dnsTlsEvidence.records.ingest.expectedIp -ne [string]$proofIngestRecord[0].value -or
            ($handoffNameServers -join ',') -ne ($proofConfiguredNameServers -join ',') -or
            -not $dnsTlsEvidence.tls.app.authorized -or
            -not $dnsTlsEvidence.tls.ingest.authorized -or
            -not $dnsTlsEvidence.health.ok -or
            $dnsTlsEvidence.health.url -ne "https://$appDomain/api/healthz" -or
            -not $freshTimestamp) {
          throw 'DNS/TLS proof is incomplete, stale, or belongs to a different release target.'
        }
      }
      Invoke-NativeCapture -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\product-proof-runner.mjs'),
        '--run', '--allow-mutation-tests', '--require-complete',
        "--base-url=https://$appDomain", "--namespace=$namespace"
      ) -OutputPath $productProofPath
      if (-not $preview) {
        Assert-Artifact -Path $productProofPath -Description 'authenticated product proof log'
      }
    }
    }
  } finally {
    Update-ReleaseRunManifest
  }
}

Write-Output "Artifacts: $artifactDir"
