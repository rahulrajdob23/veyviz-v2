[CmdletBinding()]
param(
  [ValidateSet('All', 'BootstrapProject', 'BootstrapState', 'Foundation', 'Builds', 'Signing', 'Runtime', 'Edge', 'Dns', 'Certificates', 'Proof', 'ReportsSandboxDiagnostic')]
  [string[]]$Phase = @('All'),
  [ValidateSet('Plan', 'ApplyApprovedPlan')]
  [string]$TerraformAction = 'Plan',
  [string]$ApprovedPlanDigest = '',
  [string]$PlanStorePath = '',
  [string]$BootstrapAuthorityStatePath = '',
  [string]$PrivateConfigPath = '',
  [string]$TargetProfilePath = '',
  # Optional reviewed runtime overlay; generated infrastructure and image values retain precedence.
  [string]$RuntimeValuesPath = '',
  # Opt-in native chart/custody; the existing signing continuation still admits all images.
  [string]$ReviewedRuntimeCustodyPath = '',
  [string]$ReviewedRuntimeCustodySha256 = '',
  # Opt-in canonical Cloud submission; no local Runtime execution.
  [string]$MobileCsaBridgeRequestUri = '',
  [string]$MobileCsaBridgeRequestGeneration = '',
  [string]$MobileCsaBridgeRequestSha256 = '',
  [string]$MobileCsaBridgeAdmissionPath = '',
  [string]$MobileCsaBridgeAdmissionSha256 = '',
  [string]$MobileCsaBridgeSourceRevision = '',
  [string]$ReportsSandboxAdmissionPath = '',
  [string]$ReportsSandboxAdmissionSha256 = '',
  [switch]$PreserveAdminRuntime,
  # Ordinary hub upgrades may request 10m; existing callers retain 30m.
  [ValidateSet('10m', '30m')]
  [string]$RuntimeHelmTimeout = '30m',
  [string]$RuntimeDeadlineUtc = '',
  [string]$EnvironmentName = '',
  [string]$GoogleCredentialsPath = '',
  [string]$ProjectBootstrapTfvarsPath = '',
  [string]$ExpectedOperatorAccount = '',
  [string]$ConfirmBackupMode = '',
  # Operator-assertion key-rotation levers, and the reason they are PARAMETERS rather
  # than values-file edits. The rotation procedure ("Rotating the operator-assertion key
  # ring" in the greenfield runbook) needs four Runtime runs that each change one cell
  # value. It cannot get them by editing the cell's values file: for an -EnvironmentName
  # target that file is GENERATED, and Preflight re-renders it in --check mode precisely
  # so a hand edit fails the deploy. Editing the chart source instead moves the source
  # commit, which trips the RunId resume guard and costs a ~50 minute rebuild per step.
  #
  # Passed here they are run-scoped `--set-string` overrides: no tracked file changes, so
  # the source commit and the release-config digest are untouched and each rotation step
  # resumes the existing RunId with no rebuild and no -Allow*Resume flag. Same mechanism
  # the Mongo phase already uses for its own run-scoped state below.
  [string]$OperatorAssertionActiveKid = '',
  [string]$TenancyRolloutNonce = '',
  [string]$ApiGatewayRolloutNonce = '',
  # Run-scoped activation for the operator-realm bootstrap Job. ONE parameter, not two: the
  # address IS the enable, so "enabled with nobody to invite" cannot be expressed. The Job
  # refuses that state at runtime anyway (operator_bootstrap_admin_email_unconfigured), and a
  # flag pair that can build a guaranteed-refusal is a flag pair an operator will build.
  [string]$OperatorRealmBootstrapAdminEmail = '',
  [string]$RunId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ'),
  [string]$BuildTag = '',
  [string]$DeclaredSourceRemote = 'origin',
  [string]$DeclaredSourceRepository = 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git',
  [ValidateRange(1, 240)]
  [int]$CertificatePollAttempts = 40,
  [ValidateRange(1, 300)]
  [int]$CertificatePollIntervalSeconds = 30,
  [switch]$Execute,
  [switch]$DryRun,
  [switch]$AllowOrchestratorOnlyResume,
  [switch]$AllowInfrastructureOnlyResume,
  # Drop --atomic from the Runtime phase's Helm upgrades for THIS run, so a failed upgrade
  # stops where it failed instead of rolling the release back.
  #
  # Why this exists: --atomic rolls back to the last non-failed revision, and it assumes that
  # revision is still installable. On 2026-08-13 it was not. The registry's out-of-band cleanup
  # policy had deleted the images of the previous revision, so when a post-upgrade hook failed
  # on an otherwise-converged upgrade, the rollback replaced working new images with digests
  # that no longer existed anywhere and left seventeen Deployments in ImagePullBackOff. The
  # rollback did more damage than the failure it was protecting against.
  #
  # This is a RECOVERY flag, not a default. Leaving --atomic on is the right behaviour whenever
  # the previous revision is still pullable, which is the normal case. Use this only when the
  # rollback target is known to be dead, and say so in the run record.
  [switch]$DisableAtomicRollback,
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
  [switch]$UseGitArchiveSource,
  # Submit Cloud Build from a connected 2nd-gen Cloud Build repository instead of
  # handing gcloud any local source at all. Google fetches the commit from GitHub
  # itself, so nothing is uploaded from this machine.
  #
  # Why this exists: on 2026-08-12 this host could not push the ~15 MB source
  # tarball to GCS at all. Eight probes over half an hour landed zero bytes, while
  # 1 KB uploads to the same bucket and prefix succeeded throughout, and a bare
  # `gcloud storage cp` of the same file outside this script failed identically -
  # so it was the uplink, not the repository, the credentials or the script. The
  # build and the deploy are Google-to-Google and were never affected; only the
  # source hand-off ran over the operator's network. This removes that hand-off.
  #
  # The value is the repository resource:
  #   projects/<project>/locations/<region>/connections/<conn>/repositories/<repo>
  #
  # Provenance is not weakened by this, it is strengthened. Get-SourceProvenance
  # -RequirePushed has already refused a dirty worktree, refused a remote that is
  # not $DeclaredSourceRepository, and refused a HEAD that is not reachable from
  # the pushed upstream. Naming that same commit by SHA therefore builds the
  # declared repository's bytes rather than this disk's.
  [string]$SourceRepositoryResource = '',
  # Submit Cloud Build only for the images whose inputs changed since the DEPLOYED release,
  # and carry the rest of the release's digests forward unbuilt.
  #
  # OFF BY DEFAULT, deliberately, and flipping that default is a separate decision taken after
  # this has been watched work. A wrongly skipped image is the quietest failure this pipeline
  # has: green Builds, green signing evidence, a green --require-digests render, a successful
  # Helm upgrade, every Deployment Ready - shipping the previous commit's code, with no
  # assertion anywhere in tools/deploy tying a deployed digest back to the source commit that
  # should have produced it.
  #
  # tools/deploy/compute-image-build-set.mjs makes the decision and fails open to a rebuild on
  # every uncertainty: no baseline, a baseline image with no recorded commit, an unsettled Helm
  # history, a git diff that exits non-zero, a global input, a changed path claimed by no image,
  # a committed input manifest that no longer matches the Dockerfiles, or a digest that cannot
  # be proven to still exist in Artifact Registry.
  [switch]$IncrementalBuilds,
  # Optional reviewed set: abort before submission if incremental selection changes or falls back.
  [string]$ExpectedBuildImages = '',
  # Separate sourceful support build: never enters the first-party planner or mirror fan-out.
  [string]$DerivedSupportImages = '',
  [string]$DerivedSupportBaselinePath = '',
  [string]$DerivedSupportBaselineSha256 = '',
  # Retain exactly two authenticated derived origins during an ordinary full Builds run.
  [string]$RetainedDerivedSupportPath = '',
  [string]$RetainedDerivedSupportSha256 = '',
  # Initial signing imports qualified native origins; it never submits image builds.
  [string]$InitialSigningOriginsPath = '',
  [string]$InitialSigningOriginsSha256 = '',
  # Staging's focused release path does not require per-image signing. The build digest and
  # source provenance gates remain mandatory; this switch only skips the expensive signing,
  # SBOM-attestation and verification fan-out and the matching Runtime assertion.
  [switch]$SkipImageSigning,
  # Exact reviewed continuation admission; never a global sourceRunId override.
  [string]$SigningContinuationPath = '',
  # Unsigned staging iteration keeps native origins and reviewed runtime custody separate from signing.
  [string]$RuntimeIterationPath = '',
  [string]$RuntimeIterationSha256 = '',
  [string]$RuntimeRetainedClosurePath = '',
  [string]$RuntimeRetainedClosureSha256 = '',
  [string]$SigningRetainedProofIndexPath = '',
  [string]$SigningRetainedProofIndexSha256 = '',
  [string]$SigningContinuationSha256 = '',
  [string]$SigningAttemptId = ''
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
# This opt-in only submits the reviewed Cloud job. It never runs Runtime on this host.
if ($MobileCsaBridgeRequestUri -or $MobileCsaBridgeRequestGeneration -or $MobileCsaBridgeRequestSha256 -or $MobileCsaBridgeAdmissionPath -or $MobileCsaBridgeAdmissionSha256 -or $MobileCsaBridgeSourceRevision) {
  $bridgeArguments = @('Phase','EnvironmentName','MobileCsaBridgeRequestUri','MobileCsaBridgeRequestGeneration','MobileCsaBridgeRequestSha256','MobileCsaBridgeAdmissionPath','MobileCsaBridgeAdmissionSha256','MobileCsaBridgeSourceRevision','ExpectedOperatorAccount','Execute','DryRun','SourceRepositoryResource')
  foreach ($key in $PSBoundParameters.Keys) {
    if ($key -notin $bridgeArguments) { throw 'Mobile CSA bridge refuses unrelated deployment parameters.' }
  }
  $bridgeWrapper = Join-Path $PSScriptRoot 'invoke-veyviz-staging-deploy.ps1'
  $bridgeCaller = @(Get-PSCallStack)[1]
  if ($Phase.Count -ne 1 -or $Phase[0] -cne 'Runtime' -or $EnvironmentName -cne 'veyviz-staging' -or
      -not $bridgeCaller -or $bridgeCaller.ScriptName -cne $bridgeWrapper -or
      $SourceRepositoryResource -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2') {
    throw 'Exclusive canonical staging Runtime Cloud submission required.'
  }
  $bridgePriorParent = $env:VEYVIZ_MOBILE_CSA_CANONICAL_PARENT
  $bridgeExecute = if ($Execute) { 'true' } else { 'false' }
  try {
    $env:VEYVIZ_MOBILE_CSA_CANONICAL_PARENT = "$($PID):tools/deploy/invoke-veyviz-staging-deploy.ps1"
    & python (Join-Path $repoRoot 'tools/deploy/mobile-csa-bridge-control.py') `
      --uri $MobileCsaBridgeRequestUri --generation $MobileCsaBridgeRequestGeneration --sha256 $MobileCsaBridgeRequestSha256 `
      --admissionPath $MobileCsaBridgeAdmissionPath --admissionSha256 $MobileCsaBridgeAdmissionSha256 `
      --sourceRevision $MobileCsaBridgeSourceRevision --caller $ExpectedOperatorAccount --parentPid $PID --execute $bridgeExecute
    $bridgeExit = $LASTEXITCODE
  } finally { $env:VEYVIZ_MOBILE_CSA_CANONICAL_PARENT = $bridgePriorParent }
  exit $bridgeExit
}

# This isolated Cloud phase cannot enter the serving Runtime/Signing phase.
# The staging wrapper remains the only entry point; it supplies the fixed target.
if ($Phase -contains 'ReportsSandboxDiagnostic' -or $ReportsSandboxAdmissionPath -or $ReportsSandboxAdmissionSha256) {
  $diagnosticArguments = @('Phase','EnvironmentName','ReportsSandboxAdmissionPath','ReportsSandboxAdmissionSha256','Execute','DryRun','SourceRepositoryResource')
  foreach ($key in $PSBoundParameters.Keys) {
    if ($key -notin $diagnosticArguments) { throw 'ReportsSandboxDiagnostic refuses unrelated deployment parameters.' }
  }
  if ($Phase.Count -ne 1 -or $Phase[0] -cne 'ReportsSandboxDiagnostic' -or $EnvironmentName -cne 'veyviz-staging' -or
      -not $ReportsSandboxAdmissionPath -or $ReportsSandboxAdmissionSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $SourceRepositoryResource -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2') {
    throw 'An exclusive staging ReportsSandboxDiagnostic phase and exact reviewed admission are required.'
  }
  $admissionBytes = [IO.File]::ReadAllBytes($ReportsSandboxAdmissionPath)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $actualSha = ([BitConverter]::ToString($digest.ComputeHash($admissionBytes))).Replace('-','').ToLowerInvariant() }
  finally { $digest.Dispose() }
  if ($actualSha -cne $ReportsSandboxAdmissionSha256) { throw 'Reports sandbox admission bytes changed.' }
  $admission = [Text.Encoding]::UTF8.GetString($admissionBytes) | ConvertFrom-Json -DateKind String
  if ($admission.kind -cne 'reports-native-userns-diagnostic-v1' -or -not $admission.rootReviewed -or
      $admission.project -cne 'veyviz-staging' -or $admission.namespace -cne 'veyviz-staging' -or
      $admission.canonicalEntryPoint -cne 'tools/deploy/invoke-veyviz-staging-deploy.ps1') {
    throw 'Exact source-bound staging diagnostic admission required.'
  }
  if (-not $Execute) { Write-Output 'Reviewed Reports sandbox phase preview; no diagnostic or deployment command launched.'; exit 0 }
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Unix -or -not $env:BUILD_ID -or
      [IO.Path]::GetFullPath($ReportsSandboxAdmissionPath) -cne '/workspace/admission.json' -or
      -not $admission.executionAuthorized) { throw 'Actual Reports sandbox execution is Cloud-only.' }
  $expires = [DateTimeOffset]::Parse($admission.expiresAt)
  if ($expires -le [DateTimeOffset]::UtcNow.AddSeconds(180) -or $expires -gt [DateTimeOffset]::UtcNow.AddMinutes(15)) {
    throw 'Fresh finite diagnostic lease and complete inverse reserve required before the phase starts.'
  }
  if ($admission.sourcePacket.path -cne '/workspace/source-effects-capsule.prepared.json' -or $admission.sourcePacket.sha256 -cnotmatch '^[a-f0-9]{64}$') {
    throw 'Exact diagnostic source packet required.'
  }
  $packetBytes = [IO.File]::ReadAllBytes($admission.sourcePacket.path)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $packetSha = ([BitConverter]::ToString($digest.ComputeHash($packetBytes))).Replace('-','').ToLowerInvariant() }
  finally { $digest.Dispose() }
  if ($packetSha -cne $admission.sourcePacket.sha256) { throw 'Reviewed diagnostic source packet changed.' }
  $packet = [Text.Encoding]::UTF8.GetString($packetBytes) | ConvertFrom-Json -DateKind String
  if ($packet.kind -cne 'reports-native-userns-diagnostic-source-and-effects-v1' -or @($packet.sourcePins).Count -ne 6) { throw 'Exact six-file diagnostic source packet required.' }
  foreach ($pin in $packet.sourcePins) {
    if ([IO.Path]::IsPathRooted([string]$pin.path) -or $pin.path.Contains('..') -or $pin.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Diagnostic source pin escaped its fixed workspace.' }
    $digest = [Security.Cryptography.SHA256]::Create()
    try { $pinSha = ([BitConverter]::ToString($digest.ComputeHash([IO.File]::ReadAllBytes((Join-Path '/workspace' $pin.path))))).Replace('-','').ToLowerInvariant() }
    finally { $digest.Dispose() }
    if ($pinSha -cne $pin.sha256) { throw 'Reviewed diagnostic source bytes changed.' }
  }
  if (@($packet.sourcePins | Where-Object { $_.path -ceq 'run-diagnostic.mjs' }).Count -ne 1) { throw 'Exactly one reviewed diagnostic implementation required.' }
  # Root must bind these bytes from its qualified Linux tool receipt. A tool name
  # or the mere presence of Node in an unrelated builder is not qualification.
  $node = $admission.nativeNode
  if (-not $node -or -not [IO.Path]::IsPathRooted([string]$node.path) -or $node.sha256 -cnotmatch '^[a-f0-9]{64}$') {
    throw 'Qualified native Cloud Node executable pin required.'
  }
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $nodeSha = ([BitConverter]::ToString($digest.ComputeHash([IO.File]::ReadAllBytes($node.path)))).Replace('-','').ToLowerInvariant() }
  finally { $digest.Dispose() }
  if ($nodeSha -cne $node.sha256) { throw 'Qualified native Cloud Node executable changed.' }
  $priorAdmissionSha = $env:R18_ADMISSION_SHA
  try {
    $env:R18_ADMISSION_SHA = $ReportsSandboxAdmissionSha256
    # The exact frozen helper verifies all six source pins, Terraform no-op
    # plan, qualified Helm/kubectl/gcloud bytes and live Node UID before effects.
    & $node.path '/workspace/run-diagnostic.mjs'
    $diagnosticExitCode = $LASTEXITCODE
  } finally { $env:R18_ADMISSION_SHA = $priorAdmissionSha }
  exit $diagnosticExitCode
}
$runtimeValuesArguments = @()
$runtimeChartArguments = @()
if (-not [string]::IsNullOrWhiteSpace($RuntimeValuesPath)) {
  if (-not (Test-Path -LiteralPath $RuntimeValuesPath -PathType Leaf)) {
    throw "Runtime values overlay is not a readable file: $RuntimeValuesPath"
  }
  $RuntimeValuesPath = (Resolve-Path -LiteralPath $RuntimeValuesPath).Path
  $null = [System.IO.File]::ReadAllText($RuntimeValuesPath)
  $runtimeValuesArguments = @('--values', $RuntimeValuesPath)
}

# Rotation-override grammar and release-selection helpers. Kept in their own dot-sourced
# file because this file is a script that runs on load: a function defined here cannot be
# called from a test, and the sticky-kid selection is a silent-failure path.
. (Join-Path $PSScriptRoot 'operator-assertion-rotation.ps1')
# Same reason: the Foundation phase's create_global_edge decision reads live Terraform
# state, and answering it wrongly plans the destruction of the public edge.
. (Join-Path $PSScriptRoot 'foundation-edge-selection.ps1')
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
$fixedFourIpValidatorPath = Join-Path $repoRoot 'tools\deploy\validate-fixed-four-ip-invariants.mjs'
$fixedFourIpNetworkProfile = 'fixed-four-ip-private-cost-cell'
$backendPath = Join-Path $terraformDir 'backend-veyviz-product.hcl'
$tfvarsPath = Join-Path $repoRoot 'deploy\config\tenants\veyviz-product.premium-shared-cost.tfvars.json'
$chartPath = Join-Path $repoRoot 'deploy\helm\veyviz-hub'
$baseValuesPath = Join-Path $chartPath 'values.yaml'
$productValuesPath = Join-Path $chartPath 'veyviz-product-premium-shared-cost.yaml'
$tailscaleChartPath = Join-Path $repoRoot 'deploy\helm\tailscale-operator'
$tailscaleValuesPath = Join-Path $tailscaleChartPath 'values.yaml'
$firstPartyCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.images.yaml'
$webPreflightCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.web-preflight.yaml'
$manifestPreflightCloudBuildConfigPath = Join-Path $repoRoot 'cloudbuild.manifest-preflight.yaml'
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
$tfvarsRepoPath = if ($tfvarsPath.StartsWith($repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  $tfvarsPath.Substring($repoRoot.Length + 1).Replace('\', '/')
} else {
  'external/' + [System.IO.Path]::GetFileName($tfvarsPath)
}
# Same contract for the selected declarative target source. A portable handoff uses the resolved
# target profile; a committed environment uses its environment JSON. Infrastructure-only resumes
# may change that exact source together with the Helm/Terraform files it deterministically renders,
# but never another environment's source.
$targetInputPath = if ($resolvedTargetProfilePath) { $resolvedTargetProfilePath } else { $environmentInputPath }
$targetProfileRepoPath = if ($targetInputPath.StartsWith($repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
  $targetInputPath.Substring($repoRoot.Length + 1).Replace('\', '/')
} else {
  'external/' + [System.IO.Path]::GetFileName($targetInputPath)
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

if ($Phase -contains 'Signing') {
  if (@($Phase).Count -ne 1 -or (-not $SigningContinuationPath -and -not $InitialSigningOriginsPath)) { throw 'Signing is continuation-only and must be selected alone.' }
  $selectedPhases = @('Signing')
}
$selectedPhases = @($selectedPhases)
if ($InitialSigningOriginsPath -or $InitialSigningOriginsSha256) {
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Signing' -or
      $EnvironmentName -cne 'veyviz-staging' -or $project -cne 'veyviz-staging' -or $region -cne 'asia-south1' -or
      $cluster -cne 'veyviz-staging-gke-asia-south1' -or $namespace -cne 'veyviz-staging' -or $release -cne 'veyviz-staging' -or
      -not $InitialSigningOriginsPath -or $InitialSigningOriginsSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $SigningContinuationPath -or $SigningContinuationSha256 -or $SigningAttemptId -or $SkipImageSigning -or $IncrementalBuilds -or $ExpectedBuildImages -or $UseGitArchiveSource -or
      $DerivedSupportImages -or $DerivedSupportBaselinePath -or $DerivedSupportBaselineSha256 -or
      $RetainedDerivedSupportPath -or $RetainedDerivedSupportSha256 -or $RuntimeIterationPath -or $RuntimeIterationSha256 -or
      $RuntimeRetainedClosurePath -or $RuntimeRetainedClosureSha256 -or $SigningRetainedProofIndexPath -or $SigningRetainedProofIndexSha256 -or $ReviewedRuntimeCustodyPath -or $ReviewedRuntimeCustodySha256 -or $PreserveAdminRuntime -or
      $AllowOrchestratorOnlyResume -or $AllowInfrastructureOnlyResume -or $RuntimeValuesPath) {
    throw 'Initial native origins require Signing alone on staging, a pinned packet and the complete ordinary signing path.'
  }
}
if ($RuntimeIterationPath -or $RuntimeIterationSha256) {
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Runtime' -or
      -not $SkipImageSigning -or -not $PreserveAdminRuntime -or -not $ReviewedRuntimeCustodyPath -or
      -not $RuntimeIterationPath -or $RuntimeIterationSha256 -notmatch '^[a-f0-9]{64}$' -or
      $SigningContinuationPath -or $RuntimeRetainedClosurePath -or $SigningRetainedProofIndexPath -or
      $AllowOrchestratorOnlyResume -or $AllowInfrastructureOnlyResume) {
    throw 'Unsigned iteration requires Runtime alone, pinned admission and preserved staging custody; signing and alternate resumes cannot mix.'
  }
}
if ($SigningContinuationPath -and (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -notin @('Signing','Runtime') -or $SkipImageSigning)) {
  throw 'Signing continuation requires Signing or Runtime alone with full signing proof.'
}
if ($RuntimeRetainedClosurePath -or $RuntimeRetainedClosureSha256) {
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Runtime' -or -not $SigningContinuationPath -or
      -not $ReviewedRuntimeCustodyPath -or -not $RuntimeRetainedClosurePath -or $RuntimeRetainedClosureSha256 -notmatch '^[a-f0-9]{64}$' -or
      $SigningRetainedProofIndexPath -or $SigningRetainedProofIndexSha256 -or $SkipImageSigning) {
    throw 'Typed completed38 retention requires Runtime alone, complete pinned custody/admission and no mixed successful14 cache.'
  }
}
if ($DerivedSupportImages -or $DerivedSupportBaselinePath -or $DerivedSupportBaselineSha256) {
  if (@($Phase).Count -ne 1 -or $Phase[0] -cne 'Builds' -or $DerivedSupportImages -cne 'tailscale-operator,tailscale-proxy' -or
      -not $DerivedSupportBaselinePath -or $DerivedSupportBaselineSha256 -notmatch '^[a-f0-9]{64}$' -or $IncrementalBuilds -or $ExpectedBuildImages -or $SigningContinuationPath) {
    throw 'Derived support requires Builds alone, exactly tailscale-operator,tailscale-proxy and a pinned baseline; no first-party selection or signing fan-out.'
  }
}
if ($RetainedDerivedSupportPath -or $RetainedDerivedSupportSha256) {
  if (@($Phase).Count -ne 1 -or $Phase[0] -cne 'Builds' -or -not $RetainedDerivedSupportPath -or $RetainedDerivedSupportSha256 -notmatch '^[a-f0-9]{64}$' -or
      $DerivedSupportImages -or $DerivedSupportBaselinePath -or $DerivedSupportBaselineSha256 -or $IncrementalBuilds -or $ExpectedBuildImages -or $SigningContinuationPath -or $SkipImageSigning) {
    throw 'Retained derived support requires ordinary full Builds alone, a pinned reviewed packet and fresh signing.'
  }
}
if ($ReviewedRuntimeCustodyPath -or $ReviewedRuntimeCustodySha256 -or $PreserveAdminRuntime) {
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Runtime' -or
      $EnvironmentName -cne 'veyviz-staging' -or $project -cne 'veyviz-staging' -or $region -cne 'asia-south1' -or
      $cluster -cne 'veyviz-staging-gke-asia-south1' -or $namespace -cne 'veyviz-staging' -or $release -cne 'veyviz-staging' -or
      -not $ReviewedRuntimeCustodyPath -or $ReviewedRuntimeCustodySha256 -notmatch '^[a-f0-9]{64}$' -or
      -not $RuntimeValuesPath -or
      (-not $SigningContinuationPath -and -not $RuntimeIterationPath) -or
      ($SkipImageSigning -and -not $RuntimeIterationPath)) {
    throw 'Reviewed runtime custody requires staging Runtime alone, pinned custody/values and the complete signing continuation.'
  }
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

# --- Operator-assertion rotation overrides ---------------------------------------------
#
# Validated HERE, before any phase runs, because the failure they prevent is silent. A
# rotation step that renders the wrong kid or a no-op nonce completes as a green deploy
# and is only discovered when the next operator approval fails closed.
#
# The grammar is `$RotationOverrideValuePattern` in the dot-sourced
# `operator-assertion-rotation.ps1`, which carries the reasoning: it is deliberately
# TIGHTER than tenancy's ring parser (`parseKeyRing`,
# services/tenancy/src/operator-assertion.ts) and tighter than Helm, so it can only refuse
# a value one of them would have accepted, never admit one they would not. It covers both
# consumers at once -- `,` and `=` cannot name a ring entry, and Helm's own metacharacters
# silently rewrite the value ({a} arrives as [a]).
#
# An empty value is refused separately below, with its own message, because it fails for a
# third reason: an empty kid reinstates the signer's first-entry positional fallback
# (services/api-gateway/src/common/internal-service-jwt.ts:169), which is exactly what
# naming the kid exists to remove.
#
# The one operator mistake this cannot see is a kid that is well-formed and simply not in
# the ring; nothing runnable from this repository can read Secret Manager.
$rotationOverrides = [ordered]@{
  OperatorAssertionActiveKid = @{ Path = 'tenancy.operatorAssertionActiveKid'; Value = $OperatorAssertionActiveKid }
  TenancyRolloutNonce        = @{ Path = 'tenancy.rolloutNonce'; Value = $TenancyRolloutNonce }
  ApiGatewayRolloutNonce     = @{ Path = 'apiGateway.rolloutNonce'; Value = $ApiGatewayRolloutNonce }
}
$rotationHelmOverrides = @()
foreach ($rotationName in @($rotationOverrides.Keys)) {
  if (-not $PSBoundParameters.ContainsKey($rotationName)) { continue }
  $rotationValue = [string]$rotationOverrides[$rotationName].Value
  # Supplied-but-empty is refused rather than ignored. An empty nonce leaves the pod
  # template unchanged, so the restart the rotation step depends on never happens and the
  # step is a no-op wearing a green deploy; an empty kid hands the choice back to ring
  # position. Both are the caller asking for something this run will not do.
  if (-not $rotationValue.Trim()) {
    throw ("-$rotationName was supplied empty. An empty rotation override changes nothing: " +
      'the pod template is unmoved, no restart happens, and the rotation step silently ' +
      'does not occur. Omit the parameter, or give it a value.')
  }
  if (-not (Test-RotationOverrideValue $rotationValue)) {
    throw ("-$rotationName value '$rotationValue' is not usable. Allowed: letters, digits, " +
      "'.', '_' and '-'. It is rendered into a single Helm --set-string override, which " +
      'splits on "," and on "=" and silently REWRITES its own metacharacters -- measured, ' +
      '{a} arrives as [a] and a"b arrives as ab -- so a kid outside this grammar can be ' +
      'deployed green while the gateway signs a kid no ring holds. `,` and `=` additionally ' +
      'could never name a ring entry in tenancy parseKeyRing ' +
      '(services/tenancy/src/operator-assertion.ts). This is TIGHTER than both consumers, ' +
      'deliberately: it can only false-refuse, never admit an unusable value.')
  }
  $rotationHelmOverrides += @('--set-string', ("{0}={1}" -f $rotationOverrides[$rotationName].Path, $rotationValue))
}

# THE ONLY SUPPORTED WAY TO STAND THE OPERATOR REALM UP, and it has to be run-scoped because both
# of the obvious alternatives are correctly refused elsewhere:
#   - editing deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml fails Preflight, which
#     re-renders the generated environment profiles in --check mode;
#   - committing the enablement fails deploy:config:test, whose chart gate requires every committed
#     profile to keep this Job off, because creating a Veyviz operator is an authorised act and not
#     something a routine upgrade performs on its way past.
# Neither gate is weakened here. The committed profiles stay off and the generated values stay
# authoritative; activation is a flag on one invocation and is gone the moment the run ends.
if ($PSBoundParameters.ContainsKey('OperatorRealmBootstrapAdminEmail')) {
  $bootstrapEmail = [string]$OperatorRealmBootstrapAdminEmail
  if (-not $bootstrapEmail.Trim()) {
    throw ('-OperatorRealmBootstrapAdminEmail was supplied empty. Supplying it is asking for the ' +
      'operator realm to be stood up, and an empty address asks for a Job that refuses itself ' +
      'with operator_bootstrap_admin_email_unconfigured. Omit the parameter, or give it an address.')
  }
  # Deliberately NOT a full RFC address grammar. This value is rendered into a single Helm
  # --set-string override, which splits on ',' and on '=' and silently rewrites its own
  # metacharacters -- measured on the rotation overrides above, {a} arrives as [a]. An address
  # containing either separator would be split into two overrides, the second landing on an
  # unrelated path or being discarded, and the Job would mail an invitation to an address nobody
  # typed. Tighter than any mail system, so it can only false-refuse, never admit an unusable one.
  if ($bootstrapEmail -notmatch '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') {
    throw ("-OperatorRealmBootstrapAdminEmail value '$bootstrapEmail' is not usable. It must be a " +
      "plain address: letters, digits and '.', '_', '%', '+', '-' before a single '@', then a " +
      "dotted domain. It is rendered into one Helm --set-string override, which splits on ',' " +
      "and '=' and rewrites braces and quotes, so an address outside this grammar can deploy " +
      'green while the invitation goes somewhere else entirely.')
  }
  # Both halves in one place. `enabled` is a --set rather than --set-string because the chart
  # tests it as a boolean; the address is --set-string because an address is never a number.
  $rotationHelmOverrides += @('--set', 'operatorRealmBootstrap.enabled=true')
  $rotationHelmOverrides += @('--set-string', "operatorRealmBootstrap.adminEmail=$bootstrapEmail")
}
if (($PSBoundParameters.ContainsKey('RuntimeHelmTimeout') -or $PSBoundParameters.ContainsKey('RuntimeDeadlineUtc')) -and
    (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -ne 'Runtime' -or $ReviewedRuntimeCustodyPath)) {
  throw 'RuntimeHelmTimeout applies only to ordinary Runtime; typed budgets remain unchanged.'
}
if ($rotationHelmOverrides.Count -gt 0 -and
    (@($selectedPhases).Count -ne 1 -or @($selectedPhases)[0] -ne 'Runtime')) {
  # Only the Runtime phase runs `helm upgrade`, so anywhere else these are accepted and
  # discarded -- an operator would watch a rotation step "succeed" having changed nothing.
  throw ('Run-scoped Helm overrides (operator-assertion rotation, operator-realm bootstrap) ' +
    'apply only to the Runtime phase, which is ' +
    "the only phase that runs helm upgrade. Requested phases: $($selectedPhases -join ', '). " +
    'Re-run with -Phase Runtime.')
}
if (-not $BuildTag) {
  $BuildTag = "greenfield-$($RunId.ToLowerInvariant())"
}
if ($BuildTag.Length -gt 128 -or $BuildTag -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*$') {
  throw 'BuildTag is not a valid container tag.'
}

$artifactDir = Join-Path $repoRoot "artifacts\deploy\$project-greenfield\$RunId"
$runtimeArtifactDir = $artifactDir
$planStoreRoot = if ($PlanStorePath) {
  [System.IO.Path]::GetFullPath($PlanStorePath)
} else {
  Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Veyviz\release-plans\$RunId"
}
$repoPrefix = $repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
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
$noClientProbePath = Join-Path $artifactDir 'ingest-no-client-probe.json'
$noClientProofPath = Join-Path $artifactDir 'ingest-no-client-proof.json'
$helmStatusPath = Join-Path $artifactDir 'helm-release-status.json'
$workloadsLivePath = Join-Path $artifactDir 'workloads-live.json'
$tailscaleHelmStatusPath = Join-Path $artifactDir 'tailscale-helm-release-status.json'
$tailscaleWorkloadsLivePath = Join-Path $artifactDir 'tailscale-workloads-live.json'
$firstPartyBuildPath = Join-Path $artifactDir 'cloudbuild-first-party.json'
# What a narrow Builds phase actually submitted, kept separate from the merged evidence the
# rest of the run reads, so the record shows both what was built and what was carried.
$narrowFirstPartyBuildPath = Join-Path $artifactDir 'cloudbuild-first-party-narrow.json'
$imageBaselinePath = Join-Path $artifactDir 'image-baseline.json'
$imageBuildSetPath = Join-Path $artifactDir 'image-build-set.json'
$narrowCloudBuildConfigPath = Join-Path $artifactDir 'cloudbuild.images.narrow.yaml'
$externalBuildPath = Join-Path $artifactDir 'cloudbuild-external.json'
$externalEvidencePath = Join-Path $artifactDir 'external-image-evidence.json'
$retainedDerivedSelectionPath = Join-Path $artifactDir 'external-image-evidence-selection.json'
$script:retainedDerivedSelectionPin = $null
$initialSigningSelectionRelativePath = 'initial-signing-inputs/initial-signing-selection.json'
$script:runtimeImageSelectionAuthorityPin = $null
$signingManifestPath = Join-Path $artifactDir 'image-signing-manifest.json'
$runtimeSignedManifestPath = $signingManifestPath
$signingEvidenceDir = Join-Path $artifactDir 'image-signing-builds'
$signingSummaryPath = Join-Path $artifactDir 'image-signing-summary.json'
$tailscaleImageOverlayPath = Join-Path $artifactDir 'tailscale-image-digests.values.yaml'
$tailscaleRuntimePath = Join-Path $artifactDir 'terraform-tailscale-runtime-values.json'
$tailscaleRuntimeOverlayPath = Join-Path $artifactDir 'tailscale-runtime.values.yaml'
$terraformRuntimePath = Join-Path $artifactDir 'terraform-helm-runtime-values.json'
$terraformMediaRuntimePath = Join-Path $artifactDir 'terraform-helm-media-runtime-values.json'
$runtimeOverlayPath = Join-Path $artifactDir 'terraform-runtime.values.yaml'
$imageOverlayPath = Join-Path $artifactDir 'image-digests.values.yaml'
$productProofPath = Join-Path $artifactDir 'product-proof.log'

# Checks that must fail the run but must NOT abort it where they are found. Only the
# tailscale admin plane qualifies: it shuts the operator's door and touches no customer,
# so aborting there would let an admin-plane fault block every customer-facing upgrade.
# Drained at the end of the Runtime phase, which is what keeps "deferred" from becoming
# "ignored".
$script:deferredRuntimeFailures = @()

# A deferred failure that dies with the stack is the same defect one level up: the run
# stops for another reason and nobody is told the admin door is shut. Every exit path out
# of Runtime goes through this - the happy one throws it, and the exception path appends it
# to the exception that got there first.
#
# ORDER IS DELIBERATE and is not cosmetic: the product exception comes FIRST because it is
# why the run stopped and it is the higher-priority fault, and because an operator reads the
# first line. The deferred failure is appended, never substituted - substituting it would
# mask a product failure behind an admin-plane one, which is worse than losing it.
function Add-DeferredRuntimeFailureDetail {
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Message)
  if ($script:deferredRuntimeFailures.Count -eq 0) { return $Message }
  return ($Message + [Environment]::NewLine +
    'A deferred check had ALREADY failed before this, and is reported here because the run stopped before its own drain:' +
    [Environment]::NewLine + ($script:deferredRuntimeFailures -join [Environment]::NewLine))
}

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
  "$secretPrefix-alerts-meta-phone-number-id",
  "$secretPrefix-alerts-meta-whatsapp-token",
  "$secretPrefix-alerts-smtp-password",
  "$secretPrefix-alerts-twilio-auth-token",
  "$secretPrefix-forensics-processor-bearer-token",
  "$secretPrefix-keycloak-smtp-password",
  "$secretPrefix-mobile-push-token-encryption-key",
  "$secretPrefix-mobile-push-trial-policy",
  "$secretPrefix-reports-smtp-pass",
  "$secretPrefix-reports-smtp-user",
  "$secretPrefix-reports-summary-llm-api-key"
)
$requiredRuntimeSecretNames = @(
  "$secretPrefix-alerts-aisensy-api-campaign-key",
  "$secretPrefix-alerts-meta-phone-number-id",
  "$secretPrefix-alerts-meta-whatsapp-token",
  "$secretPrefix-alerts-smtp-password",
  "$secretPrefix-keycloak-smtp-password",
  "$secretPrefix-reports-smtp-pass",
  "$secretPrefix-reports-smtp-user"
)
$tailscaleOAuthClientIdSecret = "$secretPrefix-tailscale-oauth-client-id"
$tailscaleOAuthClientSecretSecret = "$secretPrefix-tailscale-oauth-client-secret"

# Values read from the operator's private config that must never appear in printed
# output. Populated at the point each one is read, and consulted by every planned-command
# render below.
#
# Masking lives HERE rather than at each call site on purpose. The alternative is passing
# -DisplayArguments at four call sites and remembering to do it at the fifth, and the
# thing being protected is a credential. `invoke-veyviz-product-greenfield-deploy.test.mjs`
# already asserts that no private-config value reaches a -DryRun transcript; this keeps
# that true for the run-scoped relay login as well.
$script:RedactedPrivateValues = @()

function Format-CommandArgument {
  param([string]$Value)
  foreach ($secretLiteral in $script:RedactedPrivateValues) {
    if ($secretLiteral -and $Value.Contains($secretLiteral)) {
      $Value = $Value.Replace($secretLiteral, '<redacted-private-config-value>')
    }
  }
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

function Invoke-NativeProcess {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )
  # Windows PowerShell 5.1 turns text on a native command's stderr into a
  # terminating NativeCommandError when the script uses ErrorActionPreference=Stop.
  # Keep stderr visible, but let the caller decide success from the process exit code.
  $previousErrorActionPreference = $ErrorActionPreference
  $output = @()
  $exitCode = -1
  try {
    $ErrorActionPreference = 'Continue'
    $output = @(& $FilePath @Arguments)
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  return [pscustomobject]@{ Output = $output; ExitCode = $exitCode }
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
  $result = Invoke-NativeProcess -FilePath $FilePath -Arguments $Arguments
  if ($result.ExitCode -ne 0) {
    throw "$Stage failed while running $FilePath (exit $($result.ExitCode))."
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
  $result = Invoke-NativeProcess -FilePath $FilePath -Arguments $Arguments
  if ($result.ExitCode -ne 0) {
    throw "$Stage failed while running $FilePath (exit $($result.ExitCode))."
  }
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText(
    $OutputPath,
    ($result.Output -join [Environment]::NewLine),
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
  $result = Invoke-NativeProcess -FilePath $FilePath -Arguments $Arguments
  if ($result.ExitCode -ne 0) {
    throw "$Stage failed while running $FilePath (exit $($result.ExitCode))."
  }
  return ($result.Output -join [Environment]::NewLine).Trim()
}

function Write-SafeJson {
  param([string]$Path, [object]$Value)
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, (($Value | ConvertTo-Json -Depth 12) + [Environment]::NewLine), $encoding)
}

function Get-Sha256Digest {
  param([string]$Path)
  # Use the framework API rather than Get-FileHash. Windows PowerShell installations can
  # legitimately lack the Microsoft.PowerShell.Utility module that exports Get-FileHash;
  # release-input hashing must not depend on profile/module auto-loading.
  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
      $hash = $algorithm.ComputeHash($stream)
      return 'sha256:' + ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
    } finally {
      $stream.Dispose()
    }
  } finally {
    $algorithm.Dispose()
  }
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
      $signingCloudBuildConfigPath, $targetRendererPath, $tfvarsPath, $backendPath, $targetInputPath, $ProjectBootstrapTfvarsPath, $RuntimeValuesPath) | Where-Object { $_ }) {
    $paths.Add((Resolve-Path -LiteralPath $path).Path)
  }
  foreach ($relative in @('cloudbuild.web-preflight.yaml','cloudbuild.manifest-preflight.yaml','cloudbuild.tailscale-derived.yaml','docker\tailscale-operator\Dockerfile','docker\tailscale-proxy\Dockerfile')) {
    $paths.Add((Resolve-Path -LiteralPath (Join-Path $repoRoot $relative)).Path)
  }
  # Linux hides these consumed lockfiles from the ordinary recursive listing.
  foreach ($relative in @('deploy/terraform/bootstrap-project/.terraform.lock.hcl', 'deploy/terraform/bootstrap-state/.terraform.lock.hcl', 'deploy/terraform/envs/prod/.terraform.lock.hcl')) {
    $paths.Add((Resolve-Path -LiteralPath (Join-Path $repoRoot $relative)).Path)
  }
  foreach ($root in @((Join-Path $repoRoot 'deploy\terraform\bootstrap-project'), (Join-Path $repoRoot 'deploy\terraform\bootstrap-state'), (Join-Path $repoRoot 'deploy\terraform\modules'), $terraformDir, (Join-Path $repoRoot 'deploy\helm\veyviz-hub'), $tailscaleChartPath)) {
    foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object {
        $_.Extension -in @('.tf', '.hcl', '.yaml', '.yml') -and $_.FullName -notmatch '[/\\]\.terraform[/\\]'
      }) {
      $paths.Add($file.FullName)
    }
  }
  # Helm .Files assets are consumed configuration even when their extension is not YAML.
  $chartFilesRoot = Join-Path $repoRoot 'deploy\helm\veyviz-hub\files'
  if (Test-Path -LiteralPath $chartFilesRoot -PathType Container) {
    foreach ($file in Get-ChildItem -LiteralPath $chartFilesRoot -Recurse -File) { $paths.Add($file.FullName) }
  }
  $seenPaths = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $entries = @($paths | Where-Object { $seenPaths.Add($_) } | ForEach-Object {
      [pscustomobject]@{
        path = if ($_.StartsWith($repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
          $_.Substring($repoRoot.Length + 1).Replace([IO.Path]::DirectorySeparatorChar, '/')
        } else {
          'external/' + [System.IO.Path]::GetFileName($_)
        }
        sha256 = Get-Sha256Digest -Path $_
      }
    })
  # Both tracked overlays may already be in the chart tree. Bind WHICH file was selected,
  # including no selection, independently of the chart-wide content snapshot.
  $selection = if ($RuntimeValuesPath) { Get-Sha256Digest -Path $RuntimeValuesPath } else { 'none' }
  $entries += [pscustomobject]@{ path = 'runtime-values-selection'; sha256 = Get-TextSha256Digest -Value $selection }
  if ($ReviewedRuntimeCustodyPath) {
    $null = Assert-ReviewedRuntimeCustody
    $entries += [pscustomobject]@{ path = 'reviewed-runtime-custody'; sha256 = Get-Sha256Digest $ReviewedRuntimeCustodyPath }
    $entries += [pscustomobject]@{ path = 'reviewed-runtime-checker'; sha256 = Get-Sha256Digest (Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs') }
    $entries += [pscustomobject]@{ path = 'reviewed-runtime-observer-checker'; sha256 = Get-Sha256Digest (Join-Path $repoRoot 'tools\deploy\assert-native-iam-creation-observer.mjs') }
    if ($RuntimeRetainedClosurePath) { $entries += [pscustomobject]@{ path = 'reviewed-runtime-retained38-checker'; sha256 = Get-Sha256Digest (Join-Path $repoRoot 'tools\deploy\assert-retained-runtime38.mjs') } }
    $entries += [pscustomobject]@{ path = 'preserve-admin-runtime'; sha256 = Get-TextSha256Digest ([string]$PreserveAdminRuntime.IsPresent) }
  }
  # Sort physical and synthetic logical entries together, independent of host culture.
  $ordered = [System.Collections.Generic.SortedDictionary[string, object]]::new([StringComparer]::Ordinal)
  foreach ($entry in $entries) { $ordered.Add($entry.path, $entry) }
  $entries = @($ordered.Values)
  $canonical = @($entries | ForEach-Object { "$($_.path)=$($_.sha256)" }) -join "`n"
  return [pscustomobject]@{ digest = Get-TextSha256Digest -Value $canonical; files = $entries }
}

function Assert-RemoteWebPreflightReceipt {
  param([object]$Build, [string]$SourceRevision, [string]$ReleaseServiceAccount, [string]$ConfigSha)
  if ($project -cne 'veyviz-staging' -or $SourceRevision -cnotmatch '^[a-f0-9]{40}$' -or
      $Build.id -cnotmatch '^[a-f0-9-]{36}$' -or
      $Build.status -cne 'SUCCESS' -or $Build.projectId -cne $project -or
      $Build.serviceAccount -cne $ReleaseServiceAccount -or
      $Build.name -cnotmatch "^projects/[^/]+/locations/$([regex]::Escape($region))/builds/$([regex]::Escape($Build.id))$" -or
      $Build.source.connectedRepository.repository -cne $SourceRepositoryResource -or
      $Build.source.connectedRepository.revision -cne $SourceRevision -or
      $Build.substitutions._SOURCE_REVISION -cne $SourceRevision -or
      $Build.substitutions._RELEASE_SERVICE_ACCOUNT -cne $ReleaseServiceAccount -or
      $Build.substitutions._RELEASE_CONFIG_DIGEST -cne $script:releaseConfigSnapshot.digest -or
      $Build.substitutions._REGISTRY -cne $registry -or
      $Build.substitutions._WEB_PREFLIGHT_CONFIG_SHA -cne $ConfigSha -or
      $ConfigSha -cne ((Get-Sha256Digest $webPreflightCloudBuildConfigPath) -replace '^sha256:', '')) {
    throw 'Remote Web preflight requires SUCCESS with exact staging source, identity and configuration custody.'
  }
  # Authenticated SUCCESS receipts may expose sourceProvenance={} for connected repositories.
  # An immutable input SHA is required above; any provided resolved source must agree with it.
  if ($Build.PSObject.Properties['sourceProvenance'] -and $Build.sourceProvenance -and
      $Build.sourceProvenance.PSObject.Properties['resolvedConnectedRepository']) {
    $resolved = $Build.sourceProvenance.resolvedConnectedRepository
    if (-not $resolved -or $resolved.repository -cne $SourceRepositoryResource -or $resolved.revision -cne $SourceRevision) {
      throw 'Remote Web preflight resolved source differs from the exact connected repository SHA.'
    }
  }
  $steps = @($Build.steps)
  $expectedBuilder = 'gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
  $expectedCompileArguments = @('build', '--target', 'builder', '--label', "org.opencontainers.image.revision=$SourceRevision", '-f', 'apps/web/Dockerfile', '.')
  if ($steps.Count -ne 2 -or $steps[0].id -cne 'verify-web-preflight-provenance' -or
      $steps[1].id -cne 'compile-web-preflight' -or
      (@($steps[1].args) -join "`n") -cne ($expectedCompileArguments -join "`n")) {
    throw 'Remote Web preflight must retain the exact compile-only pinned builder target.'
  }
  foreach ($step in $steps) {
    if ($step.name -cne $expectedBuilder -or $step.status -cne 'SUCCESS' -or
        ($step.PSObject.Properties['exitCode'] -and $step.exitCode -ne 0)) {
      throw 'Remote Web preflight step did not complete successfully with the pinned builder.'
    }
  }
  if (($Build.PSObject.Properties['images'] -and @($Build.images).Count -gt 0) -or
      ($Build.PSObject.Properties['results'] -and $Build.results.PSObject.Properties['images'] -and @($Build.results.images).Count -gt 0)) {
    throw 'Remote Web compile preflight must not publish runtime images.'
  }
}

function Invoke-RemoteWebPreflight {
  param([string]$SourceRevision, [string]$ReleaseServiceAccount, [string[]]$SourceArguments)
  if ($project -cne 'veyviz-staging' -or -not $SourceRepositoryResource) {
    throw 'Remote Web preflight requires the staging connected repository source.'
  }
  $configSha = (Get-Sha256Digest $webPreflightCloudBuildConfigPath) -replace '^sha256:', ''
  $preflightSubstitutions = @(
    "_REGISTRY=$registry", "_RELEASE_SERVICE_ACCOUNT=$ReleaseServiceAccount",
    "_SOURCE_REVISION=$SourceRevision", "_RELEASE_CONFIG_DIGEST=$($script:releaseConfigSnapshot.digest)",
    "_WEB_PREFLIGHT_CONFIG_SHA=$configSha"
  ) -join ','
  $buildPath = Join-Path $artifactDir 'cloudbuild-web-preflight.json'
  Invoke-NativeCapture -Stage 'Preflight' -FilePath $gcloudCommand -Arguments (@(
    'builds', 'submit', $SourceRepositoryResource, "--project=$project", "--region=$region",
    "--service-account=$ReleaseServiceAccount"
  ) + $SourceArguments + @(
    "--config=$webPreflightCloudBuildConfigPath", "--substitutions=$preflightSubstitutions",
    '--format=json', '--quiet'
  )) -OutputPath $buildPath
  if ($preview) { return }
  $build = Get-Content -LiteralPath $buildPath -Raw | ConvertFrom-Json
  Assert-RemoteWebPreflightReceipt -Build $build -SourceRevision $SourceRevision `
    -ReleaseServiceAccount $ReleaseServiceAccount -ConfigSha $configSha
  Write-SafeJson -Path (Join-Path $artifactDir 'web-preflight-receipt.json') -Value ([ordered]@{
    kind = 'remote-web-compile-preflight'; buildId = $build.id; status = $build.status
    sourceRevision = $SourceRevision; sourceRepository = $SourceRepositoryResource
    resolvedSourceAvailable = [bool]($build.PSObject.Properties['sourceProvenance'] -and $build.sourceProvenance -and $build.sourceProvenance.PSObject.Properties['resolvedConnectedRepository'])
    releaseConfigDigest = $script:releaseConfigSnapshot.digest; configSha256 = "sha256:$configSha"
    buildReceiptSha256 = Get-Sha256Digest $buildPath; runtimeImagesPublished = 0
  })
}

function Assert-RemoteManifestPreflightReceipt {
  param([object]$Build, [string]$SourceRevision, [string]$ReleaseServiceAccount, [string]$ConfigDigest, [string]$ConfigSha)
  if ($project -cne 'veyviz-staging' -or $SourceRevision -cnotmatch '^[a-f0-9]{40}$' -or
      $ConfigDigest -cnotmatch '^sha256:[a-f0-9]{64}$' -or $Build.id -cnotmatch '^[a-f0-9-]{36}$' -or
      $Build.status -cne 'SUCCESS' -or $Build.projectId -cne $project -or
      $Build.serviceAccount -cne $ReleaseServiceAccount -or
      $Build.name -cnotmatch "^projects/[^/]+/locations/$([regex]::Escape($region))/builds/$([regex]::Escape($Build.id))$" -or
      $Build.source.connectedRepository.repository -cne $SourceRepositoryResource -or
      $Build.source.connectedRepository.revision -cne $SourceRevision -or
      $Build.substitutions._SOURCE_REVISION -cne $SourceRevision -or
      $Build.substitutions._RELEASE_SERVICE_ACCOUNT -cne $ReleaseServiceAccount -or
      $Build.substitutions._RELEASE_CONFIG_DIGEST -cne $ConfigDigest -or
      $Build.substitutions._MANIFEST_PREFLIGHT_CONFIG_SHA -cne $ConfigSha -or
      $ConfigSha -cne ((Get-Sha256Digest $manifestPreflightCloudBuildConfigPath) -replace '^sha256:', '')) {
    throw 'Remote manifest preflight requires SUCCESS with exact staging source, identity and configuration custody.'
  }
  if ($Build.PSObject.Properties['sourceProvenance'] -and $Build.sourceProvenance -and
      $Build.sourceProvenance.PSObject.Properties['resolvedConnectedRepository']) {
    $resolved = $Build.sourceProvenance.resolvedConnectedRepository
    if (-not $resolved -or $resolved.repository -cne $SourceRepositoryResource -or $resolved.revision -cne $SourceRevision) {
      throw 'Remote manifest preflight resolved source differs from the exact connected repository SHA.'
    }
  }
  $steps = @($Build.steps)
  $expectedIds = @('verify-manifest-preflight-provenance', 'manifest-kustomize-runtime', 'manifest-dependencies',
    'validate-staging-profile', 'validate-day-one-parity', 'validate-all-kustomize', 'audit-runtime-bundle-parity')
  $provenanceScript = @'
test '${PROJECT_ID}' = 'veyviz-staging'
[[ '${_SOURCE_REVISION}' =~ ^[a-f0-9]{40}$ ]]
[[ '${_RELEASE_CONFIG_DIGEST}' =~ ^sha256:[a-f0-9]{64}$ ]]
case '${_RELEASE_SERVICE_ACCOUNT}' in
  projects/${PROJECT_ID}/serviceAccounts/*@${PROJECT_ID}.iam.gserviceaccount.com) ;;
  *) echo 'release service account must belong to staging' >&2; exit 2 ;;
esac
echo '${_MANIFEST_PREFLIGHT_CONFIG_SHA}  cloudbuild.manifest-preflight.yaml' | sha256sum -c -
'@
  $dependencyScript = @'
npm install --prefix /workspace/manifest-deps --no-save --ignore-scripts js-yaml@4.1.1 prettier@3.6.2
test ! -e /workspace/node_modules
ln -s /workspace/manifest-deps/node_modules /workspace/node_modules
'@
  $expectedArguments = @(
    @('-ceu', $provenanceScript),
    @('-ceu', 'mkdir -p /workspace/manifest-bin; cp "$$(command -v kubectl)" /workspace/manifest-bin/kubectl'),
    @('-ceu', $dependencyScript),
    @('tools/deploy/render-greenfield-target-profile.mjs', '--environments', '--check', '--env', 'veyviz-staging'),
    @('tools/k8s/validate-production-day-one-parity.mjs'),
    @('tools/k8s/validate-all-kustomize.mjs'),
    @('tools/deploy/audit-helm-runtime-bundle-parity.mjs', '--enforce')
  )
  if ($steps.Count -ne $expectedIds.Count) { throw 'Remote manifest preflight must retain every validator.' }
  for ($index = 0; $index -lt $steps.Count; $index++) {
    $step = $steps[$index]
    $expectedBuilder = if ($index -eq 1) { 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae' } else { 'node:22-bookworm@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8' }
    $expectedEntrypoint = if ($index -in @(0, 2)) { 'bash' } elseif ($index -eq 1) { 'sh' } else { 'node' }
    $expected = (@($expectedArguments[$index]) -join "`n").Replace("`r`n", "`n").TrimEnd("`n")
    $rendered = $expected.Replace('${PROJECT_ID}', $project).Replace('${_SOURCE_REVISION}', $SourceRevision).Replace('${_RELEASE_CONFIG_DIGEST}', $ConfigDigest).Replace('${_RELEASE_SERVICE_ACCOUNT}', $ReleaseServiceAccount).Replace('${_MANIFEST_PREFLIGHT_CONFIG_SHA}', $ConfigSha).Replace('$$', '$')
    $actual = (@($step.args) -join "`n").Replace("`r`n", "`n").TrimEnd("`n")
    $expectedEnvironment = if ($index -ge 5) { 'PATH=/workspace/manifest-bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' } else { '' }
    $actualEnvironment = if ($step.PSObject.Properties['env']) { @($step.env) -join "`n" } else { '' }
    if ($step.id -cne $expectedIds[$index] -or $step.name -cne $expectedBuilder -or
        $step.status -cne 'SUCCESS' -or ($step.PSObject.Properties['exitCode'] -and $step.exitCode -ne 0) -or
        $step.entrypoint -cne $expectedEntrypoint -or $actual -cne $rendered -or
        $actualEnvironment -cne $expectedEnvironment) {
      throw 'Remote manifest preflight step differs from the exact validator or did not complete successfully.'
    }
  }
  if (($Build.PSObject.Properties['images'] -and @($Build.images).Count -gt 0) -or
      ($Build.PSObject.Properties['results'] -and $Build.results.PSObject.Properties['images'] -and @($Build.results.images).Count -gt 0)) {
    throw 'Remote manifest preflight must not publish runtime images.'
  }
}

function Invoke-RemoteManifestPreflight {
  param([string]$SourceRevision, [string]$ConfigDigest)
  $expectedResourcePattern = '^projects/{0}/locations/{1}/connections/[^/]+/repositories/[^/]+$' -f `
    [regex]::Escape($project), [regex]::Escape($region)
  if ($project -cne 'veyviz-staging' -or $EnvironmentName -cne 'veyviz-staging' -or $targetProfile -or
      -not $SourceRepositoryResource -or $SourceRepositoryResource -cnotmatch $expectedResourcePattern -or $UseGitArchiveSource) {
    throw 'Remote manifest preflight requires the staging environment and its connected repository source.'
  }
  $releaseServiceAccount = "projects/$project/serviceAccounts/$releaseServiceAccountId@$project.iam.gserviceaccount.com"
  $configSha = (Get-Sha256Digest $manifestPreflightCloudBuildConfigPath) -replace '^sha256:', ''
  $substitutions = @("_RELEASE_SERVICE_ACCOUNT=$releaseServiceAccount", "_SOURCE_REVISION=$SourceRevision",
    "_RELEASE_CONFIG_DIGEST=$ConfigDigest", "_MANIFEST_PREFLIGHT_CONFIG_SHA=$configSha") -join ','
  $arguments = @('builds', 'submit', $SourceRepositoryResource, "--project=$project", "--region=$region",
    "--service-account=$releaseServiceAccount", "--revision=$SourceRevision",
    "--config=$manifestPreflightCloudBuildConfigPath", "--substitutions=$substitutions", '--format=json', '--quiet')
  $buildPath = Join-Path $artifactDir 'cloudbuild-manifest-preflight.json'
  if ($preview) {
    Write-PlannedCommand -Stage 'Preflight' -FilePath $gcloudCommand -Arguments $arguments
    return
  }
  New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null
  $diagnosticPath = Join-Path $artifactDir 'cloudbuild-manifest-preflight.stderr.log'
  $result = Invoke-NativeProcess -FilePath $gcloudCommand -Arguments $arguments 2> $diagnosticPath
  [System.IO.File]::WriteAllText($buildPath, ($result.Output -join [Environment]::NewLine), (New-Object System.Text.UTF8Encoding($false)))
  if ($result.ExitCode -ne 0) {
    throw "Remote manifest preflight failed (exit $($result.ExitCode)); Cloud Build output retained at $buildPath and $diagnosticPath."
  }
  $build = Get-Content -LiteralPath $buildPath -Raw | ConvertFrom-Json
  Assert-RemoteManifestPreflightReceipt -Build $build -SourceRevision $SourceRevision `
    -ReleaseServiceAccount $releaseServiceAccount -ConfigDigest $ConfigDigest -ConfigSha $configSha
  Write-SafeJson -Path (Join-Path $artifactDir 'manifest-preflight-receipt.json') -Value ([ordered]@{
    kind = 'remote-manifest-preflight'; buildId = $build.id; status = $build.status
    sourceRevision = $SourceRevision; sourceRepository = $SourceRepositoryResource
    releaseConfigDigest = $ConfigDigest; configSha256 = "sha256:$configSha"
    buildReceiptSha256 = Get-Sha256Digest $buildPath; runtimeImagesPublished = 0
  })
}

function Assert-CurrentCloudBuildPublishedSource {
  param([string]$Commit, [string[]]$DeploymentPhases = @(), [switch]$InitialSigning)
  if ([IO.Path]::DirectorySeparatorChar -ne '/' -or $project -cne 'veyviz-staging' -or
      $region -cne 'asia-south1' -or $env:PROJECT_ID -cne 'veyviz-staging' -or
      $env:BUILD_ID -cnotmatch '^[a-f0-9-]{36}$') { throw 'Exact staging Cloud Build source boundary required.' }
  $metadata = Get-NativeValue -Stage 'SourceProvenance' -FilePath $gcloudCommand -Arguments @(
    'builds', 'describe', $env:BUILD_ID, '--project=veyviz-staging', '--region=asia-south1', '--format=json') | ConvertFrom-Json -DateKind String
  $repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
  $deploymentOnly = @($DeploymentPhases).Count -gt 0 -and
    @($DeploymentPhases | Where-Object { $_ -notin @('Foundation', 'Runtime') }).Count -eq 0
  $initialSigningOnly = $InitialSigning -and @($DeploymentPhases).Count -eq 1 -and $DeploymentPhases[0] -ceq 'Signing'
  $account = if ($deploymentOnly -or $initialSigningOnly) { 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com' }
    else { 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com' }
  $buildName = "projects/687844045024/locations/asia-south1/builds/$($env:BUILD_ID)"
  if ($metadata.id -cne $env:BUILD_ID -or $metadata.name -cne $buildName -or
      $metadata.status -cne 'WORKING' -or $metadata.serviceAccount -cne $account -or
      $metadata.source.connectedRepository.repository -cne $repository -or
      $metadata.source.connectedRepository.revision -cne $Commit) {
    throw 'Current Cloud Build published source, target, account or revision changed.'
  }
}
function Get-SourceProvenance {
  param([switch]$RequirePushed, [switch]$InitialSigning)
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
    if ([IO.Path]::DirectorySeparatorChar -eq '/' -and $env:BUILD_ID) {
      Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases $Phase -InitialSigning:$InitialSigning
    } else {
      Invoke-NativeCommand -Stage 'SourceProvenance' -FilePath 'git' -Arguments @(
        '-C', $repoRoot, 'fetch', '--quiet', '--prune', $DeclaredSourceRemote
      )
    }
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
  if ($preview -or $SigningContinuationPath -or $RuntimeIterationPath) { return } # Original RunId evidence stays immutable; continuation attempts retain their own manifests.
  # NO -ErrorAction SilentlyContinue on the traversal. Suppressing it meant an unreadable
  # artifact subdirectory produced a SHORTER list and no exception, so the wrapper below saw
  # success and wrote an incomplete artifact list as a completed manifest update - a manifest
  # that silently omits what it could not read is worse than one that failed, because nothing
  # downstream can tell the two apart. $artifactDir is created before Initialize-ReleaseRun
  # and this function returns early under -DryRun, so a missing directory is not the case
  # being suppressed here. An enumeration failure now reaches
  # Update-ReleaseRunManifestSafely on the failure path and is thrown normally on the success
  # path, exactly like a write failure.
  $artifactRecords = @(
    Get-ChildItem -LiteralPath $artifactDir -Recurse -File |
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
      externalEvidenceSelection = $script:retainedDerivedSelectionPin
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    })
}

# Updates the manifest WITHOUT being able to destroy a failure already in flight. Returns
# an empty string on success and the failure message otherwise; it never throws.
#
# This exists because of what PowerShell does, not because a wrapper looked tidy: the
# language specification says an exception thrown from a `finally` block REPLACES the one
# already being handled. The manifest update used to run in the phase loop's `finally`, so
# a failed Get-Sha256Digest or a locked artifact file would have thrown from there and
# destroyed the product failure - and, with it, any deferred admin-plane failure appended
# to it. The run would then have reported a manifest-write error as its only cause.
#
# Its own failure still has to reach the operator, because a run whose manifest was not
# updated has stale artifact digests. It is APPENDED LAST by the caller, after the product
# error and after the deferred one, and it never substitutes for either.
function Update-ReleaseRunManifestSafely {
  try {
    Update-ReleaseRunManifest
    return ''
  } catch {
    return $_.Exception.Message
  }
}

function Assert-OrchestratorOnlyResume {
  param($Existing, $CurrentSource, $CurrentConfig)

  if ($AllowOrchestratorOnlyResume -and $AllowInfrastructureOnlyResume) {
    throw 'Choose only one guarded Runtime resume mode.'
  }
  if (-not $AllowOrchestratorOnlyResume -and -not $AllowInfrastructureOnlyResume) {
    # ANY commit between phases trips this, including a docs-only one: the guard
    # compares the whole source commit and the whole release config digest, not
    # the subset a phase reads. That is deliberate - images are provenance-pinned
    # to a commit - but it costs a ~50 minute rebuild, so say what the ways out
    # are instead of only what went wrong.
    throw ('RunId resume refused because the source commit or the release configuration hashes ' +
      'changed since this RunId was created. ANY commit between phases does this, a docs-only ' +
      'commit included. Either re-run Builds under a NEW -RunId (full rebuild), or, if the only ' +
      'change is to this orchestrator script, re-run Runtime alone with ' +
      '-AllowOrchestratorOnlyResume; if the only change is to the Terraform/Helm inputs, add ' +
      '-AllowInfrastructureOnlyResume. Both are Runtime-only and refuse any other changed file.')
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
  # Prefix rules, used only by the infrastructure mode. The chart is hundreds of files, so it
  # cannot be an exact list, and default-deny still applies to everything not named here.
  $allowedChangePrefixes = @()
  if ($AllowInfrastructureOnlyResume) {
    $allowedChanges += @(
      $tfvarsRepoPath,
      $targetProfileRepoPath,
      'deploy/terraform/envs/prod/main.tf',
      'deploy/terraform/envs/prod/variables.tf',
      'deploy/terraform/modules/tenant-cell/main.tf',
      'deploy/terraform/modules/tenant-cell/variables.tf',
      'deploy/terraform/modules/gke-foundation/main.tf',
      'deploy/terraform/modules/gke-foundation/versions.tf',
      'tools/deploy/validate-veyviz-product-greenfield-config.mjs',
      'tools/deploy/validate-veyviz-product-greenfield-config.test.mjs',
      'tools/deploy/secret-security-boundaries.test.mjs',
      # A validator decides whether a run may proceed; it is not an input to what
      # gets deployed. The images and the chart are unchanged from what this run
      # already recorded, so allowing a validator fix here does not let a resume
      # deploy anything the manifest did not describe. Same precedent as
      # validate-veyviz-product-greenfield-config.mjs directly above.
      'tools/deploy/validate-helm-runtime-chart.mjs',
      'tools/deploy/helm-runtime-chart.test.mjs',
      # These renderers and focused tests are configuration/proof machinery, never container
      # image inputs. Runtime deploys the committed chart, then validates it with required
      # digests; the bundle parity gate independently proves deploy/k8s source and chart output
      # are byte-identical before Helm runs.
      'tools/deploy/render-greenfield-target-profile.mjs',
      'tools/deploy/render-greenfield-target-profile.test.mjs',
      'tools/deploy/render-helm-runtime-bundle.mjs',
      'tools/deploy/keycloak-private-admin-helm.test.mjs',
      'tools/deploy/device-identity-ca-ownership.test.mjs',
      'tools/deploy/detect-turn-tcp-ownership.mjs',
      'tools/deploy/machine-ingress-mode.test.mjs',
      'tools/deploy/machine-ingress-profile.test.mjs',
      'tools/deploy/verify-greenfield-dns-tls.mjs',
      'tools/deploy/verify-greenfield-dns-tls.test.mjs',
      # Non-executable handoff evidence and operator guidance may accompany the same reviewed
      # infrastructure commit without manufacturing a reason to rebuild application images.
      '.agents/skills/deploy-test/SKILL.md',
      'artifacts/staging-ingest-mtls/20260831-pre-fix-evidence.md',
      'docs/platform/multi-tenant-provisioning/delivery/07-product-media-flow-and-public-doors.md',
      # Same precedent again: a validator and its suite decide whether a run may proceed, they
      # are not inputs to what gets deployed. package.json is here for the same reason and no
      # other -- the Runtime phase invokes node, helm, terraform and gcloud directly and never
      # runs a pnpm script, so its contents cannot reach the cluster.
      'tools/deploy/validate-mongodb-authority.mjs',
      'tools/deploy/mongodb-authority-count.test.mjs',
      'package.json'
    )
    # The Helm chart is a RUNTIME INPUT, in exactly the category this mode already admits for
    # Terraform -- it is rendered from the working tree at Runtime, it is not a Builds output,
    # and the refusal message above has always told operators that "Terraform/Helm inputs" are
    # what this switch is for. The allowlist simply never matched that promise, so a chart
    # repair between Builds and Runtime forced a ~2 hour rebuild of images that were already
    # built and signed. Two facts make it safe, and both are pinned by tests:
    #   - the generated image overlay is the LAST --values on every upgrade, so no chart or
    #     profile edit can change which digests are deployed; and
    #   - Runtime re-runs validate-helm-runtime-chart.mjs with --reject-placeholders and
    #     --require-digests against the CURRENT chart, so the repaired chart is validated by
    #     this run rather than trusted from the earlier one.
    # The divergence is recorded, not hidden: the run manifest keeps the image source commit in
    # `source` and this executor's commit in `executor`.
    $allowedChangePrefixes += 'deploy/helm/veyviz-hub/'
    $allowedChangePrefixes += 'deploy/k8s/'
  }
  $changedPaths = @(
    & git -C $repoRoot diff --name-only "$($Existing.source.commit)..$($CurrentSource.commit)" --
  )
  if ($LASTEXITCODE -ne 0) {
    throw 'Orchestrator-only resume could not compare source commits.'
  }
  $unexpectedChanges = @($changedPaths | Where-Object {
      $changedPath = $_
      $changedPath -and $changedPath -notin $allowedChanges -and
      -not @($allowedChangePrefixes | Where-Object { $changedPath.StartsWith($_, [System.StringComparison]::Ordinal) }).Count
    })
  if ($unexpectedChanges.Count -gt 0) {
    throw "Orchestrator-only resume found non-orchestrator source changes: $($unexpectedChanges -join ', ')."
  }

  $orchestratorPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
  $excludedReleaseInputs = @($orchestratorPath)
  if ($AllowInfrastructureOnlyResume) {
    $excludedReleaseInputs += @(
      $tfvarsRepoPath,
      $targetProfileRepoPath,
      'tools/deploy/render-greenfield-target-profile.mjs'
    )
  }
  # Declarative inputs this mode is allowed to repair are excluded from the digest comparison,
  # or the comparison would refuse the very change the mode exists to permit. Everything else in
  # the release config is still compared file by file.
  $repairableReleaseInputPrefixes = if ($AllowInfrastructureOnlyResume) {
    @('deploy/terraform/', 'deploy/helm/veyviz-hub/')
  } else {
    @()
  }
  $isComparedReleaseInput = {
    param($entry)
    $entryPath = [string]$entry.path
    $entryPath -notin $excludedReleaseInputs -and
    -not @($repairableReleaseInputPrefixes | Where-Object {
        $entryPath.StartsWith($_, [System.StringComparison]::Ordinal)
      }).Count
  }
  $existingFiles = @($Existing.config.files.GetEnumerator() | Where-Object { & $isComparedReleaseInput $_ })
  $currentFiles = @($CurrentConfig.files.GetEnumerator() | Where-Object { & $isComparedReleaseInput $_ })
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
  param([switch]$InitialSigning)
  $currentSource = Get-SourceProvenance
  $currentConfig = Get-ReleaseConfigSnapshot
  $script:sourceProvenance = $currentSource
  $script:executorProvenance = $currentSource
  $script:releaseConfigSnapshot = $currentConfig
  if ($preview) { return }
  if (Test-Path -LiteralPath $runManifestPath) {
    if ($InitialSigning) { throw 'Initial signing requires a fresh RunId; reconcile existing submissions through the existing continuation path.' }
    $existing = Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json
    Restore-RetainedDerivedSelection -Existing $existing
    if ($RuntimeIterationPath) {
      Assert-UnsignedRuntimeResume -Existing $existing -CurrentSource $currentSource -CurrentConfig $currentConfig
      Start-UnsignedRuntimeAttempt
      $script:sourceProvenance = $existing.source
      $script:releaseConfigSnapshot = $existing.config
      return
    }
    if ($SigningContinuationPath) {
      Assert-SigningContinuationResume -Existing $existing -CurrentSource $currentSource -CurrentConfig $currentConfig
      $script:sourceProvenance = $existing.source
      $script:releaseConfigSnapshot = $existing.config
      return
    }
    if ($existing.source.commit -ne $currentSource.commit -or
        $existing.config.digest -ne $currentConfig.digest) {
      Assert-OrchestratorOnlyResume -Existing $existing -CurrentSource $currentSource -CurrentConfig $currentConfig
      $script:sourceProvenance = $existing.source
      $script:releaseConfigSnapshot = $existing.config
    }
  }
  if ($RuntimeIterationPath) { throw 'Unsigned iteration requires original existing RunId evidence.' }
  if ($SigningContinuationPath) { throw 'Signing continuation requires the original existing RunId evidence.' }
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

function Get-DeployedOperatorAssertionKid {
  # The rotation overrides are RUN-SCOPED, so the kid step 3 sets is not remembered by any
  # tracked file. Without this, the next Runtime run that omits -OperatorAssertionActiveKid
  # renders the values-file default again and the gateway goes back to signing the RETIRED
  # kid -- after step 4 has already deleted it from the ring. Every operator approval then
  # fails closed, from a run whose only sin was not repeating a flag.
  #
  # So the last deployed kid is STICKY: read it back off the release and carry it forward
  # unless this run names a different one. `helm get values` returns the user-supplied
  # stack, which always includes values.yaml (passed as -f), so on a cell that has never
  # rotated this reads back the chart default and carries it forward unchanged -- the
  # render is identical and no ordinary deploy behaves differently.
  #
  # Declared ceiling, and it is WIDER than "cells that have rotated". Because values.yaml is
  # passed as -f, its kid is user-supplied config on EVERY release, so this read returns a
  # value on any cell that has ever been deployed -- and a carried-forward --set-string
  # outranks every -f. Counterexample, on a cell that has never rotated: deploy once with the
  # committed default `primary`; change that default in a values file and commit; the next
  # Runtime run reads back `primary`, re-asserts it over the new -f value, and the committed
  # change never reaches the signer. So the committed kid is honoured on a FIRST install and
  # shadowed on every upgrade thereafter, rotated or not; -OperatorAssertionActiveKid is the
  # only way to move it. Deliberate for the rotation case -- changing the signing kid IS a
  # rotation and is not safe to do implicitly -- but it is not confined to that case, and the
  # install/upgrade split is not covered by any test.
  #
  # The revision is chosen by `Select-LastDeployedRevision`, NOT by letting `helm get
  # values` default to the newest one. Helm writes a failed upgrade as a revision before it
  # attempts a rollback, so the newest revision can carry a kid the pods never took -- see
  # that function for the counterexample and why it costs an outage.
  #
  # The rehearsal has to be command-plan-equivalent to the run it rehearses. Returning ''
  # here dropped a --set-string that -Execute adds, and it is not a cosmetic one: a
  # --set-string outranks every -f value file, which is the precedence the plan exists to
  # show. The two reads this stands in for are planned by the CALLER, because this
  # function's output is captured and anything written here would be captured with it.
  if ($preview) { return '<carried-forward-from-release>' }

  # Everything except the call to helm itself lives in `Resolve-DeployedOperatorAssertionKid`
  # in the dot-sourced helper, so the composition is behaviour-tested against a fake helm.
  # What is left here is only the impure part: run the argument vector the plan named, and
  # report its exit code and stdout. Keep it that way -- logic added here is logic no gate
  # can see, which is exactly how the sticky kid shipped untested twice.
  #
  # Declared: stderr is suppressed on BOTH reads, where it used to be suppressed only on the
  # history one. `helm history` on a first install legitimately writes "release: not found",
  # so that noise is unwanted; the cost is that a `helm get values` failure now surfaces as
  # this script's own message with helm's explanation dropped. Exit codes still separate the
  # two cases, and neither read is one an operator drives directly.
  return Resolve-DeployedOperatorAssertionKid -Release $release -Namespace $namespace -InvokeHelm {
    param($helmArguments)
    $previousErrorActionPreference = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $raw = & helm @helmArguments 2>$null
      $exitCode = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = $previousErrorActionPreference
    }
    return [pscustomobject]@{
      ExitCode = $exitCode
      Output = ($raw -join [Environment]::NewLine)
    }
  }
}

# `helm status deployed` is necessary and was never sufficient. The tailscale-operator
# release sat at `deployed` for 27 hours with its only workload in CrashLoopBackOff,
# because `--wait` is point-in-time and the upstream chart declares no readiness probe.
# So this asserts BOTH: the release converged, and its workloads were still alive a
# measured observation window later.
#
# Parameterised over the release rather than closing over the product one, so the
# tailscale release gets the same two guards instead of a second copy of them.
function Assert-HelmReleaseHealthy {
  param(
    [Parameter(Mandatory = $true)][string]$Release,
    [Parameter(Mandatory = $true)][string]$Namespace,
    [Parameter(Mandatory = $true)][string]$StatusPath,
    [Parameter(Mandatory = $true)][string]$WorkloadsPath,
    [switch]$DeferFailure
  )

  # No --observation-seconds: the checker's measured default is the whole gate, and
  # passing a shorter one here is the cheapest way to make it cosmetic.
  $workloadArguments = @(
    (Join-Path $repoRoot 'tools\deploy\assert-release-workloads-live.mjs'),
    '--namespace', $Namespace, '--release', $Release, '--out', $WorkloadsPath
  )

  if ($preview) {
    Write-PlannedCommand -Stage 'Runtime' -FilePath 'helm' -Arguments @(
      'status', $Release, '--namespace', $Namespace, '--output', 'json'
    )
    Write-Output "[DRY-RUN][Runtime] write redacted Helm convergence status to $StatusPath"
    Write-PlannedCommand -Stage 'Runtime' -FilePath 'node' -Arguments $workloadArguments
    return
  }

  $rawStatus = Get-NativeValue -Stage 'Runtime' -FilePath 'helm' -Arguments @(
    'status', $Release, '--namespace', $Namespace, '--output', 'json'
  )
  $statusDocument = $rawStatus | ConvertFrom-Json
  $status = ([string]$statusDocument.info.status).ToLowerInvariant()
  $statusRelease = [string]$statusDocument.name
  $statusNamespace = [string]$statusDocument.namespace
  if ($statusRelease -ne $Release -or $statusNamespace -ne $Namespace) {
    throw 'Runtime Helm status returned an unexpected release or namespace.'
  }

  # Retain only convergence metadata. Raw Helm status can include notes,
  # rendered manifests, hooks, and values that do not belong in evidence.
  Write-SafeJson -Path $StatusPath -Value ([ordered]@{
      schemaVersion = 1; runId = $RunId
      sourceCommit = $script:sourceProvenance.commit
      configDigest = $script:releaseConfigSnapshot.digest
      command = @('helm', 'status', $Release, '--namespace', $Namespace, '--output', 'json')
      release = $statusRelease; namespace = $statusNamespace
      revision = [int]$statusDocument.version; status = $status
      complete = $status -eq 'deployed'
      observedAt = (Get-Date).ToUniversalTime().ToString('o')
    })

  $failures = @()
  if ($status -ne 'deployed') {
    $failures += "Runtime Helm release '$Release' in namespace '$Namespace' did not converge to deployed; observed $status."
  }

  # Run the workload check even when the status is already bad: a rolled-back or failed
  # release is exactly when an operator needs to know WHICH workload is dead, and the
  # report is written before the checker sets its exit code.
  try {
    Invoke-NativeCommand -Stage 'Runtime' -FilePath 'node' -Arguments $workloadArguments
  } catch {
    $detail = $_.Exception.Message
    if (Test-Path -LiteralPath $WorkloadsPath) {
      try {
        $report = (Get-Content -LiteralPath $WorkloadsPath -Raw) | ConvertFrom-Json
        $lines = @($report.violations | ForEach-Object {
            $where = @($_.subject, $(if ($_.container) { "container $($_.container)" })) |
              Where-Object { $_ }
            "  [$($_.rule)] $($where -join ' '): $($_.detail) (sample $($_.sample))"
          })
        if ($lines.Count -gt 0) { $detail = $lines -join [Environment]::NewLine }
      } catch {
        # Keep the runner's own message. A malformed report is not worth a second throw
        # that would bury the failure it was trying to explain.
      }
    }
    # Deliberately not "reports deployed but ...": this runs even when the status is bad,
    # and a message that asserts a status it did not read is the kind of thing an operator
    # chases for an hour.
    $failures += ("Runtime Helm release '$Release' in namespace '$Namespace' has workloads that are not live:" +
      [Environment]::NewLine + $detail)
  }

  if ($failures.Count -eq 0) { return }
  $message = $failures -join [Environment]::NewLine
  if ($DeferFailure) {
    Write-Warning $message
    $script:deferredRuntimeFailures += $message
    return
  }
  throw $message
}

function Assert-Tool {
  param([string]$Name)
  if (-not $preview -and -not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command is unavailable: $Name"
  }
}

# T4-11 follow-up. Both upgrades pass `--rollback-on-failure`, which helm 4 introduced.
# `--atomic` was its helm 3 spelling and still works on helm 4 as a hidden deprecated alias,
# so moving to the new spelling traded a flag that worked on BOTH majors for one that works on
# helm 4 only - and nothing in this repo pins the helm version: there is no setup-helm step in
# any workflow and no version check anywhere in this script. On a helm 3 host that meant
# "unknown flag: --rollback-on-failure" roughly forty minutes into a run, after Builds, at the
# first upgrade. Read the version here instead, and say so in a sentence an operator can act on.
function Assert-HelmMajorVersion {
  param([int]$Minimum = 4)
  if ($preview) { return }

  $raw = (& helm version --template '{{.Version}}' 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $raw) {
    throw "Could not read the helm version: 'helm version --template' returned '$raw'. This deploy needs helm $Minimum or newer."
  }
  if ($raw -notmatch '^v?(\d+)\.') {
    throw "Could not parse the helm version from '$raw'. This deploy needs helm $Minimum or newer."
  }

  $major = [int]$Matches[1]
  if ($major -lt $Minimum) {
    throw "helm $raw is too old for this deploy. Both Helm upgrades pass --rollback-on-failure, which helm $Minimum introduced; helm $major would abort with 'unknown flag' at the first upgrade, after the build phase has already run. Install helm $Minimum or newer."
  }
}

function Assert-Artifact {
  param([string]$Path, [string]$Description)
  if ($preview -or (Test-Path -LiteralPath $Path -PathType Leaf)) { return }

  # Every phase writes its evidence into artifacts/deploy/<target>/<RunId>/, so a
  # missing artifact almost always means Runtime was given a DIFFERENT -RunId than
  # Builds, not that Builds never ran. The old message said "re-run the
  # prerequisite phase", which sends an operator into a ~50 minute rebuild they do
  # not need. Naming the RunIds that already hold the file turns that into a
  # copy-paste.
  $fileName = Split-Path -Leaf $Path
  $runsRoot = Split-Path -Parent $artifactDir
  $candidates = @(
    Get-ChildItem -LiteralPath $runsRoot -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName $fileName) -PathType Leaf } |
      Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 5 -ExpandProperty Name
  )
  $hint = if ($candidates.Count -gt 0) {
    "Runs of this target that DO have $($fileName): $($candidates -join ', '). " +
    "Re-run this phase with -RunId <one of those> to reuse it. This run used -RunId $RunId."
  } else {
    "No run of this target has produced $fileName yet, so the phase that writes it " +
    "has not completed for $($project). Run that phase with -RunId $RunId first."
  }
  throw "Missing $Description at $Path. $hint"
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
  $repoPrefix = $repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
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

# Two questions, two scopes, and only one of them is conditional.
#
# The fixed-four-IP INVENTORY rules only make sense where the tfvars select that profile.
# Cluster DESTRUCTION does not: no phase, in any environment, may emit an approval digest
# for a plan that destroys the GKE cluster. So every non-bootstrap plan now runs the
# validator and only the breadth of the rule set changes.
#
#   full           - fixed-four-ip tfvars profile. Inventory plus cluster safety. The
#                    validator reads which of the four addresses this stage builds out of
#                    the plan's own variables block, so the Foundation plan
#                    (create_global_edge=false, three addresses by construction) is now
#                    covered instead of skipped. That skip was the gap: Foundation is the
#                    plan that would replace the cluster.
#   cluster-safety - every other environment, production included. Plan integrity and the
#                    cluster-destruction refusal only.
#   none           - BootstrapState plans, which create the state bucket and contain no
#                    cluster and no addresses at all.
function Get-FixedFourIpPlanGateScope {
  param(
    [switch]$BootstrapState
  )
  if ($BootstrapState) { return 'none' }
  if (-not (Test-Path -LiteralPath $tfvarsPath -PathType Leaf)) { return 'cluster-safety' }
  # Set-StrictMode makes a missing property throw, and production omits this key entirely.
  $planTfvars = Get-Content -LiteralPath $tfvarsPath -Raw | ConvertFrom-Json
  $networkProfileProperty = $planTfvars.PSObject.Properties['network_profile']
  if (-not $networkProfileProperty) { return 'cluster-safety' }
  if ([string]$networkProfileProperty.Value -ne $fixedFourIpNetworkProfile) { return 'cluster-safety' }
  return 'full'
}

function Get-FixedFourIpValidatorArguments {
  param(
    [string]$Scope,
    [string]$SavedPlanPath
  )
  $validatorArguments = @($fixedFourIpValidatorPath, '--chdir', $terraformDir)
  if ($Scope -eq 'cluster-safety') { $validatorArguments += '--cluster-safety-only' }
  $validatorArguments += $SavedPlanPath
  return , $validatorArguments
}

function Invoke-TerraformPlanGate {
  param(
    [string]$Stage,
    [bool]$CreateGlobalEdge,
    [bool]$PublishMongoServiceUris,
    [string]$PlanEvidencePath,
    [string]$PlanMetadataPath,
    [object]$PrivateConfig,
    [switch]$BootstrapState,
    # Read create_global_edge off the Terraform state instead of taking $CreateGlobalEdge.
    # See foundation-edge-selection.ps1: a phase that forces `false` on a cell that already
    # has an edge plans the destruction of the whole public front door.
    [switch]$CreateGlobalEdgeFromState
  )
  $planFileName = "$($Stage.ToLowerInvariant()).tfplan"
  $savedPlanPath = Join-Path $planStoreRoot $planFileName
  $edgeValue = if ($CreateGlobalEdgeFromState) {
    $GlobalEdgeFromStatePlaceholder
  } else {
    $CreateGlobalEdge.ToString().ToLowerInvariant()
  }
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
        if ($CreateGlobalEdgeFromState) {
          Write-PlannedCommand -Stage $Stage -FilePath 'terraform' -Arguments (
            Get-GlobalEdgeStateListArguments -TerraformDir $terraformDir
          )
        }
        Write-PlannedCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'plan', "-var-file=$tfvarsPath",
          "-var=create_global_edge=$edgeValue", '-input=false', '-no-color',
          "-var=mongodb_authority_publish_service_uris=$mongoPublishValue",
          '-lock-timeout=5m', '-out=<private-saved-plan>'
        )
      }
      $previewGateScope = Get-FixedFourIpPlanGateScope -BootstrapState:$BootstrapState
      if ($previewGateScope -ne 'none') {
        Write-PlannedCommand -Stage $Stage -FilePath 'node' -Arguments (
          Get-FixedFourIpValidatorArguments -Scope $previewGateScope -SavedPlanPath '<private-saved-plan>'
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
    if (-not $BootstrapState) {
      # `init` is hoisted out of $planAction on purpose, and it is not a tidy-up. The state
      # has to be READABLE before create_global_edge can be decided from it, and the
      # decision has to be made before the plan command is composed AND before the approval
      # metadata below records what was planned. Leaving it inside the scriptblock would
      # have meant either initialising twice or resolving in a child scope, where the
      # metadata would still have recorded the parameter rather than the resolved value --
      # an approval record that disagrees with the plan it approves.
      Invoke-NativeCommand -Stage $Stage -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'init', "-backend-config=$backendPath", '-reconfigure',
        '-input=false', '-no-color'
      )
      if ($CreateGlobalEdgeFromState) {
        # Everything except the call to terraform itself lives in
        # `Resolve-FoundationCreateGlobalEdge` in the dot-sourced helper, so the composition
        # is behaviour-tested against a fake terraform. What is left here is only the impure
        # part: run the argument vector the helper named, report exit code and stdout. Keep
        # it that way -- logic added here is logic no gate can see.
        $CreateGlobalEdge = Resolve-FoundationCreateGlobalEdge -TerraformDir $terraformDir `
          -InvokeTerraform {
          param($terraformArguments)
          $previousErrorActionPreference = $ErrorActionPreference
          try {
            $ErrorActionPreference = 'Continue'
            $raw = & terraform @terraformArguments
            $exitCode = $LASTEXITCODE
          } finally {
            $ErrorActionPreference = $previousErrorActionPreference
          }
          return [pscustomobject]@{
            ExitCode = $exitCode
            Output = ($raw -join [Environment]::NewLine)
          }
        }
        $edgeValue = $CreateGlobalEdge.ToString().ToLowerInvariant()
        Write-Output "$Stage read create_global_edge=$edgeValue off the Terraform state."
      }
    }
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
    # Refuse to emit an approval digest for a plan that breaks the fixed-four-IP contract
    # or destroys the GKE cluster. This runs before Get-Sha256Digest on purpose: a plan
    # with no approval digest cannot be applied by ApplyApprovedPlan.
    $gateScope = Get-FixedFourIpPlanGateScope -BootstrapState:$BootstrapState
    if ($gateScope -ne 'none') {
      Invoke-NativeCommand -Stage $Stage -FilePath 'node' -Arguments (
        Get-FixedFourIpValidatorArguments -Scope $gateScope -SavedPlanPath $savedPlanPath
      )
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

function Read-DerivedSupportBaseline {
  if ((Get-SigningContinuationHash $DerivedSupportBaselinePath) -cne $DerivedSupportBaselineSha256) { throw 'Derived support baseline admission changed.' }
  $baseline = Get-Content -LiteralPath $DerivedSupportBaselinePath -Raw | ConvertFrom-Json
  if ($baseline.schema -ne 1 -or $baseline.rootReviewed -ne $true -or $baseline.project -cne $project -or $baseline.region -cne $region) { throw 'Derived support requires explicit reviewed baseline target.' }
  foreach ($pin in @($baseline.firstPartyBuild,$baseline.externalBuild,$baseline.externalEvidence,$baseline.originalManifest)) {
    if ($pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Derived support original input pin mismatch.' }
  }
  foreach ($destination in @($firstPartyBuildPath,$externalBuildPath,$externalEvidencePath,$signingManifestPath,(Join-Path $artifactDir 'cloudbuild-tailscale-derived.json'))) {
    if (Test-Path -LiteralPath $destination) { throw 'Derived support requires a new immutable run artifact prefix.' }
  }
  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),'--check-baseline',$DerivedSupportBaselinePath
  )
  return $baseline
}

function Assert-RetainedDerivedSupport {
  if ((Get-SigningContinuationHash $RetainedDerivedSupportPath) -cne $RetainedDerivedSupportSha256) { throw 'Retained derived support admission changed.' }
  $retained = Get-Content -LiteralPath $RetainedDerivedSupportPath -Raw | ConvertFrom-Json
  if ($retained.project -cne $project -or $retained.region -cne $region -or $retained.registry -cne $registry) { throw 'Retained derived support target mismatch.' }
  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),'--check-retained',$RetainedDerivedSupportPath
  )
}

function Save-RetainedDerivedSelection {
  if ($preview) { return }
  if (Test-Path -LiteralPath $retainedDerivedSelectionPath) { throw 'Retained derived selection requires a new immutable RunId.' }
  $pin = { param($Path) [ordered]@{ path = $Path; sha256 = Get-SigningContinuationHash $Path } }
  Write-SafeJson -Path $retainedDerivedSelectionPath -Value ([ordered]@{
    schema = 1; runId = $RunId; project = $project; region = $region; registry = $registry
    sourceRevision = $script:sourceProvenance.commit; releaseConfigDigest = $script:releaseConfigSnapshot.digest
    packet = & $pin $RetainedDerivedSupportPath
    firstPartyBuild = & $pin $firstPartyBuildPath; externalBuild = & $pin $externalBuildPath
    mirroredEvidence = & $pin (Join-Path $artifactDir 'external-image-evidence.json'); effectiveEvidence = & $pin $externalEvidencePath
  })
  $script:retainedDerivedSelectionPin = [ordered]@{ path = 'external-image-evidence-selection.json'; sha256 = Get-Sha256Digest $retainedDerivedSelectionPath }
  Update-ReleaseRunManifest
}

function Restore-RetainedDerivedSelection {
  param($Existing)
  if ($preview) { return }
  $selectionArtifactDir = $artifactDir
  $selectionPath = $retainedDerivedSelectionPath
  if ($SkipImageSigning -and $RuntimeIterationPath) {
    $admission = Read-RuntimeIteration
    $selectionArtifactDir = Split-Path -Parent $admission.originalRun.path
    if ([IO.Path]::GetFileName($admission.originalRun.path) -cne 'release-run.json' -or
        (Split-Path -Leaf $selectionArtifactDir) -cne $RunId -or
        (Split-Path -Leaf (Split-Path -Parent $selectionArtifactDir)) -cne "$project-greenfield" -or
        (Get-SigningContinuationHash $runManifestPath) -cne $admission.originalRun.sha256) {
      throw 'Unsigned retained selection original RunId custody changed.'
    }
    # Original native paths remain unchanged; current-executor outputs stay in its fresh attempt.
    $selectionPath = Join-Path $selectionArtifactDir 'external-image-evidence-selection.json'
  }
  $anchor = $Existing.PSObject.Properties['externalEvidenceSelection']
  $script:retainedDerivedSelectionPin = if ($anchor) { $anchor.Value } else { $null }
  if ($script:retainedDerivedSelectionPin -and $script:retainedDerivedSelectionPin.path -ceq 'initial-signing-inputs/initial-signing-selection.json') {
    Restore-InitialSigningOriginsSelection -Existing $Existing
    return
  }
  $record = @($Existing.artifacts | Where-Object { $_.path -ceq 'external-image-evidence-selection.json' })
  if (-not (Test-Path -LiteralPath $selectionPath)) { if ($record.Count -or $script:retainedDerivedSelectionPin) { throw 'Retained derived selection is missing.' }; return }
  if (($SkipImageSigning -and -not $RuntimeIterationPath) -or -not $script:retainedDerivedSelectionPin -or $script:retainedDerivedSelectionPin.path -cne 'external-image-evidence-selection.json' -or
      $record.Count -ne 1 -or $record[0].sha256 -cne $script:retainedDerivedSelectionPin.sha256 -or
      (Get-Sha256Digest $selectionPath) -cne $script:retainedDerivedSelectionPin.sha256) { throw 'Retained derived selection custody changed or signing skipped.' }
  $selection = Get-Content -LiteralPath $selectionPath -Raw | ConvertFrom-Json
  if ($selection.runId -cne $RunId -or $selection.project -cne $project -or $selection.region -cne $region -or $selection.registry -cne $registry -or
      $selection.sourceRevision -cne $Existing.source.commit -or $selection.releaseConfigDigest -cne $Existing.config.digest -or
      $selection.firstPartyBuild.path -cne (Join-Path $selectionArtifactDir 'cloudbuild-first-party.json') -or $selection.externalBuild.path -cne (Join-Path $selectionArtifactDir 'cloudbuild-external.json') -or
      $selection.mirroredEvidence.path -cne (Join-Path $selectionArtifactDir 'external-image-evidence.json') -or $selection.effectiveEvidence.path -cne (Join-Path $selectionArtifactDir 'external-image-evidence-derived.json')) { throw 'Retained derived selection RunId/input binding mismatch.' }
  if ($RetainedDerivedSupportPath -and ($selection.packet.path -cne $RetainedDerivedSupportPath -or $selection.packet.sha256 -cne $RetainedDerivedSupportSha256)) { throw 'Retained derived packet changed across phases.' }
  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),'--check-selection',$selectionPath
  )
  $script:externalEvidencePath = $selection.effectiveEvidence.path
}

function Restore-InitialSigningOriginsSelection {
  param($Existing)
  $selectionPath = Join-Path $artifactDir $initialSigningSelectionRelativePath
  $records = @($Existing.artifacts | Where-Object { $_.path -ceq $initialSigningSelectionRelativePath })
  if ($SkipImageSigning -or $RuntimeIterationPath -or $records.Count -ne 1 -or
      $records[0].sha256 -cne $script:retainedDerivedSelectionPin.sha256 -or
      (Get-Sha256Digest $selectionPath) -cne $script:retainedDerivedSelectionPin.sha256) {
    throw 'Initial signing selection custody changed or signing was bypassed.'
  }
  $selection = Get-Content -LiteralPath $selectionPath -Raw | ConvertFrom-Json
  if ($selection.kind -cne 'initial-signing-origins-v1' -or $selection.runId -cne $RunId -or
      $selection.project -cne $project -or $selection.region -cne $region -or $selection.registry -cne $registry -or
      $selection.sourceRevision -cne $Existing.source.commit -or $selection.releaseConfigDigest -cne $Existing.config.digest) {
    throw 'Initial signing selection RunId, target or executor binding changed.'
  }
  $directory = Join-Path $artifactDir 'initial-signing-inputs'
  foreach ($item in @(@('firstPartyBuild','cloudbuild-first-party.json'),@('externalBuild','cloudbuild-external.json'),@('mirroredEvidence','external-image-evidence.json'),@('effectiveEvidence','external-image-evidence-derived.json'))) {
    if ($selection.($item[0]).path -cne (Join-Path $directory $item[1])) { throw 'Initial signing selection input path changed.' }
  }
  Invoke-NativeCommand -Stage 'Signing' -FilePath 'node' -Arguments @(
    '--max-old-space-size=256',(Join-Path $repoRoot 'tools/deploy/merge-derived-support-evidence.mjs'),'--check-selection',$selectionPath)
  $script:firstPartyBuildPath = $selection.firstPartyBuild.path
  $script:externalBuildPath = $selection.externalBuild.path
  $script:externalEvidencePath = $selection.effectiveEvidence.path
  if ($selection.fallbackSourceRevision -cnotmatch '^[a-f0-9]{40}$') { throw 'Initial signing selection native fallback source is missing.' }
  $script:initialSigningFallbackSourceRevision = $selection.fallbackSourceRevision
}

function Initialize-InitialSigningOrigins {
  $directory = Join-Path $artifactDir 'initial-signing-inputs'
  $arguments = @('--max-old-space-size=256',(Join-Path $repoRoot 'tools/deploy/merge-derived-support-evidence.mjs'),
    '--initial-signing',$InitialSigningOriginsPath,'--executor-source',$script:sourceProvenance.commit,
    '--executor-config',$script:releaseConfigSnapshot.digest,'--out-dir',$directory)
  if ($preview) { Write-PlannedCommand -Stage 'Signing' -FilePath 'node' -Arguments $arguments; return }
  Assert-Artifact -Path $InitialSigningOriginsPath -Description 'initial signing native origin admission'
  if ((Get-SigningContinuationHash $InitialSigningOriginsPath) -cne $InitialSigningOriginsSha256) { throw 'Initial signing admission pin changed.' }
  if (Test-Path -LiteralPath $directory) { throw 'Initial signing inputs require a fresh immutable directory.' }
  $script:sourceProvenance = Get-SourceProvenance -RequirePushed -InitialSigning
  $script:executorProvenance = $script:sourceProvenance
  $result = Get-NativeValue -Stage 'Signing' -FilePath 'node' -Arguments $arguments | ConvertFrom-Json
  if ($result.selection -cne (Join-Path $directory 'initial-signing-selection.json')) { throw 'Initial signing validator returned an unexpected selection path.' }
  $script:retainedDerivedSelectionPin = [ordered]@{path=$initialSigningSelectionRelativePath;sha256=Get-Sha256Digest $result.selection}
  Update-ReleaseRunManifest
  $existing = Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json
  Restore-InitialSigningOriginsSelection -Existing $existing
}

function Get-ImageBuildSet {
  # Returns the plan object, or $null meaning "build everything the way this phase always has".
  # $null is the answer for -DryRun and for every read that cannot be completed, because the
  # full build is the correct behaviour and the narrow one is the optimisation.
  #
  # EVERY message here is Write-Host, not Write-Output, and that is load-bearing rather than
  # stylistic. Write-Output inside a function APPENDS to the function's return value, so the
  # preview message below became the returned object, `if ($imageBuildSet)` saw a non-empty
  # string, and a rehearsal planned a narrowed submission from a build set it had never
  # computed. Measured on the first dry run, not reasoned about.
  param([string]$SourceRevision)
  if (-not $IncrementalBuilds) { return $null }
  if ($preview) {
    Write-Host ('Builds would resolve the deployed image baseline from helm and compute an ' +
      'incremental build set; a rehearsal has no cluster to ask, so it plans the full submission.')
    return $null
  }

  # The resolver degrades to an empty baseline on every failure it HANDLES, but the reads
  # around it - helm missing from PATH, an unreadable kubeconfig - throw, and under
  # $ErrorActionPreference='Stop' an unhandled throw here aborts the deploy. That turns a pure
  # optimisation into a deploy-blocker, so the contract above is enforced rather than merely
  # described: anything unexpected costs the full build the operator would have got anyway.
  try {
    $baselineJson = Resolve-DeployedImageBaseline -Release $release -Namespace $namespace -InvokeHelm {
      param($helmArguments)
      $previousErrorActionPreference = $ErrorActionPreference
      try {
        $ErrorActionPreference = 'Continue'
        $raw = & helm @helmArguments 2>$null
        $exitCode = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $previousErrorActionPreference
      }
      return [pscustomobject]@{ ExitCode = $exitCode; Output = ($raw -join [Environment]::NewLine) }
    }
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($imageBaselinePath, $baselineJson, $encoding)
  } catch {
    Write-Host "Builds could not read the deployed image baseline, so it is building every image: $($_.Exception.Message)"
    return $null
  }

  Invoke-NativeCommand -Stage 'Builds' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\compute-image-build-set.mjs'),
    '--baseline', $imageBaselinePath, '--target', $SourceRevision,
    '--out', $imageBuildSetPath, '--verify-digests'
  )
  $plan = Get-Content -LiteralPath $imageBuildSetPath -Raw | ConvertFrom-Json
  Write-Host "Builds image set: $(@($plan.build).Count) to build, $(@($plan.reuse).Count) reused"
  foreach ($decision in @($plan.decisions)) {
    Write-Host ("  {0,-34} {1,-6} {2}" -f $decision.key, $decision.decision.ToUpperInvariant(), $decision.reason)
  }
  if ($plan.fullRebuild) {
    Write-Host "Builds is rebuilding every image: $($plan.reason)"
    return $null
  }
  return $plan
}

# Extracted continuation delta. No invocation occurs when this file is dot-sourced.
function Get-SigningContinuationHash {
  param([string]$Path)
  if ([IO.Path]::DirectorySeparatorChar -eq '/' -and $Path -cmatch '^[A-Za-z]:[\\/]') {
    $resolved = & node (Join-Path $repoRoot 'tools/deploy/cloud-runtime/resolve-historical-pin.mjs') --path $Path
    if ($LASTEXITCODE -ne 0) { throw 'Historical signing input transport refused.' }
    $Path = ($resolved -join '').Trim()
  }
  $stream = [IO.File]::OpenRead($Path)
  try { return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose() }
}
function ConvertTo-SigningContinuationCanonicalJson {
  param($Value)
  function ConvertTo-CanonicalValue {
    param($Item)
    if ($Item -is [array]) { return ,@(foreach ($entry in $Item) { ,(ConvertTo-CanonicalValue $entry) }) }
    if ($Item -is [Collections.IDictionary] -or $Item -is [pscustomobject]) {
      $ordered = [Collections.Generic.SortedDictionary[string,object]]::new([StringComparer]::Ordinal)
      $keys = if ($Item -is [Collections.IDictionary]) { @($Item.Keys) } else { @($Item.PSObject.Properties.Name) }
      foreach ($key in $keys) {
        $entry = if ($Item -is [Collections.IDictionary]) { $Item[$key] } else { $Item.PSObject.Properties[$key].Value }
        $ordered.Add($key, (ConvertTo-CanonicalValue $entry))
      }
      return ,$ordered
    }
    return ,$Item
  }
  return ConvertTo-Json -InputObject (ConvertTo-CanonicalValue $Value) -Compress -Depth 100
}
function Assert-ReviewedRuntimeCustody {
  if (-not $ReviewedRuntimeCustodyPath) { return }
  $arguments = @((Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs'),
    '--custody', $ReviewedRuntimeCustodyPath, '--sha256', $ReviewedRuntimeCustodySha256,
    '--run-id', $RunId, '--runtime-values', $RuntimeValuesPath)
  if ($PreserveAdminRuntime) { $arguments += '--preserve-admin' }
  # Admission runs even in preview: dry-run must not present a tampered chart as reviewed.
  $result = Invoke-NativeProcess -FilePath 'node' -Arguments $arguments
  if ($result.ExitCode -ne 0) { throw 'Reviewed runtime custody admission refused.' }
  return ($result.Output -join [Environment]::NewLine) | ConvertFrom-Json
}
function Read-PinnedRuntimeStageAdmission {
  $bytes = [IO.File]::ReadAllBytes($ReviewedRuntimeCustodyPath)
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try { $actual = [BitConverter]::ToString($algorithm.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() }
  finally { $algorithm.Dispose() }
  if ($actual -cne $ReviewedRuntimeCustodySha256) { throw 'Reviewed runtime custody bytes changed after admission.' }
  $custody = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
  $selected = $custody.PSObject.Properties['selectedImages']
  if ($selected -and $selected.Value) {
    $stage = $selected.Value.PSObject.Properties['runtimeStageAdmission']
    if ($stage) { return $stage.Value }
  }
  return $null
}
$script:runtimeSigningProofComplete = $false
$script:runtimeNativeOriginComplete = $false
$script:runtimeCurrentSigningProof = $null
$script:reviewedSelectedImageArguments = @()
$script:reviewedSelectedTailImageArguments = @()
$script:reviewedSelectionCheckArguments = @()
$script:reviewedSelectedImageReceiptPin = $null
function Assert-RuntimeControllerResourceAdmission {
  if ($env:ROOT_RUNTIME_RESOURCE_STOP_PATH -and (Test-Path -LiteralPath $env:ROOT_RUNTIME_RESOURCE_STOP_PATH)) {
    throw 'Runtime controller resource admission was withdrawn before Helm; transaction not started.'
  }
}

function Assert-HeldReportsRuntimeOperationBudget {
  param([ValidateSet('10m','30m')][string]$OrdinaryRuntimeHelmTimeout='30m', [string]$OrdinaryRuntimeDeadlineUtc='')
  if(-not $ReviewedRuntimeCustodyPath){
    if($OrdinaryRuntimeDeadlineUtc){
      $deadline=[DateTimeOffset]::ParseExact($OrdinaryRuntimeDeadlineUtc,@('yyyy-MM-ddTHH:mm:ssZ','yyyy-MM-ddTHH:mm:ss.fffZ'),[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal)
      $remaining=($deadline-[DateTimeOffset]::UtcNow).TotalSeconds
      if($deadline.Offset-ne[TimeSpan]::Zero-or$remaining-gt3600-or$remaining-lt1890-or$OrdinaryRuntimeHelmTimeout-cne'10m'-or$DisableAtomicRollback){throw 'Ordinary Runtime finite deadline or1890s reserve refused'}
    }
    return $OrdinaryRuntimeHelmTimeout
  }
  $bytes=[IO.File]::ReadAllBytes($ReviewedRuntimeCustodyPath)
  $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
  if($hash-cne$ReviewedRuntimeCustodySha256){throw 'Actual runtime custody changed before first effect'}
  $custody=[Text.Encoding]::UTF8.GetString($bytes)|ConvertFrom-Json -DateKind String
  $ordinaryBudget=$custody.selectedImages.PSObject.Properties['ordinaryComponentReuse']
  $hold=$custody.selectedImages.PSObject.Properties['reportsContainmentHold']
  $identityBudget=$custody.selectedImages.PSObject.Properties['identityComponentReuse']
  $homeBudget=$custody.selectedImages.PSObject.Properties['homeComponentReuse']
  $dashboardBudget=$custody.selectedImages.PSObject.Properties['dashboardRuntimeActivation']
  $applicationBudget=$custody.selectedImages.PSObject.Properties['currentApplicationImageReuse']
  if(@($homeBudget,$ordinaryBudget,$identityBudget,$hold,$dashboardBudget,$applicationBudget|Where-Object {$null-ne$_}).Count-gt1){throw 'Competing typed operation budgets refused'}
  $narrowBudget = ($null -ne $dashboardBudget) -or ($null -ne $applicationBudget)
  $budgetOwner=if($dashboardBudget){'dashboardRuntimeActivation'}elseif($applicationBudget){'currentApplicationImageReuse'}elseif($homeBudget){'homeComponentReuse'}elseif($identityBudget){'identityComponentReuse'}elseif($ordinaryBudget){'ordinaryComponentReuse'}else{'reportsContainmentHold'}
  if($dashboardBudget){$hold=$dashboardBudget}elseif($applicationBudget){$hold=$applicationBudget}elseif($homeBudget){$hold=$homeBudget}elseif($identityBudget){$hold=$identityBudget}elseif($ordinaryBudget){$hold=$ordinaryBudget}
  if(-not $hold){return '30m'}
  $budget=$hold.Value.operationBudget
  $budgetKind=if($identityBudget){'identity-runtime-operation-budget-v1'}else{'held-reports-initial-runtime-operation-budget-v2'}
  $expected=[ordered]@{kind=$budgetKind;rootReviewed=$true;helmTimeoutSeconds=600;rollbackTimeoutSeconds=600;readbackBudgetSeconds=600;closureReserveSeconds=90;maximumLeaseSeconds=3600}
  if($narrowBudget){
    $expected=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'narrow-runtime-operation-budget.json') -Raw|ConvertFrom-Json
    if($OrdinaryRuntimeHelmTimeout-cne'30m'){throw 'Narrow application/configuration Runtime requires canonical thirty-minute Helm timeout'}
  }
  $policy=[ordered]@{}
  foreach($property in $budget.PSObject.Properties){if($property.Name-notin@('attempt','executorCommit','issuedAtUtc','hardDeadlineUtc')){$policy[$property.Name]=$property.Value}}
  if((ConvertTo-SigningContinuationCanonicalJson $policy)-cne(ConvertTo-SigningContinuationCanonicalJson $expected)-or$DisableAtomicRollback){throw 'Held Reports exact upgrade rollback readback budget refused'}
  $pin=$custody.selectedImages.unsignedIteration
  $iterationBytes=[IO.File]::ReadAllBytes($pin.path)
  if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($iterationBytes)).ToLowerInvariant()-cne$pin.sha256){throw 'Held Reports operation iteration bytes changed'}
  $iteration=[Text.Encoding]::UTF8.GetString($iterationBytes)|ConvertFrom-Json -DateKind String
  if($budget.attempt-cnotmatch'^stg133-20261010-[a-f0-9-]{36}$'-or$budget.attempt-cne$iteration.attempt-or$budget.executorCommit-cnotmatch'^[a-f0-9]{40}$'-or$budget.executorCommit-cne$iteration.executorCommit-or$budget.executorCommit-cne$custody.selectedImages.sourceControl.executorCommit-or(ConvertTo-SigningContinuationCanonicalJson $budget)-cne(ConvertTo-SigningContinuationCanonicalJson $iteration.PSObject.Properties[$budgetOwner].Value.operationBudget)){throw 'Held Reports operation lease attempt or executor changed'}
  $issued=[DateTimeOffset]::Parse($budget.issuedAtUtc);$deadline=[DateTimeOffset]::Parse($budget.hardDeadlineUtc);$now=[DateTimeOffset]::UtcNow
  if($issued.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')-cne$budget.issuedAtUtc-or$deadline.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')-cne$budget.hardDeadlineUtc-or$issued-gt$now-or$deadline-le$now-or$deadline-le$issued-or($deadline-$issued).TotalSeconds-gt$expected.maximumLeaseSeconds){throw 'Held Reports finite operation lease invalid expired future or overlong'}
  $minimumReserve=$expected.helmTimeoutSeconds+$expected.rollbackTimeoutSeconds+$expected.readbackBudgetSeconds+$expected.closureReserveSeconds
  if(($deadline-$now).TotalSeconds-lt$minimumReserve){if($narrowBudget){throw 'Narrow Runtime actual remaining upgrade rollback readback closure reserve is insufficient'};throw 'Held Reports actual remaining operation budget is too short'}
  if($narrowBudget){return '30m'}
  return '10m'
}
$script:runtimeObserverStart = $null
function Start-ReviewedRuntimeObserver {
  if ($preview -or -not $ReviewedRuntimeCustodyPath) { return }
  $null = Assert-ReviewedRuntimeCustody
  $custody = Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json
  $observer = $custody.PSObject.Properties['externalCreationReceiptCollector']
  if (-not $observer -or -not $observer.Value.PSObject.Properties['lateStart']) { return }
  if ((-not $script:runtimeSigningProofComplete -and -not $script:runtimeNativeOriginComplete) -or $script:runtimeObserverStart) {
    throw 'Late runtime observer requires this invocation completed signing proof and one start.'
  }
  $result = Invoke-NativeProcess -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\assert-native-iam-creation-observer.mjs'), '--start',
    '--custody', $ReviewedRuntimeCustodyPath, '--sha256', $ReviewedRuntimeCustodySha256,
    '--runtime-config-digest', $script:releaseConfigSnapshot.digest, '--run-id', $RunId)
  if ($result.ExitCode -ne 0) { throw 'Canonical late runtime observer startup refused.' }
  $script:runtimeObserverStart = ($result.Output -join [Environment]::NewLine) | ConvertFrom-Json
}
function Assert-ReviewedRuntimeObserver {
  param([int]$MinimumWaitSeconds)
  if (-not $ReviewedRuntimeCustodyPath) { return }
  $null = Assert-ReviewedRuntimeCustody
  $custody = Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json
  if (-not $custody.PSObject.Properties['externalCreationReceiptCollector']) { return }
  $arguments = @(
    (Join-Path $repoRoot 'tools\deploy\assert-native-iam-creation-observer.mjs'),
    '--custody', $ReviewedRuntimeCustodyPath, '--sha256', $ReviewedRuntimeCustodySha256,
    '--minimum-wait-seconds', [string]$MinimumWaitSeconds)
  if ($custody.externalCreationReceiptCollector.PSObject.Properties['lateStart']) {
    if (-not $script:runtimeObserverStart) { throw 'Canonical late runtime observer was not started.' }
    $arguments += @('--descriptor', $script:runtimeObserverStart.descriptor.path,
      '--descriptor-sha256', $script:runtimeObserverStart.descriptor.sha256,
      '--runtime-config-digest', $script:releaseConfigSnapshot.digest)
  }
  Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments $arguments
}
function Write-SigningContinuationImmutable {
  param([string]$Path, $Document)
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Document | ConvertTo-Json -Depth 40) + "`n")
    $stream.Write($bytes, 0, $bytes.Length)
  } finally { $stream.Dispose() }
}
function Assert-ReviewedRuntimePrivateParent {
  param([string]$Directory)
  $directoryPath = [IO.Path]::GetFullPath($Directory)
  if ([IO.File]::GetAttributes($directoryPath) -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Reviewed Runtime private parent must not be a link.'
  }
  if ([IO.Path]::DirectorySeparatorChar -eq '\') {
    if ($directoryPath -cnotmatch '^C:\\secure\\') { throw 'Reviewed Runtime requires protected custody parent.' }
    return
  }
  $boundary = '/run/veyviz-private'
  if (-not $directoryPath.StartsWith($boundary + '/', [StringComparison]::Ordinal)) {
    throw 'Linux reviewed Runtime requires the private Cloud boundary.'
  }
  # Check every private ancestor, so a protected leaf cannot conceal an exposed parent.
  $current = $directoryPath
  while ($true) {
    if (([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) -or
        [int][IO.File]::GetUnixFileMode($current) -ne 448) {
      throw 'Linux reviewed Runtime private ancestor must be an unlinked mode-0700 directory.'
    }
    if ($current -ceq $boundary) { break }
    $current = [IO.Path]::GetDirectoryName($current)
  }
}
function Write-ReviewedRuntimeRenderArguments {
  param($Document)
  if ($preview) { return $null }
  $privateParent = Split-Path -Parent ([IO.Path]::GetFullPath($ReviewedRuntimeCustodyPath))
  Assert-ReviewedRuntimePrivateParent -Directory $privateParent
  $attempt = if ($RuntimeIterationPath) { (Read-RuntimeIteration).attempt } elseif ($SigningAttemptId) { $SigningAttemptId } else { $RunId }
  if ($attempt -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$' -or $attempt.Contains('..')) { throw 'Reviewed Runtime render arguments attempt invalid.' }
  $directory = Join-Path $privateParent "runtime-render-arguments-$attempt"
  if (Test-Path -LiteralPath $directory) { throw 'Reviewed Runtime render arguments attempt already consumed.' }
  New-Item -ItemType Directory -Path $directory | Out-Null
  $path = Join-Path $directory 'arguments.json'
  $expected = ($Document | ConvertTo-Json -Depth 40) + "`n"
  Write-SigningContinuationImmutable $path $Document
  $sha256 = Get-SigningContinuationHash $path
  $readback = [IO.File]::ReadAllText($path, [Text.UTF8Encoding]::new($false))
  if ($readback -cne $expected -or
    (Get-SigningContinuationHash $path) -cne $sha256) {
    throw 'Reviewed Runtime render arguments immediate readback changed.'
  }
  return [pscustomobject]@{path=$path;sha256=$sha256}
}
# Isolated functions for root integration into candidate07. Not a standalone deploy runner.
# Existing generic guards and authenticated Admission/Proof/readbacks stay in place.
function Get-ReviewedReleaseControlFiles {
  param($Selection, $Component)
  if (-not $Selection.reviewedSourceIntegration) { return $null }
  if ($Component -and (ConvertTo-SigningContinuationCanonicalJson $Component.reviewedSourceIntegration) -cne (ConvertTo-SigningContinuationCanonicalJson $Selection.reviewedSourceIntegration)) { throw 'Component reviewed source authority changed.' }
  $source = Invoke-NativeProcess -FilePath 'node' -Arguments @((Join-Path $repoRoot 'tools/deploy/release-source-inventory.mjs'),'--verify-custody',$repoRoot,$ReviewedRuntimeCustodyPath,$ReviewedRuntimeCustodySha256)
  if ($source.ExitCode -ne 0) { throw 'Exact shared source inventory refused.' }
  return @(($source.Output -join [Environment]::NewLine) | ConvertFrom-Json)
}

function Assert-ReportsComponentSourceResume {
  param($Component, $Control, $CurrentSource)
  $application = $Component.kind -ceq 'reports-application-component-reuse-v1'
  if (($Component.kind -cne 'reports-perl-security-component-reuse-v1' -and -not $application) -or $Component.rootReviewed -ne $true -or
      [DateTimeOffset]$Component.expiresAt -le [DateTimeOffset]::UtcNow -or
      $Component.baseSourceCommit -cne '400a92a6420b3aa30bbd863b5aca9210836048e7' -or
      (($application -and $Component.reportsSourceCommit -cnotmatch '^[a-f0-9]{40}$') -or (-not $application -and $Component.reportsSourceCommit -cne 'e5626dad2e816b6472c4824b217e11e905fed481')) -or
      $Component.executorCommit -cne $CurrentSource.commit -or $Control.imageSourceCommit -cne $Component.baseSourceCommit) {
    throw 'Reports component exact source binding refused.'
  }
  $helper = Join-Path $repoRoot 'tools/deploy/reports-component-reuse.mjs'
  if ((Get-SigningContinuationHash $helper) -cne $Component.helper.sha256 -or
      (Get-SigningContinuationHash $Component.sourceDeltaProof.path) -cne $Component.sourceDeltaProof.sha256) {
    throw 'Reports component source/helper proof pin changed.'
  }
  $sourceSelection = (Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json -DateKind String).selectedImages
  $shared = Get-ReviewedReleaseControlFiles $sourceSelection $Component
  # This recomputes the exact3-line Git delta and common input bytes; no SDK.
  & node '--max-old-space-size=128' $helper '--verify-source-proof' $repoRoot $Component.reportsSourceCommit $Component.sourceDeltaProof.path $Component.sourceDeltaProof.sha256
  if ($LASTEXITCODE -ne 0) { throw 'Reports component committed source byte proof refused.' }
  & git -C $repoRoot merge-base --is-ancestor $Component.reportsSourceCommit $CurrentSource.commit
  if ($LASTEXITCODE -ne 0) { throw 'Reports source must precede executor source.' }
  $allowed=@('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs','tools/deploy/reports-component-reuse.mjs','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs')
  if($Component.PSObject.Properties['runtimeStageAdmission']){$allowed+=@('tools/deploy/assert-release-workloads-live.mjs','tools/deploy/assert-release-workloads-live.test.mjs')}
  if ($shared) { $allowed=@($shared) }
  if ((ConvertTo-SigningContinuationCanonicalJson $Control.allowedFiles) -cne (ConvertTo-SigningContinuationCanonicalJson $allowed)) { throw 'Reports component exact executor allowlist changed.' }
  if ((ConvertTo-SigningContinuationCanonicalJson @($Control.fileHashes.PSObject.Properties.Name | Sort-Object)) -cne
      (ConvertTo-SigningContinuationCanonicalJson @($allowed | Sort-Object))) { throw 'Reports component exact executor hash inventory changed.' }
  $comparison = if($shared){$sourceSelection.reviewedSourceIntegration.sourceAnchor}else{$Component.reportsSourceCommit}
  $changed=@(& git -C $repoRoot diff --no-renames --name-only "$comparison..$($CurrentSource.commit)" --)
  if ($LASTEXITCODE -ne 0 -or @($changed|Where-Object {$_ -and $_ -cnotin $allowed}).Count) { throw 'Reports executor source changed outside exact seven control files.' }
  foreach($name in $allowed){if((Get-SigningContinuationHash (Join-Path $repoRoot $name))-cne $Control.fileHashes.$name){throw 'Reports executor file pin changed.'}}
}

function Assert-GatewayComponentSourceResume {
  param($Component, $Control, $CurrentSource)
  $sourceSelection = (Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json -DateKind String).selectedImages
  $shared = Get-ReviewedReleaseControlFiles $sourceSelection $Component
  $allowed=@('tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs','tools/deploy/gateway-component-reuse.mjs')
  if($Component.PSObject.Properties['operationsBootstrapAddition']){
    $addition=$Component.operationsBootstrapAddition
    $entry=[ordered]@{enabled=$true;enabledSiteIds=@('stg133-20261010-r01-a1','stg133-20261010-r01-a2');identityEnabled=$false;reportsEnabled=$true}
    if($addition.kind-cne 'gated-community-operations-bootstrap-addition-v1' -or $addition.rootReviewed-ne $true -or $addition.tenantId-cne 'gated-community' -or
        (ConvertTo-SigningContinuationCanonicalJson $addition.entry)-cne (ConvertTo-SigningContinuationCanonicalJson $entry) -or
        (Get-SigningContinuationHash $addition.preimageReview.path)-cne $addition.preimageReview.sha256){throw 'Gateway exact Operations bootstrap source addition changed.'}
    $allowed+=@('deploy/helm/veyviz-hub/templates/_helpers.tpl','deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs')
  }
  if($Component.PSObject.Properties['runtimeStageAdmission']){$allowed+=@('tools/deploy/assert-release-workloads-live.mjs','tools/deploy/assert-release-workloads-live.test.mjs')}
  if($shared){$allowed=@($shared)}
  if ($Component.kind -cne 'gateway-calibration-binary-component-reuse-v1' -or $Component.rootReviewed -ne $true -or
      [DateTimeOffset]$Component.expiresAt -le [DateTimeOffset]::UtcNow -or
      $Component.baseSourceCommit -cne 'ef87b5b428567576a12bf2cc51807150f53d01dc' -or
      $Component.gatewaySourceCommit -cnotmatch '^[a-f0-9]{40}$' -or
      $Component.executorCommit -cne $CurrentSource.commit -or $Control.executorCommit -cne $CurrentSource.commit -or
      $Control.imageSourceCommit -cne '400a92a6420b3aa30bbd863b5aca9210836048e7' -or
      (ConvertTo-SigningContinuationCanonicalJson $Component.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $Control) -or
      (ConvertTo-SigningContinuationCanonicalJson $Control.allowedFiles) -cne (ConvertTo-SigningContinuationCanonicalJson $allowed) -or
      (ConvertTo-SigningContinuationCanonicalJson @($Control.fileHashes.PSObject.Properties.Name | Sort-Object)) -cne
      (ConvertTo-SigningContinuationCanonicalJson @($allowed | Sort-Object))) { throw 'Gateway component exact source/control admission changed.' }
  foreach($name in $allowed){if((Get-SigningContinuationHash (Join-Path $repoRoot $name))-cne $Control.fileHashes.$name){throw 'Gateway executor file pin changed.'}}
  foreach($pin in @($Component.sourceDeltaProof,$Component.nativeBuild,$Component.mergeSelection,$Component.baselineObservation,$Component.independentClosure)) {
    if($pin.sha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path)-cne $pin.sha256){throw 'Gateway component source/native/baseline pin changed.'}
  }
  $native=Get-Content -LiteralPath $Component.nativeBuild.path -Raw | ConvertFrom-Json
  if($native.status -cne 'SUCCESS' -or $native.projectId -cne 'veyviz-staging' -or $native.id -cne $Component.buildId -or
      $native.source.connectedRepository.revision -cne $Component.gatewaySourceCommit -or
      $native.substitutions._SOURCE_REVISION -cne $Component.gatewaySourceCommit -or
      $native.substitutions._RELEASE_CONFIG_DIGEST -cne $Component.releaseConfigDigest -or
      $Component.releaseConfigDigest -cnotmatch '^sha256:[a-f0-9]{64}$' -or @($native.results.images).Count -ne 1 -or
      $native.results.images[0].name -cnotmatch '^asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:' -or
      $native.results.images[0].digest -cne $Component.digest -or $Component.digest -cnotmatch '^sha256:[a-f0-9]{64}$' -or
      $native.PSObject.Properties['imageOrigins'] -or $native.PSObject.Properties['evidenceType']) { throw 'Gateway exact native source, config, build or digest changed.' }
  & node '--max-old-space-size=128' (Join-Path $repoRoot 'tools/deploy/gateway-component-reuse.mjs') '--verify-source-proof' $repoRoot $Component.gatewaySourceCommit $Component.sourceDeltaProof.path $Component.sourceDeltaProof.sha256
  if($LASTEXITCODE -ne 0){throw 'Gateway exact committed binary-fix source proof refused.'}
  & git -C $repoRoot merge-base --is-ancestor $Component.gatewaySourceCommit $CurrentSource.commit
  if($LASTEXITCODE -ne 0){throw 'Gateway image source must precede the published executor.'}
  $comparison = if($shared){$sourceSelection.reviewedSourceIntegration.sourceAnchor}else{$Component.gatewaySourceCommit}
  $changed=@(& git -C $repoRoot diff --no-renames --name-only "$comparison..$($CurrentSource.commit)" --)
  if($LASTEXITCODE -ne 0 -or @($changed|Where-Object {$_ -and $_ -cnotin $allowed}).Count){throw 'Gateway executor changed outside exact four control files.'}
}

function Assert-ReportsComponentSigningBatch {
  param($Continuation, $Jobs)
  $component=$Continuation.reportsComponentReuse
  $batch=$component.signingBatch
  $helper=Join-Path $repoRoot 'tools/deploy/reports-component-reuse.mjs'
  if((Get-SigningContinuationHash $helper)-cne $component.helper.sha256){throw 'Component signing helper pin changed.'}
  # Re-derive accounting from exact original38/jobs30 and native30 receipt bytes.
  & node '--max-old-space-size=128' $helper '--verify-signing-batch' $component.signingInputs.path $component.signingInputs.sha256 $SigningContinuationPath $SigningContinuationSha256
  if($LASTEXITCODE-ne 0){throw 'Component signing actual receipt derivation refused.'}
  if($component.kind-cne 'reports-perl-security-component-reuse-v1' -or $component.rootReviewed-ne $true -or
      $batch.kind-cne 'reports-component-signing-batch-v1' -or $batch.coreAdmissionProofRequired-ne $true -or
      $batch.originalSubmittedCount-ne 30 -or $batch.retainedSuccessfulCount-ne 29 -or
      $batch.finalEffectiveProofCountRequired-ne 38 -or $batch.historicalAttemptCountAfterCompletion-ne 39 -or
      @($batch.originalUnsubmittedKeys).Count-ne 8 -or @($Continuation.retryBuildIds).Count-ne 0){throw 'Reports component exact signing accounting refused.'}
  if($batch.phase-ceq 'reports-replacement'){
    if(@($Continuation.newEligibleKeys).Count-ne 1 -or $Continuation.newEligibleKeys[0]-cne 'reports-service' -or $Continuation.submissionBudget-ne 1){throw 'Reports replacement requires budget1.'}
  }elseif($batch.phase-ceq 'remaining-eight'){
    if(@($Continuation.newEligibleKeys).Count-lt 1 -or @($Continuation.newEligibleKeys).Count-gt 2 -or
        @($Continuation.newEligibleKeys|Where-Object {$_ -cnotin $batch.originalUnsubmittedKeys}).Count){throw 'Remaining signing batch must be within exact8, at most2.'}
  }elseif($batch.phase-ceq 'runtime-complete'){
    if(@($Continuation.newEligibleKeys).Count -or $Continuation.submissionBudget-ne 0){throw 'Reports runtime requires zero submission budget.'}
  }else{throw 'Reports component signing phase refused.'}
  $keys=@($Continuation.newEligibleKeys)+@($Continuation.deferredKeys)
  if($keys.Count-ne 38 -or @($keys|Sort-Object -Unique).Count-ne 38 -or
      @($keys|Where-Object {$_ -cnotin $Continuation.effectiveRecords.key}).Count -or
      $Continuation.submissionBudget-ne @($Continuation.newEligibleKeys).Count){throw 'Reports component signing partition refused.'}
  if($null-ne $Jobs){foreach($key in $Continuation.newEligibleKeys){
    $record=@($Continuation.effectiveRecords|Where-Object key -CEQ $key)
    $same=@($Jobs|Where-Object {(ConvertTo-SigningContinuationCanonicalJson $_.record)-ceq(ConvertTo-SigningContinuationCanonicalJson $record[0])})
    if($record.Count-ne 1 -or $same.Count-gt 1){
      throw 'Component submission identity is ambiguous; reconcile its exact IDs, never resubmit.'
    }
    foreach($job in $same){Assert-SigningContinuationJob $Continuation $job}
    # A discovered exact job is read back by the existing controller. Its SUCCESS
    #satisfies proof, PENDING holds, FAILURE/EXPIRED cannot pass the no-retry guard.
  }}
}

function Read-SigningContinuation {
  param([string]$Path, [string]$Sha256)
  if ($Sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $Path) -cne $Sha256) { throw 'Signing continuation admission hash mismatch.' }
  $c = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  if ($c.schema -ne 1 -or $c.runId -cne $RunId -or $c.project -cne $project -or $c.region -cne $region) { throw 'Signing continuation target mismatch.' }
  foreach ($pin in @($c.original.run, $c.original.manifest, $c.validator, $c.currentSigningConfig, $c.currentSecurityPolicy) + @($c.replacements | ForEach-Object { $_.originEvidence })) {
    if (-not $pin.path -or $pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Signing continuation immutable input/validator proof missing or mismatched.' }
  }
  $original = Get-Content -LiteralPath $c.original.manifest.path -Raw | ConvertFrom-Json
  if (@($original.records).Count -ne 38 -or @($c.effectiveRecords).Count -ne 38 -or @($c.effectiveRecords.key | Sort-Object -Unique).Count -ne 38) { throw 'Signing continuation requires exactly 38 unique original/effective records.' }
  if (@($c.replacements | ForEach-Object { $_.key } | Sort-Object -Unique).Count -ne @($c.replacements).Count) { throw 'Duplicate signing replacement.' }
  foreach ($old in @($original.records)) {
    $effective = @($c.effectiveRecords | Where-Object { $_.key -ceq $old.key })
    $replacement = @($c.replacements | Where-Object { $_.key -ceq $old.key })
    if ($effective.Count -ne 1 -or $replacement.Count -gt 1) { throw 'Signing continuation record set mismatch.' }
    $oldJson = ConvertTo-SigningContinuationCanonicalJson $old
    if ($replacement.Count -eq 1) {
      if ((ConvertTo-SigningContinuationCanonicalJson $replacement[0].original) -cne $oldJson -or
          (ConvertTo-SigningContinuationCanonicalJson $replacement[0].effective) -cne (ConvertTo-SigningContinuationCanonicalJson $effective[0])) { throw 'Signing replacement does not bind original/effective record.' }
    } elseif ((ConvertTo-SigningContinuationCanonicalJson $effective[0]) -cne $oldJson) { throw 'Unapproved signing record replacement.' }
    if ($effective[0].imageRef -notmatch '@sha256:[a-f0-9]{64}$' -or -not $effective[0].originBuildId) { throw 'Signing requires immutable image and actual origin.' }
  }
  if (@($c.jobs | ForEach-Object { $_.id } | Sort-Object -Unique).Count -ne @($c.jobs).Count) { throw 'Duplicate signing Cloud Build id.' }
  $null = Assert-SigningContinuationBatch $c
  # Inventory includes submissions beyond the first historical failed readback.
  foreach ($file in @(Get-ChildItem -LiteralPath $c.original.submissionDirectory -Filter '*.submitted.json' -File)) {
    $submitted = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $match = @($c.jobs | Where-Object { $_.id -ceq $submitted.id })
    if (-not $submitted.id -or $match.Count -ne 1 -or $match[0].key -cne $file.Name.Replace('.submitted.json', '')) { throw 'Signing submitted-id inventory incomplete.' }
    if ([IO.Path]::GetFullPath($match[0].originalSubmitted.path) -cne $file.FullName -or
        (Get-SigningContinuationHash $file.FullName) -cne $match[0].originalSubmitted.sha256) { throw 'Signing original native submission bytes changed.' }
  }
  $oldRun = Get-Content -LiteralPath $c.original.run.path -Raw | ConvertFrom-Json
  if ($oldRun.runId -cne $RunId -or $oldRun.source.commit -cne $c.originalSourceCommit -or $oldRun.config.digest -cne $c.originalConfigDigest -or $oldRun.source.remoteUrl -cne $c.sourceUri -or $project -cne 'veyviz-staging') { throw 'Signing original sourceRunId binding mismatch.' }
  if ($c.currentSigningConfig.path -cne $signingCloudBuildConfigPath -or $c.serviceAccount -cne "projects/$project/serviceAccounts/$project-release-build@$project.iam.gserviceaccount.com" -or $c.kmsKey -notmatch "^gcpkms://projects/$([regex]::Escape($project))/locations/$([regex]::Escape($region))/keyRings/[^/]+/cryptoKeys/[^/]+$" -or $c.evidenceBucket -notmatch '^[a-z0-9][a-z0-9._-]+$') { throw 'Signing executor config/KMS/identity binding mismatch.' }
  foreach ($job in @($c.jobs)) { Assert-SigningContinuationJob $c $job }
  # This MUST be a real reviewed validator, not a synthetic receipt/status acceptance.
  # Admission checks origin evidence, exact signed config/steps, current vulnerability
  # policy compatibility/fresh security, KMS and authenticated generation/hash contract.
  if (-not $RuntimeRetainedClosurePath) {
    $admitted = & $c.validator.path -Mode Admission -Continuation $c
    if ($admitted -ne $true) { throw 'Signing authenticated validator admission refused.' }
  } # Typed Runtime38 performs the same current core Admission/Proof against pinned native captures before any effect.
  return $c
}
function Assert-SigningContinuationBatch {
  param($Continuation, $Jobs = $null)
  if ($Continuation.PSObject.Properties['reportsComponentReuse']) {
    Assert-ReportsComponentSigningBatch $Continuation $Jobs
    return
  }
  $deferred = $Continuation.PSObject.Properties['deferredKeys']
  $budget = $Continuation.PSObject.Properties['submissionBudget']
  if (-not $deferred -and -not $budget) { return }
  if (-not $deferred -or -not $budget -or $deferred.Value -isnot [array] -or
      ($budget.Value -isnot [int] -and $budget.Value -isnot [long]) -or $budget.Value -lt 0 -or $budget.Value -gt 2) { throw 'Signing selective batch requires explicit deferred keys and a submission budget of at most two.' }
  $eligible = @($Continuation.newEligibleKeys | ForEach-Object { $_ })
  $keys = @($eligible) + @($deferred.Value)
  $retryIds = @($Continuation.retryBuildIds | ForEach-Object { $_ })
  if (@($Continuation.effectiveRecords).Count -ne 38 -or $keys.Count -ne 38 -or
      @($keys | Where-Object { $_ -isnot [string] -or $_ -cnotin $Continuation.effectiveRecords.key }).Count -or
      @($keys | Sort-Object -Unique).Count -ne 38 -or $eligible.Count -gt $budget.Value -or
      $retryIds.Count -ne $eligible.Count -or @($retryIds | Sort-Object -Unique).Count -ne $retryIds.Count) { throw 'Signing selective batch must partition all38 effective keys and bind one prior ID per admitted retry within budget.' }
  if ($null -eq $Jobs) { return } # Original inventory stays38; bindings use recursive history before submit.
  foreach ($key in $eligible) {
    $record = @($Continuation.effectiveRecords | Where-Object key -CEQ $key)
    $prior = @($Jobs | Where-Object { $_.key -ceq $key -and $_.id -cin $retryIds })
    if ($record.Count -ne 1 -or $prior.Count -ne 1 -or
        (ConvertTo-SigningContinuationCanonicalJson $record[0]) -cne (ConvertTo-SigningContinuationCanonicalJson $prior[0].record)) { throw 'Signing selective retry must preserve the exact prior image/source/origin record.' }
    Assert-SigningContinuationJob $Continuation $prior[0]
  }
}
function Get-SigningContinuationRetiredSubmission {
  param($Continuation, $Job)
  $history = $Continuation.PSObject.Properties['retiredSubmissions']
  if (-not $history) { return $null }
  $matches = @($history.Value | Where-Object { $_.id -ceq $Job.id })
  if (-not $matches.Count) { return $null }
  if ($matches.Count -ne 1) { throw 'Duplicate retired signing submission.' }
  $retired = $matches[0]
  foreach ($pin in @($retired.priorContinuation, $retired.planned, $retired.nativeSubmit, $retired.submitted)) {
    if (-not $pin.path -or $pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Retired signing submission custody changed.' }
  }
  $prior = Get-Content -LiteralPath $retired.priorContinuation.path -Raw | ConvertFrom-Json
  $planned = Get-Content -LiteralPath $retired.planned.path -Raw | ConvertFrom-Json
  $native = Get-Content -LiteralPath $retired.nativeSubmit.path -Raw | ConvertFrom-Json
  $submitted = Get-Content -LiteralPath $retired.submitted.path -Raw | ConvertFrom-Json
  $planned.id = [string]$native.id
  $old = @($prior.effectiveRecords | Where-Object { $_.key -ceq $Job.key })
  $effective = @($Continuation.effectiveRecords | Where-Object { $_.key -ceq $Job.key })
  if ($prior.schema -ne 1 -or $prior.runId -cne $Continuation.runId -or $prior.project -cne $Continuation.project -or $prior.region -cne $Continuation.region -or
      $prior.original.run.sha256 -cne $Continuation.original.run.sha256 -or $prior.original.manifest.sha256 -cne $Continuation.original.manifest.sha256 -or
      $retired.key -cne $Job.key -or $native.id -cne $Job.id -or $submitted.id -cne $Job.id -or $old.Count -ne 1 -or $effective.Count -ne 1 -or
      $prior.executorConfigDigest -cne $Job.signingConfigDigest -or $Job.signingConfigDigest -notin $Continuation.acceptedSigningConfigDigests -or
      (ConvertTo-SigningContinuationCanonicalJson $retired.job) -cne (ConvertTo-SigningContinuationCanonicalJson $Job) -or
      (ConvertTo-SigningContinuationCanonicalJson $planned) -cne (ConvertTo-SigningContinuationCanonicalJson $submitted) -or
      (ConvertTo-SigningContinuationCanonicalJson $submitted) -cne (ConvertTo-SigningContinuationCanonicalJson $Job) -or
      (ConvertTo-SigningContinuationCanonicalJson $old[0]) -cne (ConvertTo-SigningContinuationCanonicalJson $Job.record) -or
      (ConvertTo-SigningContinuationCanonicalJson $retired.replacement.original) -cne (ConvertTo-SigningContinuationCanonicalJson $Job.record) -or
      (ConvertTo-SigningContinuationCanonicalJson $retired.replacement.effective) -cne (ConvertTo-SigningContinuationCanonicalJson $effective[0]) -or
      ($effective[0].imageRef -ceq $Job.record.imageRef -and $effective[0].originBuildId -ceq $Job.record.originBuildId -and
       (Resolve-RecordSourceRevision -RunSourceRevision $Continuation.originalSourceCommit -Record $effective[0]) -ceq
       (Resolve-RecordSourceRevision -RunSourceRevision $Continuation.originalSourceCommit -Record $Job.record))) { throw 'Retired signing submission is outside the exact reviewed replacement.' }
  return $retired
}
function Assert-SigningContinuationJob {
  param($Continuation, $Job)
  if (-not $Job.id -or $Job.key -cne $Job.record.key -or $Job.signingConfigDigest -notin $Continuation.acceptedSigningConfigDigests) { throw 'Signing job binding missing.' }
  $old = Get-Content -LiteralPath $Continuation.original.manifest.path -Raw | ConvertFrom-Json
  $record = @(@($old.records) + @($Continuation.effectiveRecords) | Where-Object { ($_.key -ceq $Job.key) -and ((ConvertTo-SigningContinuationCanonicalJson $_) -ceq (ConvertTo-SigningContinuationCanonicalJson $Job.record)) })
  $retired = Get-SigningContinuationRetiredSubmission $Continuation $Job
  if (-not $record.Count -and -not $retired) { throw 'Signing Cloud Build record is outside admitted original/effective records.' }
  $imported = Get-SigningContinuationImportedSelection $Continuation $Job
  $sourceDefault = if ($imported -and $imported.PSObject.Properties['originalSourceCommit'] -and $imported.originalSourceCommit) { $imported.originalSourceCommit } else { $Continuation.originalSourceCommit }
  $revision = Resolve-RecordSourceRevision -RunSourceRevision $sourceDefault -Record $Job.record
  $expected = [ordered]@{_IMAGE_REF=$Job.record.imageRef; _KMS_KEY_REF=$Continuation.kmsKey; _SOURCE_URI=$Continuation.sourceUri; _SOURCE_REVISION=$revision; _ORIGIN_BUILD_ID=$Job.record.originBuildId; _IMAGE_CLASSIFICATION=$Job.record.classification; _MIRRORED_SOURCE=$Job.record.mirroredSource; _RELEASE_SERVICE_ACCOUNT=$Continuation.serviceAccount; _RELEASE_CONFIG_DIGEST=$Job.signingConfigDigest; _EVIDENCE_BUCKET=$Continuation.evidenceBucket}
  if ($Job.record.classification -ceq 'derived-support') { $expected._BASE_IMAGE_REF=$Job.record.baseImageRef; $expected._ORIGIN_RELEASE_CONFIG_DIGEST=$Job.record.releaseConfigDigest }
  foreach ($entry in $expected.GetEnumerator()) {
    $actual = $Job.substitutions.PSObject.Properties[$entry.Key]
    if ($null -eq $actual -or [string]$actual.Value -cne [string]$entry.Value) { throw "Signing admitted job substitution mismatch: $($entry.Key)." }
  }
  $evidenceRun = if ($imported) { $imported.runId } else { $RunId }
  if ($Job.substitutions._EVIDENCE_PREFIX -notmatch "^release-evidence/$([regex]::Escape($evidenceRun))/(?:continuations/[A-Za-z0-9_-]+/)?$([regex]::Escape($Job.key))$") { throw 'Signing admitted job evidence prefix mismatch.' }
}
function Get-SigningContinuationFinalCandidate {
  param($Continuation)
  if (-not $Continuation.PSObject.Properties['finalCandidate']) { return $null }
  if ((Get-SigningContinuationHash $Continuation.finalCandidate.path) -cne $Continuation.finalCandidate.sha256) { throw 'Final candidate pin changed.' }
  $manifest = Get-Content -LiteralPath $Continuation.finalCandidate.path -Raw | ConvertFrom-Json
  $keys = @('lpr-service','reports-service','web')
  if ($manifest.schema -in @(2,3,4)) {
    $auditSuccessor = $manifest.schema -eq 3
    $iamSuccessor = $manifest.schema -eq 4
    $changedKey = if ($auditSuccessor) { 'policy-audit-service' } else { 'iam-service' }
    $predecessorSchema = if ($iamSuccessor) { 3 } elseif ($auditSuccessor) { 2 } else { 1 }
    $successorKeys = $keys + @('iam-service') + $(if ($auditSuccessor -or $iamSuccessor) { @('policy-audit-service') } else { @() })
    if ($manifest.kind -cne $(if ($iamSuccessor) { 'five-native-IAM-successor-root-review' } elseif ($auditSuccessor) { 'five-native-selected-candidate-root-review' } else { 'four-native-selected-candidate-root-review' }) -or $manifest.rootReviewed -ne $true -or
        $manifest.submissionBudget -ne 0 -or @($manifest.selected).Count -ne $successorKeys.Count -or
        @($manifest.selected.key | Sort-Object -Unique).Count -ne $successorKeys.Count -or @($manifest.selected | Where-Object { $_.key -cnotin $successorKeys }).Count) { throw 'IAM candidate requires exactly four reviewed services.' }
    if ((Get-SigningContinuationHash $manifest.predecessor.path) -cne $manifest.predecessor.sha256) { throw 'IAM candidate predecessor pin changed.' }
    $prior = Get-Content -LiteralPath $manifest.predecessor.path -Raw | ConvertFrom-Json
    if ($prior.schema -ne 1 -or $prior.rootReviewed -ne $true -or $prior.submissionReady -ne $true -or
        $prior.submissionBudget -ne 0 -or @($prior.newEligibleKeys).Count -or @($prior.retryBuildIds).Count -or
        -not $prior.PSObject.Properties['finalCandidate']) { throw 'IAM candidate requires its qualified three-key predecessor.' }
    $priorManifest = Get-Content -LiteralPath $prior.finalCandidate.path -Raw | ConvertFrom-Json
    if ($priorManifest.schema -ne $predecessorSchema) { throw 'IAM candidate requires its qualified three-key predecessor.' }
    $retainedLpr = Get-SigningContinuationFinalCandidate $prior
    if ((Get-SigningContinuationHash $manifest.predecessorProof.path) -cne $manifest.predecessorProof.sha256) { throw 'IAM candidate completed predecessor pin changed.' }
    $completed = Get-Content -LiteralPath $manifest.predecessorProof.path -Raw | ConvertFrom-Json
    if ((Get-SigningContinuationHash $completed.selectedPlan.path) -cne $completed.selectedPlan.sha256) { throw 'IAM candidate predecessor selected plan changed.' }
    $plan = Get-Content -LiteralPath $completed.selectedPlan.path -Raw | ConvertFrom-Json
    if ($completed.kind -cne 'actual-current-canonical-authenticated-admission-and-selected-proof38' -or $completed.completed -ne $true -or
        $completed.admissionPassed -ne $true -or $completed.selectedProofsPassed -ne 38 -or $null -ne $completed.failure -or
        $completed.readOnly -ne $true -or $completed.submissionBudget -ne 0 -or $completed.newCloudJobs -ne 0 -or
        $completed.newScans -ne 0 -or $completed.retries -ne 0 -or $completed.remoteWrites -ne 0 -or
        (ConvertTo-SigningContinuationCanonicalJson $completed.request) -cne (ConvertTo-SigningContinuationCanonicalJson $manifest.predecessor) -or
        (ConvertTo-SigningContinuationCanonicalJson $plan.packet) -cne (ConvertTo-SigningContinuationCanonicalJson $manifest.predecessor) -or
        (ConvertTo-SigningContinuationCanonicalJson $plan.selectedRecords) -cne (ConvertTo-SigningContinuationCanonicalJson $prior.effectiveRecords) -or
        @($plan.selected).Count -ne 38 -or @($plan.selected.key | Sort-Object -Unique).Count -ne 38 -or
        @($completed.selectedProofs).Count -ne 38 -or @($completed.selectedProofs.key | Sort-Object -Unique).Count -ne 38) { throw 'IAM candidate requires exact completed predecessor coverage.' }
    foreach ($selected in $plan.selected) {
      $captured = @($completed.selectedProofs | Where-Object key -CEQ $selected.key)
      if ($captured.Count -ne 1 -or (Get-SigningContinuationHash $captured[0].report.path) -cne $captured[0].report.sha256) { throw 'IAM candidate predecessor report pin changed.' }
      $report = Get-Content -LiteralPath $captured[0].report.path -Raw | ConvertFrom-Json
      $row = @($report.results)[0]
      if ($captured[0].passed -ne $true -or $captured[0].jobId -cne $selected.job.id -or
          (ConvertTo-SigningContinuationCanonicalJson $selected.job.record) -cne (ConvertTo-SigningContinuationCanonicalJson @($prior.effectiveRecords | Where-Object key -CEQ $selected.key)[0]) -or
          $report.schema -ne 1 -or $report.mode -cne 'Proof' -or $report.authenticatedReadOnly -ne $true -or $report.allAdmitted -ne $true -or
          @($report.results).Count -ne 1 -or $row.admitted -ne $true -or $row.nativeProofEligible -ne $true -or $row.id -cne $selected.job.id -or
          $row.proof.imageRef -cne $selected.job.record.imageRef -or $row.proof.originBuildId -cne $selected.job.record.originBuildId -or
          $row.proof.signingConfigDigest -cne $selected.job.signingConfigDigest) { throw 'IAM candidate predecessor report custody changed.' }
    }
    foreach ($field in @('original','jobs','runId','originalSourceCommit','originalConfigDigest','project','region','sourceUri','kmsKey','serviceAccount','evidenceBucket')) {
      if ((ConvertTo-SigningContinuationCanonicalJson $prior.$field) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.$field)) { throw 'IAM candidate original custody changed.' }
    }
    if (@($prior.jobs).Count -ne 38 -or @($prior.effectiveRecords).Count -ne 38 -or @($prior.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
        @($Continuation.effectiveRecords).Count -ne 38 -or @($Continuation.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
        (ConvertTo-SigningContinuationCanonicalJson @($prior.effectiveRecords | Where-Object key -CNE $changedKey)) -cne
        (ConvertTo-SigningContinuationCanonicalJson @($Continuation.effectiveRecords | Where-Object key -CNE $changedKey))) { throw 'IAM candidate current37 changed.' }
    $retainedImports = if ($auditSuccessor -or $iamSuccessor) { @($prior.importedSelectedProofs | Where-Object key -CNE $changedKey) } else { @($prior.importedSelectedProofs) }
    $currentRetainedImports = if ($auditSuccessor -or $iamSuccessor) { @($Continuation.importedSelectedProofs | Where-Object key -CNE $changedKey) } else { @($Continuation.importedSelectedProofs | Where-Object schema -NE 5) }
    if (@($prior.importedSelectedProofs).Count -ne $(if ($auditSuccessor -or $iamSuccessor) { 8 } else { 7 }) -or @($Continuation.importedSelectedProofs).Count -ne 8 -or
        (ConvertTo-SigningContinuationCanonicalJson $retainedImports) -cne (ConvertTo-SigningContinuationCanonicalJson $currentRetainedImports) -or
        @($prior.acceptedSigningConfigDigests | Where-Object { $_ -cnotin $Continuation.acceptedSigningConfigDigests }).Count) { throw 'IAM candidate retained imports changed.' }
    foreach ($entry in $manifest.selected) {
      $selected = @($Continuation.importedSelectedProofs | Where-Object key -CEQ $entry.key)
      if ($selected.Count -ne 1 -or (ConvertTo-SigningContinuationCanonicalJson $entry) -cne (ConvertTo-SigningContinuationCanonicalJson $selected[0]) -or
          ($entry.key -ceq $changedKey -and $entry.schema -ne $(if ($iamSuccessor) { 6 } elseif ($auditSuccessor) { 1 } else { 5 })) -or
          ($entry.key -cne $changedKey -and (ConvertTo-SigningContinuationCanonicalJson $entry) -cne (ConvertTo-SigningContinuationCanonicalJson @($priorManifest.selected | Where-Object key -CEQ $entry.key)[0])) -or
          $entry.job.record.classification -cne 'first-party' -or $entry.job.record.mirroredSource -cne 'NONE' -or
          $entry.job.record.imageRef -cnotmatch ('^asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/'+$entry.key+'@sha256:[a-f0-9]{64}$')) { throw 'IAM candidate selected custody changed.' }
    }
    if ($iamSuccessor) {
      $binding = $manifest.iamSuccessor
      $old = @($prior.importedSelectedProofs | Where-Object { $_.key -ceq 'iam-service' -and $_.schema -eq 5 })
      $selected = @($manifest.selected | Where-Object key -CEQ 'iam-service')[0]
      $record = $selected.job.record
      $expected = [ordered]@{sourceCommit=$record.sourceRevision;releaseConfigDigest=$record.releaseConfigDigest;originBuildId=$record.originBuildId;imageRef=$record.imageRef}
      $bindingKeys = @($binding.PSObject.Properties.Name)
      if ($null -eq $binding -or $bindingKeys.Count -ne 4 -or @($bindingKeys | Where-Object { $_ -cnotin @('imageRef','originBuildId','releaseConfigDigest','sourceCommit') }).Count -ne 0 -or
          $binding.sourceCommit -cnotmatch '^[a-f0-9]{40}$' -or $binding.releaseConfigDigest -cnotmatch '^sha256:[a-f0-9]{64}$' -or
          $binding.originBuildId -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' -or
          $binding.imageRef -cnotmatch '^asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/iam-service@sha256:[a-f0-9]{64}$' -or
          $old.Count -ne 1 -or $old[0].job.id -ceq $selected.job.id -or $old[0].job.record.imageRef -ceq $binding.imageRef -or
          $old[0].job.record.originBuildId -ceq $binding.originBuildId -or
          (ConvertTo-SigningContinuationCanonicalJson $binding) -cne (ConvertTo-SigningContinuationCanonicalJson $expected) -or
          $selected.job.signingConfigDigest -cne $binding.releaseConfigDigest) { throw 'IAM successor exact authority required.' }
    }
    return $retainedLpr
  }
  if ($manifest.schema -ne 1 -or $manifest.kind -cne 'three-native-selected-candidate-root-review' -or $manifest.rootReviewed -ne $true -or
      $manifest.submissionBudget -ne 0 -or @($manifest.selected).Count -ne 3 -or
      @($manifest.selected.key | Sort-Object -Unique).Count -ne 3 -or @($manifest.selected | Where-Object { $_.key -cnotin $keys }).Count) { throw 'Final candidate requires exactly reviewed LPR/Web/Reports.' }
  if ((Get-SigningContinuationHash $manifest.predecessor.path) -cne $manifest.predecessor.sha256) { throw 'Final candidate predecessor pin changed.' }
  $prior = Get-Content -LiteralPath $manifest.predecessor.path -Raw | ConvertFrom-Json
  if ($prior.PSObject.Properties['finalCandidate'] -or $prior.schema -ne 1 -or $prior.rootReviewed -ne $true -or $prior.submissionReady -ne $true -or
      $prior.submissionBudget -ne 0 -or @($prior.newEligibleKeys).Count -or @($prior.retryBuildIds).Count) { throw 'Final candidate requires its qualified LPR predecessor.' }
  foreach ($field in @('original','jobs','runId','originalSourceCommit','originalConfigDigest','project','region','sourceUri','kmsKey','serviceAccount','evidenceBucket')) {
    if ((ConvertTo-SigningContinuationCanonicalJson $prior.$field) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.$field)) { throw 'Final candidate original custody changed.' }
  }
  if (@($prior.jobs).Count -ne 38 -or @($prior.effectiveRecords).Count -ne 38 -or @($prior.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
      @($Continuation.effectiveRecords).Count -ne 38 -or @($Continuation.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
      (ConvertTo-SigningContinuationCanonicalJson @($prior.effectiveRecords | Where-Object { $_.key -cnotin $keys })) -cne
      (ConvertTo-SigningContinuationCanonicalJson @($Continuation.effectiveRecords | Where-Object { $_.key -cnotin $keys }))) { throw 'Final candidate current35 changed.' }
  if (@($prior.importedSelectedProofs).Count -ne 5 -or @($Continuation.importedSelectedProofs).Count -ne 7 -or
      (ConvertTo-SigningContinuationCanonicalJson $prior.importedSelectedProofs) -cne (ConvertTo-SigningContinuationCanonicalJson @($Continuation.importedSelectedProofs | Where-Object schema -NE 4)) -or
      @($prior.acceptedSigningConfigDigests | Where-Object { $_ -cnotin $Continuation.acceptedSigningConfigDigests }).Count) { throw 'Final candidate retained imports changed.' }
  $lpr = @($prior.importedSelectedProofs | Where-Object { $_.schema -eq 3 -and $_.key -ceq 'lpr-service' })
  if ($lpr.Count -ne 1 -or (ConvertTo-SigningContinuationCanonicalJson $lpr[0].job.record) -cne
      (ConvertTo-SigningContinuationCanonicalJson @($Continuation.effectiveRecords | Where-Object key -CEQ 'lpr-service')[0])) { throw 'Final candidate retained LPR changed.' }
  $null = Get-SigningContinuationImportedSelection $prior $lpr[0].job
  foreach ($entry in $manifest.selected) {
    $selected = @($Continuation.importedSelectedProofs | Where-Object key -CEQ $entry.key)
    if ($selected.Count -ne 1 -or (ConvertTo-SigningContinuationCanonicalJson $entry) -cne (ConvertTo-SigningContinuationCanonicalJson $selected[0]) -or
        ($entry.key -ceq 'lpr-service' -and $entry.schema -ne 3) -or ($entry.key -cne 'lpr-service' -and $entry.schema -ne 4) -or
        $entry.job.record.classification -cne 'first-party' -or $entry.job.record.mirroredSource -cne 'NONE' -or
        $entry.job.record.imageRef -cnotmatch ('^asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/'+$entry.key+'@sha256:[a-f0-9]{64}$')) { throw 'Final candidate selected custody changed.' }
  }
  return $prior
}
function Get-SigningContinuationImportedSelection {
  param($Continuation, $Job)
  $candidatePrior = Get-SigningContinuationFinalCandidate $Continuation
  $candidateSchema = if ($candidatePrior) { (Get-Content -LiteralPath $Continuation.finalCandidate.path -Raw | ConvertFrom-Json).schema } else { 0 }
  $property = $Continuation.PSObject.Properties['importedSelectedProofs']
  if (-not $property -or -not @($property.Value).Count) { return $null }
  $entries = @($property.Value)
  $legacyIds = @{'analytics-service'='4e5bdc3a-e96d-46a4-b509-3c3de0cb7671';'api-gateway'='a630d0e2-939b-418f-a449-49142d9d6e67';'device-identity-service'='09823090-ec6d-4f80-a2d3-9ef47e160928'}
  if ($entries.Count -gt $(if ($candidateSchema -in @(2,3,4)) { 8 } elseif ($candidatePrior) { 7 } else { 5 }) -or @($entries.key | Sort-Object -Unique).Count -ne $entries.Count -or
      @($entries.job.id | Sort-Object -Unique).Count -ne $entries.Count -or $Continuation.submissionBudget -ne 0 -or
      @($Continuation.newEligibleKeys).Count -or @($Continuation.retryBuildIds).Count) { throw 'Imported signing selection requires exact read-only jobs and zero retry/submission budget.' }
  foreach ($entry in $entries) {
    if ((-not ($entry.schema -eq 1 -and $entry.key -ceq 'policy-audit-service') -and
         -not ($entry.schema -eq 2 -and $legacyIds[$entry.key] -ceq $entry.job.id) -and
         -not ($entry.schema -eq 3 -and $entry.key -ceq 'lpr-service') -and
         -not ($candidatePrior -and $entry.schema -eq 4 -and $entry.key -cin @('web','reports-service')) -and
         -not ($candidateSchema -in @(2,3) -and $entry.schema -eq 5 -and $entry.key -ceq 'iam-service') -and
         -not ($candidateSchema -eq 4 -and $entry.schema -eq 6 -and $entry.key -ceq 'iam-service')) -or $entry.job.key -cne $entry.key -or
        @($Continuation.jobs | Where-Object id -CEQ $entry.job.id).Count -or
        @($Continuation.effectiveRecords | Where-Object { (ConvertTo-SigningContinuationCanonicalJson $_) -ceq (ConvertTo-SigningContinuationCanonicalJson $entry.job.record) }).Count -ne 1) { throw 'Imported signing selection key/ID/record is not admitted.' }
  }
  $selection = @($entries | Where-Object { $_.job.id -ceq $Job.id })
  if (-not $selection.Count) { return $null }
  $selection = $selection[0]
  if ((ConvertTo-SigningContinuationCanonicalJson $Job) -cne (ConvertTo-SigningContinuationCanonicalJson $selection.job)) { throw 'Imported signing job changed.' }
  if ((Get-SigningContinuationHash $selection.admission.path) -cne $selection.admission.sha256) { throw 'Imported signing root admission pin changed.' }
  $admission = Get-Content -LiteralPath $selection.admission.path -Raw | ConvertFrom-Json
  if ($selection.schema -eq 2) {
    if (-not $admission.rootReviewed -or -not $admission.submissionReady -or $admission.runId -cne 'customer-native-44d8dfb14df7-20261004-prep01' -or
        $admission.originalSourceCommit -cne '44d8dfb14df7323319e93c528d8ca0af7bd1e4ae' -or
        @($admission.jobs | Where-Object { (ConvertTo-SigningContinuationCanonicalJson $_) -ceq (ConvertTo-SigningContinuationCanonicalJson $Job) }).Count -ne 1 -or
        $Job.substitutions._EVIDENCE_PREFIX -cne "release-evidence/$($admission.runId)/$($selection.key)") { throw 'Imported legacy signing selection requires its exact historical admission/job/run.' }
    return $admission
  }
  if ($selection.schema -eq 3) {
    $retained = if ($candidatePrior) { $candidatePrior } else { $Continuation }
    if ((Get-SigningContinuationHash $selection.priorSelection.path) -cne $selection.priorSelection.sha256) { throw 'Imported LPR prior selection pin changed.' }
    $prior = Get-Content -LiteralPath $selection.priorSelection.path -Raw | ConvertFrom-Json
    if ((ConvertTo-SigningContinuationCanonicalJson $admission.priorSelection) -cne (ConvertTo-SigningContinuationCanonicalJson $selection.priorSelection) -or
        $prior.schema -ne 1 -or -not $prior.rootReviewed -or -not $prior.submissionReady -or $prior.runId -cne $retained.runId -or
        (ConvertTo-SigningContinuationCanonicalJson $prior.original) -cne (ConvertTo-SigningContinuationCanonicalJson $retained.original) -or
        @($prior.jobs).Count -ne 38 -or (ConvertTo-SigningContinuationCanonicalJson $prior.jobs) -cne (ConvertTo-SigningContinuationCanonicalJson $retained.jobs)) { throw 'Imported LPR original custody changed.' }
    if (@($prior.effectiveRecords).Count -ne 38 -or @($prior.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
        @($retained.effectiveRecords).Count -ne 38 -or @($retained.effectiveRecords.key | Sort-Object -Unique).Count -ne 38 -or
        (ConvertTo-SigningContinuationCanonicalJson @($prior.effectiveRecords | Where-Object key -CNE 'lpr-service')) -cne
        (ConvertTo-SigningContinuationCanonicalJson @($retained.effectiveRecords | Where-Object key -CNE 'lpr-service')) -or
        (ConvertTo-SigningContinuationCanonicalJson $prior.importedSelectedProofs) -cne (ConvertTo-SigningContinuationCanonicalJson @($retained.importedSelectedProofs | Where-Object schema -NE 3)) -or
        @($prior.acceptedSigningConfigDigests | Where-Object { $_ -cnotin $retained.acceptedSigningConfigDigests }).Count) { throw 'Imported LPR current37 or retained custody changed.' }
    if ($admission.kind -cne 'one-native-LPR-signing-root-review' -or $admission.sourceCommit -cne 'd148e5c8fd449c0a8f38e26d0b68541c28281135' -or
        $admission.releaseConfigDigest -cne 'sha256:efdfa6c407e05ea7c1773ad3b5bc22b6c641f787f68945c5c9a7a473442fa68e' -or
        $Job.record.originBuildId -cne '1edca25d-16c4-4b8e-af1f-898adde0cc1b' -or $Job.record.classification -cne 'first-party' -or $Job.record.mirroredSource -cne 'NONE' -or
        $Job.record.imageRef -cnotmatch '^asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/lpr-service@sha256:[a-f0-9]{64}$') { throw 'Imported LPR exact source/origin/config required.' }
  }
  if ($candidateSchema -in @(3,4) -and $selection.key -ceq 'policy-audit-service' -and
      ($admission.kind -cne 'one-native-Audit-signing-root-review' -or $admission.schemaVersion -ne 1 -or
       $admission.importedSelectionSchema -ne 1 -or $admission.submissionBudget -ne 1 -or
       $admission.sourceCommit -cne '53a72655beb41c7de64c52e8eaa9e12e93a9e23b' -or
       $admission.releaseConfigDigest -cne 'sha256:7a8572ac780ebce7a04a2277b4e870bf76ae40752f5e24cb13a1eb29d3e47bc3' -or
       $Job.record.originBuildId -cne 'e49c603d-fe0b-41d4-ad35-ba417b3c496c' -or
       $Job.record.imageRef -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/policy-audit-service@sha256:cd8451928118cd3d698b192d08cc660d12c3639b8d2b380d118ee3946b5887c6' -or
       (ConvertTo-SigningContinuationCanonicalJson $admission.record) -cne (ConvertTo-SigningContinuationCanonicalJson $Job.record) -or
       $Job.record.sourceRevision -cne $admission.sourceCommit -or $Job.record.releaseConfigDigest -cne $admission.releaseConfigDigest -or
       $Job.signingConfigDigest -cne $admission.releaseConfigDigest)) { throw 'Imported Audit successor exact source/origin/config/record required.' }
  if ($selection.schema -eq 5 -and ($admission.importedSelectionSchema -ne 5 -or $admission.submissionBudget -ne 1 -or
      $admission.sourceCommit -cne '870cd5bf5a05a77c23a130f42edde2c62bcd5f67' -or
      $admission.releaseConfigDigest -cne 'sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e' -or
      $Job.record.originBuildId -cne '00b0e5b9-e9fe-4388-b3f8-ee2a227b4dec')) { throw 'Imported IAM exact source/origin/config required.' }
  $frozenIamAdmission = $selection.schema -eq 6 -and $Job.id -ceq '02230c21-c636-404f-815c-4e9f6f2f9d61' -and
    $selection.admission.sha256 -ceq 'e8b091d4719c780043886be4b4d562abbfd5ceeb0fdf1bee3909e27b701df842' -and
    $admission.kind -ceq 'one-native-IAM-signing-root-review' -and $admission.importedSelectionSchema -eq 1
  if ($selection.schema -eq 6 -and $Job.id -ceq '02230c21-c636-404f-815c-4e9f6f2f9d61' -and -not $frozenIamAdmission) { throw 'Frozen IAM admission changed.' }
  if ($selection.schema -eq 6) {
    $currentManifest = Get-Content -LiteralPath $Continuation.finalCandidate.path -Raw | ConvertFrom-Json
    $expected = [ordered]@{sourceCommit=$admission.sourceCommit;releaseConfigDigest=$admission.releaseConfigDigest;originBuildId=$Job.record.originBuildId;imageRef=$Job.record.imageRef}
    if ($candidateSchema -ne 4 -or ($admission.importedSelectionSchema -ne 6 -and -not $frozenIamAdmission) -or $admission.submissionBudget -ne 1 -or
        (ConvertTo-SigningContinuationCanonicalJson $expected) -cne (ConvertTo-SigningContinuationCanonicalJson $currentManifest.iamSuccessor)) { throw 'Imported IAM successor exact authority required.' }
  }
  if ($selection.schema -in @(4,5,6) -and ($admission.kind -cne $(if ($frozenIamAdmission) { 'one-native-IAM-signing-root-review' } else { 'one-native-selected-candidate-signing-root-review' }) -or $admission.schemaVersion -ne 1 -or
      (ConvertTo-SigningContinuationCanonicalJson $admission.record) -cne (ConvertTo-SigningContinuationCanonicalJson $Job.record) -or
      $admission.sourceCommit -cne $Job.record.sourceRevision -or $admission.releaseConfigDigest -cne $Job.signingConfigDigest -or
      $Job.record.releaseConfigDigest -cne $admission.releaseConfigDigest)) { throw 'Final candidate requires the exact native source/config/record admission.' }
  if ($admission.rootExecutorAdmissionPending -ne $false -or $admission.runId -ceq $Continuation.runId -or
      $admission.runId -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$' -or
      $Job.substitutions._EVIDENCE_PREFIX -cne "release-evidence/$($admission.runId)/continuations/$($admission.signingAttemptId)/$($selection.key)") { throw 'Imported signing selection requires its genuine reviewed native run.' }
  return $admission
}
function Assert-SigningContinuationResume {
  param($Existing, $CurrentSource, $CurrentConfig)
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -notin @('Signing', 'Runtime') -or $SkipImageSigning) { throw 'Signing continuation is permitted only for Signing or Runtime alone.' }
  $c = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
  if ((Get-SigningContinuationHash $runManifestPath) -cne $c.original.run.sha256 -or
      $Existing.source.commit -cne $c.originalSourceCommit -or $Existing.config.digest -cne $c.originalConfigDigest -or
      $CurrentSource.commit -cne $c.executorCommit -or $CurrentConfig.digest -cne $c.executorConfigDigest -or -not $CurrentSource.clean) {
    $bindings = [ordered]@{
      runHash = ((Get-SigningContinuationHash $runManifestPath) -ceq $c.original.run.sha256)
      originalSource = ($Existing.source.commit -ceq $c.originalSourceCommit)
      originalConfig = ($Existing.config.digest -ceq $c.originalConfigDigest)
      executorSource = ($CurrentSource.commit -ceq $c.executorCommit)
      executorConfig = ($CurrentConfig.digest -ceq $c.executorConfigDigest)
      clean = [bool]$CurrentSource.clean
    }
    throw ('Signing continuation sourceRunId admission mismatch. bindings={0}; actualCommit={1}; actualConfig={2}; expectedCommit={3}; expectedConfig={4}' -f
      ($bindings | ConvertTo-Json -Compress), $CurrentSource.commit, $CurrentConfig.digest, $c.executorCommit, $c.executorConfigDigest)
  }
  $pushed = Get-SourceProvenance -RequirePushed
  if ($pushed.commit -cne $CurrentSource.commit) { throw 'Signing continuation executor is not the admitted pushed commit.' }
  if ($c.PSObject.Properties['reportsComponentReuse']) {
    Assert-ReportsComponentSourceResume $c.reportsComponentReuse $c.reportsComponentReuse.sourceControl $CurrentSource
  }
  if ($ReviewedRuntimeCustodyPath) {
    $custody = Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json
    if ($custody.PSObject.Properties['selectedImages']) {
      Assert-SelectedRuntimeControlResume -Continuation $c -Existing $Existing -CurrentSource $CurrentSource -CurrentConfig $CurrentConfig -Custody $custody
    }
  }
}

function Read-RuntimeIteration {
  if ($RuntimeIterationSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $RuntimeIterationPath) -cne $RuntimeIterationSha256) { throw 'Unsigned iteration admission hash changed.' }
  $admission = Get-Content -LiteralPath $RuntimeIterationPath -Raw | ConvertFrom-Json
  if ($admission.kind -cne 'unsigned-staging-runtime-iteration-v1' -or $admission.schema -ne 1 -or
      $admission.rootReviewed -ne $true -or [DateTimeOffset]$admission.expiresAt -le [DateTimeOffset]::UtcNow -or
      $admission.runId -cne $RunId -or $admission.project -cne 'veyviz-staging' -or $project -cne $admission.project -or
      $region -cne 'asia-south1' -or $EnvironmentName -cne 'veyviz-staging' -or
      $admission.dependencyScanning -cne 'deferred-until-all-133' -or $admission.imageSigning -cne 'deferred-until-all-133') {
    throw 'Unsigned iteration target, authority, expiry or explicit deferral changed.'
  }
  foreach ($pin in @($admission.originalRun,$admission.runtimeInputs.firstPartyBuild,$admission.runtimeInputs.externalBuild,$admission.runtimeInputs.externalEvidence)) {
    if ($pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Unsigned original/native input pin changed.' }
  }
  return $admission
}

function Assert-UnsignedRuntimeResume {
  param($Existing, $CurrentSource, $CurrentConfig)
  $admission = Read-RuntimeIteration
  if ((Get-SigningContinuationHash $runManifestPath) -cne $admission.originalRun.sha256 -or
      $Existing.source.commit -cne $admission.originalSourceCommit -or $Existing.config.digest -cne $admission.originalConfigDigest -or
      $CurrentSource.commit -cne $admission.executorCommit -or -not $CurrentSource.clean) {
    throw 'Unsigned iteration original/executor source and configuration mismatch.'
  }
  $pushed = Get-SourceProvenance -RequirePushed
  if ($pushed.commit -cne $CurrentSource.commit) { throw 'Unsigned iteration executor is not the admitted pushed source.' }
  $custody = Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json
  if ((ConvertTo-SigningContinuationCanonicalJson $custody.selectedImages.unsignedIteration) -cne
      (ConvertTo-SigningContinuationCanonicalJson ([ordered]@{path=$RuntimeIterationPath;sha256=$RuntimeIterationSha256}))) { throw 'Unsigned iteration differs from selected runtime custody.' }
  Assert-SelectedRuntimeControlResume -Continuation $admission -Existing $Existing -CurrentSource $CurrentSource -CurrentConfig $CurrentConfig -Custody $custody
}

function Start-UnsignedRuntimeAttempt {
  $admission = Read-RuntimeIteration
  $directory = Join-Path $artifactDir "unsigned-iterations/$($admission.attempt)"
  if ($admission.attempt -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' -or (Test-Path -LiteralPath $directory)) { throw 'Unsigned iteration attempt invalid or already consumed.' }
  New-Item -ItemType Directory -Path $directory | Out-Null
  $script:runtimeArtifactDir = $directory
  $script:firstPartyBuildPath = $admission.runtimeInputs.firstPartyBuild.path
  $script:externalBuildPath = $admission.runtimeInputs.externalBuild.path
  $script:externalEvidencePath = $admission.runtimeInputs.externalEvidence.path
  foreach ($name in @('terraformRuntimePath','terraformMediaRuntimePath','tailscaleRuntimePath','runtimeOverlayPath','tailscaleRuntimeOverlayPath',
      'helmStatusPath','workloadsLivePath','tailscaleHelmStatusPath','tailscaleWorkloadsLivePath')) {
    $oldPath = Get-Variable -Name $name -ValueOnly -Scope Script
    Set-Variable -Name $name -Value (Join-Path $directory ([IO.Path]::GetFileName($oldPath))) -Scope Script
  }
  Write-SigningContinuationImmutable (Join-Path $directory 'admission.actual.json') ([ordered]@{
    kind='unsigned-staging-runtime-attempt';admission=[ordered]@{path=$RuntimeIterationPath;sha256=$RuntimeIterationSha256}
    invocation=[ordered]@{pid=$PID;startedUtc=(Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o')}
    executor=$script:executorProvenance;configuration=$script:releaseConfigSnapshot
    dependencyScanning='deferred-until-all-133';imageSigning='deferred-until-all-133';runtimeExecuted=$false
  })
}

function Invoke-UnsignedRuntimeImages {
  if ($preview -or -not $RuntimeIterationPath) { return }
  $admission = Read-RuntimeIteration
  $directory = $runtimeArtifactDir
  if ($directory -ceq $artifactDir -or -not (Test-Path -LiteralPath (Join-Path $directory 'admission.actual.json'))) { throw 'Unsigned Runtime attempt must precede every capture.' }
  $script:firstPartyBuildPath = $admission.runtimeInputs.firstPartyBuild.path
  $script:externalBuildPath = $admission.runtimeInputs.externalBuild.path
  $script:externalEvidencePath = $admission.runtimeInputs.externalEvidence.path
  $script:imageOverlayPath = Join-Path $directory 'image-values.yaml'
  $script:tailscaleImageOverlayPath = Join-Path $directory 'tailscale-image-values.yaml'
  $script:runtimeSignedManifestPath = Join-Path $directory 'native-origin-manifest.json'
  Invoke-NativeCommand -Stage 'Runtime' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools/deploy/generate-image-signing-manifest.mjs'), '--build',$firstPartyBuildPath,
    '--external-build',$externalBuildPath,'--external-evidence',$externalEvidencePath,'--out',$runtimeSignedManifestPath)
  # This is native-origin validation only. Never set a signing-proof flag for unsigned admission.
  $script:runtimeNativeOriginComplete = $true
}

function Assert-SelectedRuntimeControlResume {
  param($Continuation, $Existing, $CurrentSource, $CurrentConfig, $Custody)
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Runtime' -or $RuntimeRetainedClosurePath -or
      -not $PreserveAdminRuntime -or ($SkipImageSigning -and -not $RuntimeIterationPath) -or $AllowOrchestratorOnlyResume -or $AllowInfrastructureOnlyResume) {
    throw 'Selected Runtime requires complete generic signing continuation, preservation and no alternate resume/typed authority.'
  }
  $control = $Custody.selectedImages.sourceControl
  $allowed = @('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs')
  $component = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['reportsComponentReuse'] } else { $null }
  $gateway = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['gatewayComponentReuse'] } else { $null }
  $owners = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['topologyAnalyticsComponentReuse'] } else { $null }
  $reportsHold = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['reportsContainmentHold'] } else { $null }
  $ordinary = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['ordinaryComponentReuse'] } else { $null }
  $homeComponent = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['homeComponentReuse'] } else { $null }
  if ($homeComponent) {
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $gateway -or $component -or $owners -or $reportsHold -or $ordinary -or
        $Custody.selectedImages.PSObject.Properties['identityComponentReuse'] -or
        $Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition'] -or $Custody.selectedImages.PSObject.Properties['bootstrapRetirement'] -or
        $Custody.selectedImages.PSObject.Properties['reportsSeccompProvisioning'] -or
        $Custody.selectedImages.kind -cne 'home-alerts-mobile-gateway-image-only-runtime-follow-up' -or
        $homeComponent.Value.kind -cne 'closed-home-three-image-reuse-v1' -or $homeComponent.Value.rootReviewed -ne $true -or
        $homeComponent.Value.executorCommit -cne $CurrentSource.commit -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.selectedKeys) -cne '["alerts-service","mobile-experience-service","api-gateway"]' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.homeComponentReuse) -cne (ConvertTo-SigningContinuationCanonicalJson $homeComponent.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $homeComponent.Value.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $control) -or
        $Custody.selectedImages.reviewedSourceIntegration.kind -cne 'audited-release-maintenance-source-v1') {throw 'Fixed Home unsigned three-image authority changed.'}
    $allowed=@($control.allowedFiles)
  }
  if ($ordinary) {
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $gateway -or $component -or $owners -or $reportsHold -or
        $Custody.selectedImages.PSObject.Properties['identityComponentReuse'] -or
        $Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition'] -or $Custody.selectedImages.PSObject.Properties['bootstrapRetirement'] -or
        $Custody.selectedImages.kind -cne 'ordinary-application-image-only-runtime-follow-up' -or
        $ordinary.Value.kind -cne 'closed-ordinary-application-image-reuse-v1' -or $ordinary.Value.rootReviewed -ne $true -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.ordinaryComponentReuse) -cne (ConvertTo-SigningContinuationCanonicalJson $ordinary.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $ordinary.Value.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $control) -or
        $Custody.selectedImages.reviewedSourceIntegration.kind -cne 'audited-release-maintenance-source-v1') {throw 'Closed ordinary unsigned image-only authority changed.'}
    # The canonical pinned custody checker validates this exact shared source inventory and every image/effect slot.
    $allowed=@($control.allowedFiles)
  }
  $identity = if ($null -ne $Continuation) { $Continuation.PSObject.Properties['identityComponentReuse'] } else { $null }
  if ($identity) {
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $gateway -or $owners -or $component -or $reportsHold -or $ordinary -or
        $Custody.selectedImages.PSObject.Properties['reportsSeccompProvisioning'] -or
        $Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition'] -or $Custody.selectedImages.PSObject.Properties['bootstrapRetirement'] -or
        $Custody.selectedImages.kind -cne 'iam-tenancy-durable-native-runtime-follow-up' -or
        (-not $Custody.selectedImages.reviewedSourceIntegration -and $identity.Value.executorBase -cne '626b7acd4a4056edbf288f67870a4b363d21243b') -or
        $identity.Value.identitySourceCommit -cne '5b3002b89d8c836b53f202cb1530139e6f794cd7' -or
        $identity.Value.rootReviewed -ne $true -or $identity.Value.executorCommit -cne $CurrentSource.commit -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.selectedKeys) -cne '["iam-service","tenancy-service"]' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.identityComponentReuse) -cne (ConvertTo-SigningContinuationCanonicalJson $identity.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $identity.Value.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $control)) { throw 'Identity exact unsigned two-image authority changed.' }
    $allowed=@('tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/identity-component-reuse.mjs','tools/deploy/identity-component-reuse.test.mjs')
  }
  if ($owners) {
    if ($identity -or $ordinary) {throw 'Mixed owner effect authority refused.'}
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $gateway -or $component -or $reportsHold -or
        $Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition'] -or $Custody.selectedImages.PSObject.Properties['bootstrapRetirement'] -or
        $Custody.selectedImages.kind -cne 'topology-analytics-measurement-v2-runtime-follow-up' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.selectedKeys) -cne '["topology-service","analytics-service"]' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.topologyAnalyticsComponentReuse) -cne
        (ConvertTo-SigningContinuationCanonicalJson $owners.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $owners.Value.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $control) -or
        (ConvertTo-SigningContinuationCanonicalJson $owners.Value.measurementV2) -cne '{"ingestEnabled":true,"ruleEngineMode":"active","tenantAllowlist":["gated-community"]}') { throw 'Owner follow-up exact unsigned flags/source authority changed.' }
    $sourceProof = Invoke-NativeProcess -FilePath 'node' -Arguments @((Join-Path $repoRoot 'tools/deploy/topology-analytics-component-reuse.mjs'),'--verify-source',$repoRoot,$owners.Value.topologySourceCommit,$owners.Value.sourceDeltaProof.path,$owners.Value.sourceDeltaProof.sha256)
    if ($sourceProof.ExitCode -ne 0) { throw 'Owner exact four-file native image source changed.' }
    $allowed=@('tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs','tools/deploy/topology-analytics-component-reuse.mjs','tools/deploy/topology-analytics-component-reuse.test.mjs','deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','deploy/helm/veyviz-hub/templates/runtime-bundle.yaml','deploy/helm/veyviz-hub/values.yaml','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs','cloudbuild.manifest-preflight.yaml')
  }
  if ($reportsHold) {
    if ($identity -or $ordinary) {throw 'Mixed held Reports effect authority refused.'}
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $gateway -or $component -or $owners -or
        $Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition'] -or
        $Custody.selectedImages.kind -cne 'alerts-watchlist-gateway-held-reports-runtime-selection' -or
        $reportsHold.Value.kind -cne 'native-reports-browser-containment-hold-v1' -or $reportsHold.Value.rootReviewed -ne $true -or
        $reportsHold.Value.sourceAnchor -cne 'e70a955d2310717ccb7dff130848b12bb2ea9299' -or
        $Custody.selectedImages.bootstrapRetirement.kind -cne 'reviewed-keycloak-bootstrap-seven-retirement' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.selectedKeys) -cne '["alerts-service","watchlist-service","api-gateway"]' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.reportsContainmentHold) -cne (ConvertTo-SigningContinuationCanonicalJson $reportsHold.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $reportsHold.Value.sourceControl) -cne (ConvertTo-SigningContinuationCanonicalJson $control)) { throw 'Held Reports exact unsigned source authority changed.' }
    $sourceProof=Invoke-NativeProcess -FilePath 'node' -Arguments @((Join-Path $repoRoot 'tools/deploy/topology-analytics-component-reuse.mjs'),'--verify-source',$repoRoot,$reportsHold.Value.sourceAnchor,$reportsHold.Value.sourceDeltaProof.path,$reportsHold.Value.sourceDeltaProof.sha256)
    if($sourceProof.ExitCode -ne 0){throw 'Held Reports exact control ancestry proof changed.'}
    $allowed=@('tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs','tools/deploy/topology-analytics-component-reuse.mjs','tools/deploy/topology-analytics-component-reuse.test.mjs','deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','deploy/helm/veyviz-hub/templates/runtime-bundle.yaml','deploy/helm/veyviz-hub/values.yaml','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs','cloudbuild.manifest-preflight.yaml')
  }
  if ($gateway) {
    if ($identity -or $ordinary) {throw 'Mixed Gateway effect authority refused.'}
    $addition=$Custody.selectedImages.PSObject.Properties['operationsBootstrapAddition']
    $kind=if($addition){'gateway-binary-operations-runtime-follow-up'}else{'gateway-binary-runtime-follow-up'}
    if (-not $RuntimeIterationPath -or -not $SkipImageSigning -or $component -or $owners -or $reportsHold -or
        $Custody.selectedImages.PSObject.Properties['bootstrapRetirement'] -or
        $Custody.selectedImages.kind -cne $kind -or
        (ConvertTo-SigningContinuationCanonicalJson $Continuation.operationsBootstrapAddition) -cne
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.operationsBootstrapAddition) -or
        (ConvertTo-SigningContinuationCanonicalJson $gateway.Value.operationsBootstrapAddition) -cne
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.operationsBootstrapAddition) -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.selectedKeys) -cne '["api-gateway"]' -or
        (ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.gatewayComponentReuse) -cne
        (ConvertTo-SigningContinuationCanonicalJson $gateway.Value)) { throw 'Gateway follow-up exact unsigned authority changed.' }
    Assert-GatewayComponentSourceResume $gateway.Value $control $CurrentSource
    $allowed=@('tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs','tools/deploy/gateway-component-reuse.mjs')
    if($addition){$allowed+=@('deploy/helm/veyviz-hub/templates/_helpers.tpl','deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs')}
    if($Custody.selectedImages.runtimeStageAdmission){$allowed+=@('tools/deploy/assert-release-workloads-live.mjs','tools/deploy/assert-release-workloads-live.test.mjs')}
  }
  if ($component) {
    if ((ConvertTo-SigningContinuationCanonicalJson $Custody.selectedImages.reportsComponentReuse) -cne
        (ConvertTo-SigningContinuationCanonicalJson $component.Value) -or
        (ConvertTo-SigningContinuationCanonicalJson $control) -cne
        (ConvertTo-SigningContinuationCanonicalJson $component.Value.sourceControl)) { throw 'Selected Reports component custody changed.' }
    Assert-ReportsComponentSourceResume $component.Value $control $CurrentSource
    $allowed += @('tools/deploy/reports-component-reuse.mjs','tools/deploy/render-helm-runtime-bundle.mjs','tools/deploy/helm-runtime-bundle-parity.test.mjs')
  }
  $shared = Get-ReviewedReleaseControlFiles $Custody.selectedImages $null
  if($shared){$allowed=@($shared)}
  if ($Existing.source.commit -cne '400a92a6420b3aa30bbd863b5aca9210836048e7' -or
      $control.imageSourceCommit -cne $Existing.source.commit -or $control.executorCommit -cne $CurrentSource.commit -or
      (ConvertTo-SigningContinuationCanonicalJson $control.allowedFiles) -cne (ConvertTo-SigningContinuationCanonicalJson $allowed)) {
    throw 'Selected Runtime exact image/control source admission mismatch.'
  }
  $comparisonSource = if ($shared) { $Custody.selectedImages.reviewedSourceIntegration.sourceAnchor } elseif ($identity) { $identity.Value.executorBase } elseif ($owners) { $owners.Value.topologySourceCommit } elseif ($reportsHold) { $reportsHold.Value.sourceAnchor } elseif ($gateway) { $gateway.Value.gatewaySourceCommit } elseif ($component) { $component.Value.reportsSourceCommit } else { $Existing.source.commit }
  & git -C $repoRoot merge-base --is-ancestor $comparisonSource $CurrentSource.commit
  if ($LASTEXITCODE -ne 0) { throw 'Selected image source must be an ancestor of the pushed control source.' }
  $changed = @(& git -C $repoRoot diff --no-renames --name-only "$comparisonSource..$($CurrentSource.commit)" --)
  if ($LASTEXITCODE -ne 0 -or @($changed | Where-Object { $_ -and $_ -cnotin $allowed }).Count) {
    throw 'Selected Runtime source changed outside exact four reviewed control/chart files.'
  }
  foreach ($name in $allowed) {
    if ((Get-SigningContinuationHash (Join-Path $repoRoot $name)) -cne $control.fileHashes.$name) { throw 'Selected control file pin changed.' }
  }
  # Runtime-only reviewed inputs may be added; every image/infrastructure release input stays exact.
  $runtimeInputPath = 'external/' + [IO.Path]::GetFileName($RuntimeValuesPath)
  if ($RuntimeValuesPath.StartsWith($repoRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    $runtimeInputPath = $RuntimeValuesPath.Substring($repoRoot.Length + 1).Replace('\','/')
  }
  $excluded = @('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', $runtimeInputPath,
    'runtime-values-selection','reviewed-runtime-custody','reviewed-runtime-checker','reviewed-runtime-observer-checker','preserve-admin-runtime')
  if($owners -or $reportsHold){$excluded+=@('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml','deploy/helm/veyviz-hub/values.yaml','cloudbuild.manifest-preflight.yaml')}
  if($shared){$excluded+=@($allowed)}
  if($gateway -and $addition){$excluded+=@('deploy/helm/veyviz-hub/templates/_helpers.tpl')}
  if (@($Existing.config.files | Where-Object { $_.path -ceq $runtimeInputPath }).Count) {
    throw 'New reviewed runtime overlay must not shadow an original release input.'
  }
  $oldFiles = @($Existing.config.files | Where-Object { $_.path -cnotin $excluded })
  $newFiles = @($CurrentConfig.files | Where-Object { $_.path -cnotin $excluded })
  if ((ConvertTo-SigningContinuationCanonicalJson $oldFiles) -cne (ConvertTo-SigningContinuationCanonicalJson $newFiles)) {
    throw 'Selected Runtime changed image/declarative release inputs.'
  }
}

function Invoke-UnsignedRuntimeSelection {
  if (-not $script:runtimeNativeOriginComplete -or $script:runtimeImageSelectionAuthorityPin) { throw 'Unsigned selection requires native origins and no alternate selector.' }
  $directory = Split-Path $runtimeSignedManifestPath -Parent
  $overlay = Join-Path $directory 'selected-image-values.json'
  $tailOverlay = Join-Path $directory 'retained-tailscale-image-values.json'
  $script:reviewedSelectionCheckArguments = @('--unsigned-iteration',$RuntimeIterationPath,'--unsigned-iteration-sha256',$RuntimeIterationSha256,
    '--signed-manifest',$runtimeSignedManifestPath,'--signed-manifest-sha256',(Get-SigningContinuationHash $runtimeSignedManifestPath))
  $result = Invoke-NativeProcess -FilePath 'node' -Arguments (@((Join-Path $repoRoot 'tools/deploy/assert-reviewed-runtime-custody.mjs'),
    '--custody',$ReviewedRuntimeCustodyPath,'--sha256',$ReviewedRuntimeCustodySha256,'--run-id',$RunId,
    '--runtime-values',$RuntimeValuesPath,'--preserve-admin','--prepare-selection','--selection-output',$overlay,'--selection-tail-output',$tailOverlay) + $script:reviewedSelectionCheckArguments)
  if ($result.ExitCode -ne 0) { throw 'Unsigned selected/retained native-origin custody refused.' }
  $descriptor = ($result.Output -join [Environment]::NewLine) | ConvertFrom-Json
  foreach ($pin in @(@{path=$overlay;sha256=$descriptor.sha256},@{path=$tailOverlay;sha256=$descriptor.tailSHA256},@{path=($overlay+'.selection.json');sha256=$descriptor.receiptSHA256})) {
    if ((Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Unsigned overlay output changed.' }
  }
  if ($descriptor.path -cne $overlay -or $descriptor.tailPath -cne $tailOverlay -or $descriptor.receipt -cne ($overlay+'.selection.json')) { throw 'Unsigned overlay output identity changed.' }
  $script:reviewedSelectedImageReceiptPin = [pscustomobject]@{path=$descriptor.receipt;sha256=$descriptor.receiptSHA256}
  $script:reviewedSelectedImageArguments = @('--values',$overlay)
  $script:reviewedSelectedTailImageArguments = @('--values',$tailOverlay)
  $script:reviewedSelectionCheckArguments += @('--selection-overlay',$overlay,'--selection-overlay-sha256',$descriptor.sha256,
    '--selection-tail-overlay',$tailOverlay,'--selection-tail-overlay-sha256',$descriptor.tailSHA256)
}

function Invoke-ReviewedRuntimeImageSelection {
  if ($preview -or -not $ReviewedRuntimeCustodyPath) { return }
  $custody = Get-Content -LiteralPath $ReviewedRuntimeCustodyPath -Raw | ConvertFrom-Json
  if (-not $custody.PSObject.Properties['selectedImages']) { return }
  $null = Assert-ReviewedRuntimeCustody
  if ($RuntimeIterationPath) {
    Invoke-UnsignedRuntimeSelection
    return
  }
  if (-not $script:runtimeSigningProofComplete -or -not $script:runtimeCurrentSigningProof -or $script:runtimeImageSelectionAuthorityPin) {
    throw 'Selected Runtime requires this invocation full38 core proof and no IAM typed selector.'
  }
  $current = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
  $directory = Join-Path $signingEvidenceDir "continuations\$SigningAttemptId\selected-runtime"
  if (Test-Path -LiteralPath $directory) { throw 'Selected Runtime proof directory collision; no retry.' }
  New-Item -ItemType Directory -Path $directory | Out-Null
  $records = @()
  $admittedContinuations = @{}
  foreach ($binding in $custody.selectedImages.retainedProofs) {
    foreach ($pin in @($binding.continuation,$binding.request)) {
      if ((Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Retained native custody changed; lane held.' }
    }
    $historical = Get-Content -LiteralPath $binding.continuation.path -Raw | ConvertFrom-Json
    if ((ConvertTo-SigningContinuationCanonicalJson $historical.validator) -cne (ConvertTo-SigningContinuationCanonicalJson $current.validator) -or
        (ConvertTo-SigningContinuationCanonicalJson $historical.currentSecurityPolicy) -cne (ConvertTo-SigningContinuationCanonicalJson $current.currentSecurityPolicy) -or
        (Get-SigningContinuationHash $historical.validator.path) -cne $historical.validator.sha256 -or
        (Get-SigningContinuationHash $historical.currentSecurityPolicy.path) -cne $historical.currentSecurityPolicy.sha256) {
      throw 'Retained proof must use exact current real validator/security policy; lane held.'
    }
    $jobs = @($historical.jobs | Where-Object { $_.id -ceq $binding.jobId -and $_.key -ceq $binding.key })
    if ($jobs.Count -ne 1 -or @($historical.effectiveRecords).Count -ne 38) {
      throw 'Retained full38 authenticated core admission refused; lane held.'
    }
    if (-not $admittedContinuations.ContainsKey($binding.continuation.sha256)) {
      if ((& $historical.validator.path -Mode Admission -Continuation $historical) -ne $true) { throw 'Retained authenticated core admission refused; lane held.' }
      $admittedContinuations[$binding.continuation.sha256] = $true
    }
    $jobDirectory = Join-Path $directory "$($binding.key)-$($binding.jobId)"
    New-Item -ItemType Directory -Path $jobDirectory | Out-Null
    # Existing readback verifies actual SUCCESS, generation/hash, KMS and current vulnerability policy.
    $actual = Invoke-SigningContinuationReadback -Continuation $historical -Job $jobs[0] -AttemptDirectory $jobDirectory
    if ($actual.status -cne 'SUCCESS' -or $actual.imageRef -cne $jobs[0].record.imageRef) { throw 'Retained actual native proof refused; lane held.' }
    $records += [pscustomobject]@{ record=$jobs[0].record;jobId=$jobs[0].id;continuation=$binding.continuation;request=$binding.request;coreAdmission=$true;coreProof=$true;actual=$actual }
  }
  $proofPath = Join-Path $directory 'core-proof.actual.json'
  Write-SigningContinuationImmutable $proofPath ([ordered]@{custodySHA256=$ReviewedRuntimeCustodySha256;
    currentContinuation=[ordered]@{path=$SigningContinuationPath;sha256=$SigningContinuationSha256};currentProof=$script:runtimeCurrentSigningProof;retainedRecords=$records})
  $script:reviewedSelectionCheckArguments = @('--selection-proof',$proofPath,'--selection-proof-sha256',(Get-SigningContinuationHash $proofPath),
    '--signed-manifest',$runtimeSignedManifestPath,'--signed-manifest-sha256',(Get-SigningContinuationHash $runtimeSignedManifestPath))
  $overlay = Join-Path $directory 'selected-image-values.json'
  $tailOverlay = Join-Path $directory 'retained-tailscale-image-values.json'
  $result = Invoke-NativeProcess -FilePath 'node' -Arguments (@((Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs'),
    '--custody',$ReviewedRuntimeCustodyPath,'--sha256',$ReviewedRuntimeCustodySha256,'--run-id',$RunId,
    '--runtime-values',$RuntimeValuesPath,'--preserve-admin','--prepare-selection','--selection-output',$overlay,'--selection-tail-output',$tailOverlay) + $script:reviewedSelectionCheckArguments)
  if ($result.ExitCode -ne 0) { throw 'Selected Runtime effective image custody refused; lane held.' }
  $descriptor = ($result.Output -join [Environment]::NewLine) | ConvertFrom-Json
  if ($descriptor.path -cne $overlay -or (Get-SigningContinuationHash $overlay) -cne $descriptor.sha256 -or
      $descriptor.tailPath -cne $tailOverlay -or (Get-SigningContinuationHash $tailOverlay) -cne $descriptor.tailSHA256 -or
      $descriptor.receipt -cne ($overlay + '.selection.json') -or (Get-SigningContinuationHash $descriptor.receipt) -cne $descriptor.receiptSHA256) { throw 'Selected/retained image overlay output identity changed.' }
  $script:reviewedSelectedImageReceiptPin = [pscustomobject]@{path=$descriptor.receipt;sha256=$descriptor.receiptSHA256}
  $script:reviewedSelectedImageArguments = @('--values',$overlay)
  $script:reviewedSelectedTailImageArguments = @('--values',$tailOverlay)
  $script:reviewedSelectionCheckArguments += @('--selection-overlay',$overlay,'--selection-overlay-sha256',$descriptor.sha256)
  $script:reviewedSelectionCheckArguments += @('--selection-tail-overlay',$tailOverlay,'--selection-tail-overlay-sha256',$descriptor.tailSHA256)
}

function Assert-ReviewedSelectedDeployment {
  if (-not $script:reviewedSelectionCheckArguments.Count) { return }
  $postArguments = @()
  if ($RuntimeIterationPath) {
    if (-not $script:runtimePreEffectAdmissionPin) { throw 'Unsigned post-effect verification requires this attempt native pre-effect admission.' }
    $postArguments = @('--pre-effect-admission',$script:runtimePreEffectAdmissionPin.path,'--pre-effect-admission-sha256',$script:runtimePreEffectAdmissionPin.sha256,
      '--runtime-attempt',$script:runtimePreEffectAttemptPin.path,'--runtime-attempt-sha256',$script:runtimePreEffectAttemptPin.sha256)
  }
  Invoke-NativeCommand -Stage 'Runtime' -FilePath 'node' -Arguments (@((Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs'),
    '--custody',$ReviewedRuntimeCustodyPath,'--sha256',$ReviewedRuntimeCustodySha256,'--run-id',$RunId,
    '--runtime-values',$RuntimeValuesPath,'--preserve-admin','--check-selected-deployed') + $script:reviewedSelectionCheckArguments + $postArguments)
}
function Get-SigningContinuationObjectByteReuse {
  param($Continuation, $Job, [string]$Uri, $Metadata)
  $property = $Continuation.PSObject.Properties['authenticatedObjectByteReuse']
  if (-not $property) { return $null }
  $entries = @($property.Value | Where-Object { $_.key -ceq $Job.key -and $_.id -ceq $Job.id })
  if (-not $entries.Count) { return $null }
  if ($entries.Count -ne 1) { throw 'Duplicate authenticated object byte custody.' }
  $entry = $entries[0]
  foreach ($pin in @($entry.request, $entry.report)) {
    if ($pin.sha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Authenticated object byte custody changed.' }
  }
  $request = Get-Content -LiteralPath $entry.request.path -Raw | ConvertFrom-Json
  $report = Get-Content -LiteralPath $entry.report.path -Raw | ConvertFrom-Json
  if ((ConvertTo-SigningContinuationCanonicalJson $request.job) -cne (ConvertTo-SigningContinuationCanonicalJson $Job) -or
      $report.mode -cne 'Proof' -or $report.authenticatedReadOnly -ne $true -or $report.allAdmitted -ne $true -or
      @($report.results).Count -ne 1) { throw 'Authenticated object byte receipt/job mismatch.' }
  $row = $report.results[0]; $proof = $row.proof
  if ($row.id -cne $Job.id -or $row.key -cne $Job.key -or $row.nativeStatus -cne 'SUCCESS' -or
      $row.admitted -ne $true -or $row.nativeProofEligible -ne $true -or $proof.buildId -cne $Job.id -or
      $proof.imageRef -cne $Job.record.imageRef -or $proof.originBuildId -cne $Job.record.originBuildId -or
      $proof.signingConfigDigest -cne $Job.signingConfigDigest -or $proof.security.nativeBuildId -cne $Job.id -or $proof.kmsVerification.nativeBuildId -cne $Job.id -or
      $proof.kmsVerification.atBuildTime -ne $true -or @($proof.objects).Count -ne 3 -or @($request.objects).Count -ne 3) { throw 'Authenticated object byte proof binding mismatch.' }
  if ($proof.currentPolicySHA256 -cne $Continuation.currentSecurityPolicy.sha256 -or
      [DateTimeOffset]$proof.security.expiresAt -le [DateTimeOffset]::UtcNow) { return $null }
  $captured = @($request.objects | Where-Object uri -CEQ $Uri)
  $authenticated = @($proof.objects | Where-Object uri -CEQ $Uri)
  if ($captured.Count -ne 1 -or $authenticated.Count -ne 1) { return $null }
  $object = $captured[0]; $trusted = $authenticated[0]
  if ($trusted.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $object.sha256 -cne $trusted.sha256 -or
      $object.generation -cne $trusted.generation -or $object.md5 -cne $trusted.md5) { throw 'Authenticated object byte request/proof mismatch.' }
  if ([string]$Metadata.generation -cne $trusted.generation -or $Metadata.md5_hash -cne $trusted.md5) { return $null }
  $expectedUri = "gs://$($Metadata.bucket)/$($Metadata.name)"
  if ($Uri -cne $expectedUri) { return $null }
  $bytes = [IO.File]::ReadAllBytes($object.contentPath)
  if ((Get-SigningContinuationHash $object.contentPath) -cne $trusted.sha256 -or
      [Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($bytes)) -cne $trusted.md5) { throw 'Authenticated object byte content changed.' }
  return [pscustomobject]@{contentPath=$object.contentPath; sha256=$trusted.sha256; custody=$entry}
}
function Invoke-SigningContinuationReadback {
  param($Continuation, $Job, [string]$AttemptDirectory)
  Assert-SigningContinuationJob $Continuation $Job
  $buildPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).describe.json"
  Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('builds', 'describe', $Job.id, "--project=$project", "--region=$region", '--format=json') -OutputPath $buildPath
  $build = Get-Content -LiteralPath $buildPath -Raw | ConvertFrom-Json
  if ($build.id -cne $Job.id -or $build.projectId -cne $project -or $build.name -cne "projects/687844045024/locations/$region/builds/$($Job.id)" -or $build.serviceAccount -cne $Continuation.serviceAccount) { throw 'Signing native Cloud Build identity mismatch.' }
  foreach ($property in $Job.substitutions.PSObject.Properties) {
    $actual = $build.substitutions.PSObject.Properties[$property.Name]
    if ($null -eq $actual -or [string]$actual.Value -cne [string]$property.Value) { throw "Signing native substitution mismatch: $($property.Name)." }
  }
  $retired = Get-SigningContinuationRetiredSubmission $Continuation $Job
  if ($retired) {
    if ($build.status -cnotin @('FAILURE','EXPIRED','SUCCESS')) { throw 'Retired signing submission requires authenticated terminal FAILURE, queue-only EXPIRED or superseded SUCCESS.' }
    $submitted = Get-Content -LiteralPath $retired.nativeSubmit.path -Raw | ConvertFrom-Json
    if (@($submitted.steps).Count -eq 0 -or @($build.steps).Count -ne @($submitted.steps).Count) { throw 'Retired signing native step inputs changed.' }
    for ($index = 0; $index -lt @($submitted.steps).Count; $index++) {
      foreach ($field in @('id','name','args','env','entrypoint','waitFor','script','secretEnv','volumes','dir','timeout','allowFailure','allowExitCodes')) {
        $expectedField = $submitted.steps[$index].PSObject.Properties[$field]; $actualField = $build.steps[$index].PSObject.Properties[$field]
        $expectedValue = if ($expectedField) { $expectedField.Value } else { $null }
        $actualValue = if ($actualField) { $actualField.Value } else { $null }
        if (($expectedValue | ConvertTo-Json -Compress -Depth 20) -cne ($actualValue | ConvertTo-Json -Compress -Depth 20)) { throw 'Retired signing native step inputs changed.' }
      }
    }
    if ($build.status -ceq 'SUCCESS' -and @($build.steps | Where-Object { -not $_.PSObject.Properties['status'] -or $_.status -cne 'SUCCESS' -or ($_.PSObject.Properties['exitCode'] -and $null -ne $_.exitCode -and $_.exitCode -ne 0) }).Count) { throw 'Retired signing native successful build has incomplete steps.' }
    if ($build.status -ceq 'EXPIRED') {
      $created = [DateTimeOffset]::MinValue; $finished = [DateTimeOffset]::MinValue
      if ($build.queueTtl -cnotmatch '^([0-9]+(?:\.[0-9]{1,9})?)s$') { throw 'Retired signing EXPIRED requires native queue-expiration evidence.' }
      $queueSeconds = [decimal]$Matches[1]
      if ($queueSeconds -le 0 -or -not [DateTimeOffset]::TryParse([string]$build.createTime, [ref]$created) -or
          -not [DateTimeOffset]::TryParse([string]$build.finishTime, [ref]$finished) -or
          ($finished - $created).TotalSeconds -lt $queueSeconds -or
          ($build.PSObject.Properties['startTime'] -and $build.startTime -cne $build.finishTime) -or
          $build.PSObject.Properties['timing'] -or $build.PSObject.Properties['results']) { throw 'Retired signing EXPIRED requires native queue expiration with no execution.' }
      foreach ($step in @($build.steps)) {
        if ($step.PSObject.Properties['status'] -and $step.status -cne 'QUEUED') { throw 'Retired signing EXPIRED has executed or unknown step status.' }
        foreach ($field in @('timing','pullTiming','exitCode','startTime','finishTime','outputs')) {
          if ($step.PSObject.Properties[$field]) { throw 'Retired signing EXPIRED has native step execution evidence.' }
        }
      }
    }
    return [pscustomobject]@{key=$Job.key;buildId=$Job.id;status="RETIRED_$($build.status)";nativeStatus=$build.status;buildPath=$buildPath;buildSHA256=(Get-SigningContinuationHash $buildPath);proof=$null;proofEligible=$false;retryEligible=$false}
  }
  if ($build.status -ne 'SUCCESS') { return [pscustomobject]@{ key=$Job.key; buildId=$Job.id; status=$build.status; proof=$null } }
  if (-not @($build.steps).Count -or @($build.steps | Where-Object { $_.status -ne 'SUCCESS' }).Count) { throw 'Signing native successful build has incomplete steps.' }
  $objects = @()
  foreach ($name in @('image-sbom.cdx.json', 'image-provenance.json', 'image-vulnerabilities.json')) {
    $uri = "gs://$($Job.substitutions._EVIDENCE_BUCKET)/$($Job.substitutions._EVIDENCE_PREFIX)/$name"
    $metadataPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).$name.object.json"
    Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('storage', 'objects', 'describe', $uri, '--format=json') -OutputPath $metadataPath
    $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    if ([string]$metadata.generation -notmatch '^\d+$' -or -not $metadata.md5_hash -or $metadata.bucket -cne $Job.substitutions._EVIDENCE_BUCKET -or $metadata.name -cne "$($Job.substitutions._EVIDENCE_PREFIX)/$name") { throw 'Signing authenticated object identity/generation/hash missing.' }
    $contentPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).$name"
    $reuse = Get-SigningContinuationObjectByteReuse $Continuation $Job $uri $metadata
    if ($reuse) { [IO.File]::Copy($reuse.contentPath, $contentPath, $false) }
    else { Invoke-NativeCommand -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('storage', 'cp', "$uri#$($metadata.generation)", $contentPath, '--quiet') }
    $content = [IO.File]::ReadAllBytes($contentPath)
    if ([Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($content)) -cne $metadata.md5_hash) { throw 'Signing authenticated object content hash mismatch.' }
    if ($reuse -and (Get-SigningContinuationHash $contentPath) -cne $reuse.sha256) { throw 'Copied authenticated object byte hash changed.' }
    $objects += [pscustomobject]@{reuseCustody=$(if ($reuse) { $reuse.custody } else { $null }); uri=$uri; generation=[string]$metadata.generation; md5=$metadata.md5_hash; sha256=(Get-SigningContinuationHash $contentPath); metadataPath=$metadataPath; contentPath=$contentPath}
  }
  $verified = & $Continuation.validator.path -Mode Proof -Continuation $Continuation -Job $Job -BuildPath $buildPath -Objects $objects
  if ($verified -ne $true) { throw 'Signing authenticated security/policy proof refused.' }
  return [pscustomobject]@{key=$Job.key; imageRef=$Job.record.imageRef; originBuildId=$Job.record.originBuildId; classification=$Job.record.classification; kmsKey=$Job.substitutions._KMS_KEY_REF; buildId=$Job.id; status='SUCCESS'; sourceRevision=$Job.substitutions._SOURCE_REVISION; releaseConfigDigest=$Job.substitutions._RELEASE_CONFIG_DIGEST; currentSecurityPolicy=$Continuation.currentSecurityPolicy; validator=$Continuation.validator; objects=$objects; buildPath=$buildPath; buildSHA256=(Get-SigningContinuationHash $buildPath)}
}
function Invoke-ReportsComponentQueue {
  param($Continuation, $Jobs, $Readbacks, [bool]$ReadOnly, [string]$Directory, [string]$Label)
  $component = $Continuation.reportsComponentReuse
  if ($component.signingBatch.phase -ceq 'remaining-eight') {
    $report = @($Continuation.effectiveRecords | Where-Object key -CEQ 'reports-service')
    $same = @($Jobs | Where-Object { (ConvertTo-SigningContinuationCanonicalJson $_.record) -ceq (ConvertTo-SigningContinuationCanonicalJson $report[0]) })
    $qualified = @($Readbacks | Where-Object { $_.status -ceq 'SUCCESS' -and $_.buildId -cin $same.id })
    if ($same.Count -ne 1 -or $qualified.Count -ne 1) { throw 'Remaining eight require the actual new Reports authenticated security proof first.' }
  }
  $helper = Join-Path $repoRoot 'tools/deploy/reports-component-reuse.mjs'
  if ((Get-SigningContinuationHash $helper) -cne $component.helper.sha256) { throw 'Component queue helper pin changed.' }
  $requestPath = Join-Path $Directory "$Label.component-queue.json"
  Write-SigningContinuationImmutable $requestPath ([ordered]@{
    records=@($Continuation.effectiveRecords); jobs=@($Jobs); readbacks=@($Readbacks)
    eligibleKeys=@($Continuation.newEligibleKeys); deferredKeys=@($Continuation.deferredKeys)
    readOnly=$ReadOnly; sourceDefault=$Continuation.originalSourceCommit
  })
  $text = & node '--max-old-space-size=128' $helper '--select-signing-queue' $requestPath (Get-SigningContinuationHash $requestPath)
  if ($LASTEXITCODE -ne 0) { throw 'Component exact native queue/no-retry/ledger refused.' }
  return (($text -join [Environment]::NewLine) | ConvertFrom-Json)
}
function Invoke-SigningContinuation {
  param([switch]$ReadOnly)
  $c = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
  if ($SigningAttemptId -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$') { throw 'Signing requires a new immutable attempt id.' }
  $attemptDirectory = Join-Path $signingEvidenceDir "continuations\$SigningAttemptId"
  if (Test-Path -LiteralPath $attemptDirectory) { throw 'Signing attempt id already exists; choose a new attempt.' }
  New-Item -ItemType Directory -Path $attemptDirectory | Out-Null
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'admission.json') $c
  $jobs = @($c.jobs)
  $imported = $c.PSObject.Properties['importedSelectedProofs']
  if ($imported) {
    foreach ($selection in @($imported.Value)) {
      $null = Get-SigningContinuationImportedSelection $c $selection.job
      Assert-SigningContinuationJob $c $selection.job
      $jobs += $selection.job
    }
  }
  # Intent is persisted before submit. If native capture returned but the process died
  # before the wrapper was written, recover its ID from that capture; never submit twice.
  foreach ($file in @(Get-ChildItem -LiteralPath $signingEvidenceDir -Filter '*.planned.json' -Recurse -File | Where-Object { $_.FullName.StartsWith((Join-Path $signingEvidenceDir 'continuations')) })) {
    $job = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $nativePath = $file.FullName.Replace('.planned.json', '.native-submit.json')
    if (-not (Test-Path -LiteralPath $nativePath)) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $submitted = Get-Content -LiteralPath $nativePath -Raw | ConvertFrom-Json
    if (-not $submitted.id) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $job.id = [string]$submitted.id
    Assert-SigningContinuationJob $c $job
    $known = @($jobs | Where-Object { $_.id -ceq $job.id })
    if ($known.Count -gt 1 -or ($known.Count -eq 1 -and ($known[0].key -cne $job.key -or
        (ConvertTo-SigningContinuationCanonicalJson $known[0].record) -cne (ConvertTo-SigningContinuationCanonicalJson $job.record) -or
        (ConvertTo-SigningContinuationCanonicalJson $known[0].substitutions) -cne (ConvertTo-SigningContinuationCanonicalJson $job.substitutions) -or
        $known[0].signingConfigDigest -cne $job.signingConfigDigest))) { throw 'Signing discovered native ID has inconsistent prior submission bindings.' }
    if ($known.Count -eq 0) { $jobs += $job }
  }
  $null = Assert-SigningContinuationBatch $c $jobs
  $readbacks = @(); $errors = @()
  if (-not $ReadOnly -and $c.executorConfigDigest -notin $c.acceptedSigningConfigDigests) { throw 'Signing current executor config digest is not admitted for new jobs.' }
  $retainedReadbacks = @{}
  if ($SigningRetainedProofIndexPath -or $SigningRetainedProofIndexSha256) {
    if (-not $SigningRetainedProofIndexPath -or $SigningRetainedProofIndexSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $SigningRetainedProofIndexPath) -cne $SigningRetainedProofIndexSha256) { throw 'Signing retained proof index pin mismatch.' }
    $index = Get-Content -LiteralPath $SigningRetainedProofIndexPath -Raw | ConvertFrom-Json
    if ($index.schema -ne 2 -or $index.kind -cne 'authenticated-successful14') { throw 'Signing requires the typed successful14 retained proof index.' }
    $checkDirectory = Join-Path $attemptDirectory 'retained-proof-check'
    $descriptorText = & $c.validator.path -Mode Check -Continuation $c -RetainedProofIndex $SigningRetainedProofIndexPath -RetainedProofIndexSha256 $SigningRetainedProofIndexSha256 -OutputDirectory $checkDirectory
    $descriptor = ($descriptorText -join "`n") | ConvertFrom-Json
    $reportPath = Join-Path $checkDirectory 'report.json'
    if ([IO.Path]::GetFullPath($descriptor.receipt) -cne [IO.Path]::GetFullPath($reportPath) -or $descriptor.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $reportPath) -cne $descriptor.sha256) { throw 'Signing retained proof check receipt mismatch.' }
    $report = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json
    $successful = @($report.results | Where-Object { $_.admitted -eq $true })
    $failed = @($report.results | Where-Object { $_.admitted -ne $true })
    $failedJob = @($c.jobs | Where-Object { $_.key -ceq 'keycloak' })
    if ($report.schema -ne 1 -or $report.mode -cne 'Check' -or $report.authenticatedReadOnly -ne $true -or $report.originalRecords -ne 38 -or $report.submittedIds -ne 15 -or $report.newNativeIdReads -ne 0 -or $report.admittedReuses -ne 14 -or $report.nativeProofEligibleReuses -ne 14 -or $report.nativeSuccesses -ne 14 -or $report.rootExecutorAdmissionPending -ne $false -or $report.allAdmitted -ne $false -or @($report.results).Count -ne 15 -or $successful.Count -ne 14 -or @($successful.id | Sort-Object -Unique).Count -ne 14 -or $failed.Count -ne 1 -or $failedJob.Count -ne 1 -or $failed[0].id -cne $failedJob[0].id -or $failed[0].key -cne 'keycloak' -or $failed[0].nativeStatus -cne 'FAILURE' -or $failed[0].historicalOnly -ne $true -or $failed[0].nativeProofEligible -ne $false -or $failed[0].blocker -cne 'native_signing_not_success') { throw 'Signing retained proof check requires exactly14 admitted and original failed history.' }
    foreach ($row in $successful) {
      $matched = @($c.jobs | Where-Object { $_.id -ceq $row.id -and $_.key -ceq $row.key })
      $requestPath = Join-Path $checkDirectory "$($row.key).proof.request.json"
      $request = Get-Content -LiteralPath $requestPath -Raw | ConvertFrom-Json
      if ($matched.Count -ne 1 -or $row.nativeStatus -cne 'SUCCESS' -or $row.nativeProofEligible -ne $true -or $row.proof.buildId -cne $row.id -or $row.proof.imageRef -cne $matched[0].record.imageRef -or $row.proof.originBuildId -cne $matched[0].record.originBuildId -or $row.proof.signingConfigDigest -cne $matched[0].signingConfigDigest -or $row.proof.currentPolicySHA256 -cne $c.currentSecurityPolicy.sha256 -or [DateTimeOffset]$row.proof.security.expiresAt -le [DateTimeOffset]::UtcNow -or $row.proof.kmsVerification.nativeBuildId -cne $row.id -or $row.proof.kmsVerification.atBuildTime -ne $true -or (ConvertTo-SigningContinuationCanonicalJson $request.continuation) -cne (ConvertTo-SigningContinuationCanonicalJson $c) -or (ConvertTo-SigningContinuationCanonicalJson $request.job) -cne (ConvertTo-SigningContinuationCanonicalJson $matched[0]) -or @($request.objects).Count -ne 3 -or @($row.proof.objects).Count -ne 3) { throw 'Signing retained proof native record/current admission binding mismatch.' }
      foreach ($object in @($request.objects)) {
        $proofObject = @($row.proof.objects | Where-Object { $_.uri -ceq $object.uri })
        if ($proofObject.Count -ne 1 -or $proofObject[0].generation -cne $object.generation -or $proofObject[0].sha256 -cne $object.sha256 -or $proofObject[0].md5 -cne $object.md5 -or (Get-SigningContinuationHash $object.contentPath) -cne $object.sha256) { throw 'Signing retained authenticated object binding mismatch.' }
      }
      $job = $matched[0]
      $retainedReadbacks[$job.id] = [pscustomobject]@{key=$job.key; imageRef=$job.record.imageRef; originBuildId=$job.record.originBuildId; classification=$job.record.classification; kmsKey=$job.substitutions._KMS_KEY_REF; buildId=$job.id; status='SUCCESS'; sourceRevision=$job.substitutions._SOURCE_REVISION; releaseConfigDigest=$job.substitutions._RELEASE_CONFIG_DIGEST; currentSecurityPolicy=$c.currentSecurityPolicy; validator=$c.validator; objects=@($request.objects); buildPath=$request.buildPath; buildSHA256=(Get-SigningContinuationHash $request.buildPath); retainedProofCheck=[pscustomobject]@{path=$reportPath;sha256=$descriptor.sha256}}
    }
    $retainedReadbacks[$failedJob[0].id] = [pscustomobject]@{key='keycloak';buildId=$failedJob[0].id;status='FAILURE';proof=$null}
    Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'retained-cache-selection.json') ([pscustomobject]@{index=[pscustomobject]@{path=$SigningRetainedProofIndexPath;sha256=$SigningRetainedProofIndexSha256};check=[pscustomobject]@{path=$reportPath;sha256=$descriptor.sha256};admitted=14;historicalFailures=1})
  }
  foreach ($job in $jobs) {
    try { $readbacks += $(if ($retainedReadbacks.ContainsKey($job.id)) { $retainedReadbacks[$job.id] } else { Invoke-SigningContinuationReadback $c $job $attemptDirectory }) }
    catch { $errors += "$($job.id): $($_.Exception.Message)" }
  }
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'prior-readbacks.json') ([pscustomobject]@{results=$readbacks; errors=$errors})
  if ($errors.Count) { throw 'Signing prior submitted proofs refused; all submitted IDs were attempted before any new job.' }
  $proofs = @(); $pending = @(); $toSubmit = @()
  $selectiveBatch = $null -ne $c.PSObject.Properties['deferredKeys']
  $componentBatch = $null -ne $c.PSObject.Properties['reportsComponentReuse']
  if ($componentBatch) {
    $queue = Invoke-ReportsComponentQueue $c $jobs $readbacks $ReadOnly $attemptDirectory 'before-submit'
    $proofs = @($queue.proofs); $pending = @($queue.pending); $toSubmit = @($queue.toSubmit)
  } else {
  foreach ($record in @($c.effectiveRecords)) {
    $same = @($jobs | Where-Object { (ConvertTo-SigningContinuationCanonicalJson $_.record) -ceq (ConvertTo-SigningContinuationCanonicalJson $record) })
    $sameIds = @($same | ForEach-Object { $_.id })
    $successful = @($readbacks | Where-Object { $_.status -eq 'SUCCESS' -and $_.buildId -in $sameIds })
    if ($successful.Count) { $proofs += $successful[-1]; continue }
    if ($selectiveBatch -and $record.key -cin $c.deferredKeys) { $pending += $record.key; continue }
    if ($selectiveBatch -and -not $ReadOnly) {
      $prior = @($readbacks | Where-Object { $_.buildId -cin $sameIds })
      if ($same.Count -ne 1 -or $same[0].id -cnotin $c.retryBuildIds -or $prior.Count -ne 1 -or $prior[0].status -cne 'EXPIRED') { throw 'Signing selective retry requires exactly one authenticated EXPIRED prior submission; another attempt is exhausted or pending.' }
    }
    if (@($readbacks | Where-Object { $_.buildId -in $sameIds -and $_.status -in @('PENDING','QUEUED','WORKING') }).Count) { $pending += $record.key; continue }
    if ($ReadOnly) { $pending += $record.key; continue }
    if ($record.key -notin $c.newEligibleKeys -or @($same | Where-Object { $_.id -notin $c.retryBuildIds }).Count) { throw "Signing record $($record.key) is not admitted for a new attempt." }
    $toSubmit += $record
  }
  }
  if ($selectiveBatch -and $toSubmit.Count -gt $c.submissionBudget) { throw 'Signing selective submission budget exceeded.' }
  # Resolve eligibility for the entire remaining set before the first paid signing job.
  foreach ($record in $toSubmit) {
    $recordRevision = Resolve-RecordSourceRevision -RunSourceRevision $c.originalSourceCommit -Record $record
    $configDigest = $c.executorConfigDigest
    $subs = [ordered]@{_IMAGE_REF=$record.imageRef; _KMS_KEY_REF=$c.kmsKey; _SOURCE_URI=$c.sourceUri; _SOURCE_REVISION=$recordRevision; _ORIGIN_BUILD_ID=$record.originBuildId; _IMAGE_CLASSIFICATION=$record.classification; _MIRRORED_SOURCE=$record.mirroredSource; _RELEASE_SERVICE_ACCOUNT=$c.serviceAccount; _RELEASE_CONFIG_DIGEST=$configDigest; _EVIDENCE_BUCKET=$c.evidenceBucket; _EVIDENCE_PREFIX="release-evidence/$RunId/continuations/$SigningAttemptId/$($record.key)"}
    if ($record.classification -ceq 'derived-support') { $subs._BASE_IMAGE_REF=$record.baseImageRef; $subs._ORIGIN_RELEASE_CONFIG_DIGEST=$record.releaseConfigDigest }
    $submissionPath = Join-Path $attemptDirectory "$($record.key).native-submit.json"
    $job = [pscustomobject]@{key=$record.key; id=''; record=$record; substitutions=[pscustomobject]$subs; signingConfigDigest=$configDigest}
    Write-SigningContinuationImmutable (Join-Path $attemptDirectory "$($record.key).planned.json") $job
    Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('builds','submit','--no-source',"--project=$project", "--region=$region", "--service-account=$($c.serviceAccount)", "--config=$signingCloudBuildConfigPath", "--substitutions=$(($subs.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ',')", '--async','--format=json','--quiet') -OutputPath $submissionPath
    $submission = Get-Content -LiteralPath $submissionPath -Raw | ConvertFrom-Json
    if (-not $submission.id) { throw 'Signing submit identity is ambiguous; refuse automatic retry.' }
    $job.id = [string]$submission.id
    Write-SigningContinuationImmutable (Join-Path $attemptDirectory "$($record.key).submitted.json") $job
    $result = Invoke-SigningContinuationReadback $c $job $attemptDirectory
    $jobs += $job; $readbacks += $result
    if ($result.status -eq 'SUCCESS') { $proofs += $result } else { $pending += $record.key }
  }
  if ($componentBatch) {
    $queue = Invoke-ReportsComponentQueue $c $jobs $readbacks $ReadOnly $attemptDirectory 'after-submit'
    $proofs = @($queue.proofs); $pending = @($queue.pending)
  }
  $output = [pscustomobject]@{schema=1; admissionSha256=$SigningContinuationSha256; original=$c.original; replacements=$c.replacements; attempt=$SigningAttemptId; effectiveRecords=$c.effectiveRecords; proofs=$proofs; pending=$pending; completed=($proofs.Count -eq 38 -and @($proofs.key | Sort-Object -Unique).Count -eq 38)}
  if ($componentBatch) {
    Add-Member -InputObject $output -NotePropertyName historicalJobs -NotePropertyValue @($jobs)
    Add-Member -InputObject $output -NotePropertyName historicalReadbacks -NotePropertyValue @($readbacks)
    Add-Member -InputObject $output -NotePropertyName effectiveLedger -NotePropertyValue $queue.effectiveLedger
    if ($output.completed -and @($output.effectiveLedger).Count -ne 38) { throw 'Reports complete effective native ledger requires38 exact IDs.' }
  }
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'result.json') $output
  if (-not $output.completed) { throw 'Signing continuation is incomplete; Runtime remains refused.' }
  return $output
}
function Invoke-RetainedRuntime38 {
  param($Continuation)
  if ($SigningAttemptId -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$') { throw 'Runtime retained38 requires a new immutable output attempt.' }
  $attemptDirectory = Join-Path $signingEvidenceDir "continuations\$SigningAttemptId"
  if (Test-Path -LiteralPath $attemptDirectory) { throw 'Runtime retained38 output attempt already exists.' }
  $jobs = @($Continuation.jobs)
  foreach ($selection in @($Continuation.importedSelectedProofs)) {
    $null = Get-SigningContinuationImportedSelection $Continuation $selection.job
    Assert-SigningContinuationJob $Continuation $selection.job
    $jobs += $selection.job
  }
  foreach ($file in @(Get-ChildItem -LiteralPath $signingEvidenceDir -Filter '*.planned.json' -Recurse -File | Where-Object { $_.FullName.StartsWith((Join-Path $signingEvidenceDir 'continuations')) })) {
    $job = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $nativePath = $file.FullName.Replace('.planned.json', '.native-submit.json')
    if (-not (Test-Path -LiteralPath $nativePath)) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $submitted = Get-Content -LiteralPath $nativePath -Raw | ConvertFrom-Json
    if (-not $submitted.id) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $job.id = [string]$submitted.id
    Assert-SigningContinuationJob $Continuation $job
    $known = @($jobs | Where-Object { $_.id -ceq $job.id })
    if ($known.Count -gt 1 -or ($known.Count -eq 1 -and ($known[0].key -cne $job.key -or
        (ConvertTo-SigningContinuationCanonicalJson $known[0].record) -cne (ConvertTo-SigningContinuationCanonicalJson $job.record) -or
        (ConvertTo-SigningContinuationCanonicalJson $known[0].substitutions) -cne (ConvertTo-SigningContinuationCanonicalJson $job.substitutions) -or
        $known[0].signingConfigDigest -cne $job.signingConfigDigest))) { throw 'Signing discovered native ID has inconsistent prior submission bindings.' }
    if ($known.Count -eq 0) { $jobs += $job }
  }
  $null = Assert-SigningContinuationBatch $Continuation $jobs
  $jobsPath = Join-Path $signingEvidenceDir "$SigningAttemptId.retained38.jobs.json"
  $requestPath = Join-Path $signingEvidenceDir "$SigningAttemptId.retained38.request.json"
  Write-SigningContinuationImmutable $jobsPath @($jobs)
  $checkerPath = Join-Path $repoRoot 'tools\deploy\assert-retained-runtime38.mjs'
  Write-SigningContinuationImmutable $requestPath ([ordered]@{
    mode='RuntimeReadOnly'; mixedSuccessful14=$false; runId=$RunId
    manifest=[ordered]@{path=$RuntimeRetainedClosurePath;sha256=$RuntimeRetainedClosureSha256}
    continuation=[ordered]@{path=$SigningContinuationPath;sha256=$SigningContinuationSha256}
    custody=[ordered]@{path=$ReviewedRuntimeCustodyPath;sha256=$ReviewedRuntimeCustodySha256}
    jobs=[ordered]@{path=$jobsPath;sha256=(Get-SigningContinuationHash $jobsPath)}
    executorCommit=$Continuation.executorCommit; configDigest=$Continuation.executorConfigDigest
    outputAttempt=$SigningAttemptId; outputDirectory=$attemptDirectory
  })
  $text = & node --max-old-space-size=128 $checkerPath $requestPath
  if ($LASTEXITCODE -ne 0) { throw 'Runtime retained38 whole proof/history/current admission refused.' }
  $descriptor = ($text -join "`n") | ConvertFrom-Json
  $receiptPath = Join-Path $attemptDirectory 'retained38-check.json'
  if ([IO.Path]::GetFullPath($descriptor.receipt) -cne [IO.Path]::GetFullPath($receiptPath) -or
      $descriptor.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $receiptPath) -cne $descriptor.sha256) { throw 'Runtime retained38 checker receipt pin mismatch.' }
  $receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
  if ($receipt.kind -cne 'authenticated-completed38-runtime-check' -or $receipt.completed -ne $true -or
      $receipt.currentContinuation.sha256 -cne $SigningContinuationSha256 -or $receipt.manifest.sha256 -cne $RuntimeRetainedClosureSha256 -or
      $receipt.custody.sha256 -cne $ReviewedRuntimeCustodySha256 -or $receipt.executorCommit -cne $Continuation.executorCommit -or
      $receipt.configDigest -cne $Continuation.executorConfigDigest -or @($receipt.admittedProofs).Count -ne 38 -or $receipt.nativeHistory -ne 85 -or
      $receipt.newNativeReads -ne 0 -or $receipt.newJobs -ne 0 -or $receipt.newScans -ne 0 -or $receipt.runtimeEffects -ne 0 -or
      $receipt.outputAttempt -cne $SigningAttemptId -or [IO.Path]::GetFullPath($receipt.outputDirectory) -cne [IO.Path]::GetFullPath($attemptDirectory) -or
      (Get-SigningContinuationHash $receipt.result.path) -cne $receipt.result.sha256) { throw 'Runtime retained38 checker current binding mismatch.' }
  $script:runtimeImageSelectionAuthorityPin = $receipt.runtimeSelectionAuthority
  $script:retainedRuntimeCheckerReceiptPin = [ordered]@{path=$receiptPath;sha256=$descriptor.sha256}
  $script:retainedRuntimeSourceAdmissionSha256 = $receipt.sourceContinuation.sha256
  $script:retainedRuntimeOutputDirectory = $attemptDirectory
  return Get-Content -LiteralPath $receipt.result.path -Raw | ConvertFrom-Json
}


function Invoke-StrictRuntimeImageSelection {
  param([ValidateSet('prepare','before-helm','after-helm')][string]$Mode,
    [ValidateSet('prepare','pre-observer','pre-upgrade','post-upgrade')][string]$InvocationId,
    [string]$RenderArgumentsPath = '', [string]$RenderArgumentsSha256 = '')
  if ($preview -or -not $script:runtimeImageSelectionAuthorityPin) { return }
  if ($Mode -ceq 'before-helm' -and ($RenderArgumentsSha256 -cnotmatch '^[a-f0-9]{64}$' -or
    (Get-SigningContinuationHash $RenderArgumentsPath) -cne $RenderArgumentsSha256)) {
    throw 'Reviewed Runtime render arguments original pin changed before selection.'
  }
  $checkerPath = Join-Path $repoRoot 'tools\deploy\assert-retained-runtime38.mjs'
  $requestPath = Join-Path $script:retainedRuntimeOutputDirectory ("runtime-selection-$InvocationId.request.json")
  Write-SigningContinuationImmutable $requestPath ([ordered]@{
    phase=$Mode;invocationId=$InvocationId;authority=$script:runtimeImageSelectionAuthorityPin
    renderArguments=$(if ($Mode -ceq 'before-helm') { [ordered]@{path=$RenderArgumentsPath;sha256=$RenderArgumentsSha256} } else { $null })
    continuation=[ordered]@{path=$SigningContinuationPath;sha256=$SigningContinuationSha256}
    retainedReceipt=$script:retainedRuntimeCheckerReceiptPin;checkerPath=$checkerPath
  })
  $text = & node '--max-old-space-size=128' $checkerPath '--runtime-selection' $requestPath
  if ($LASTEXITCODE -ne 0) { throw 'Strict IAM/Audit runtime selection refused.' }
  $descriptor = ($text -join [Environment]::NewLine) | ConvertFrom-Json
  $directory = Join-Path $script:retainedRuntimeOutputDirectory 'runtime-selection'
  foreach ($pair in @(@($descriptor.receipt,'selection.json'),@($descriptor.hubOverlay,'image-values.json'),@($descriptor.tailOverlay,'tailscale-image-values.json'))) {
    if (-not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($pair[0]),[IO.Path]::GetFullPath((Join-Path $directory $pair[1])))) { throw 'Runtime selection output path changed.' }
  }
  if ((Get-SigningContinuationHash $descriptor.receipt) -cne $descriptor.sha256) { throw 'Runtime selection output pin changed.' }
  if ($Mode -ceq 'prepare') {
    $script:imageOverlayPath=$descriptor.hubOverlay
    $script:tailscaleImageOverlayPath=$descriptor.tailOverlay
    $script:runtimeSelectedManifestPath=$descriptor.receipt
  }
}

function Assert-SigningContinuationRuntimeImages {
  param($Continuation, $Proof, [string]$SourceAdmissionSha256 = $SigningContinuationSha256, [string]$OutputDirectory = '')
  if (-not $Proof.completed -or $Proof.admissionSha256 -cne $SourceAdmissionSha256 -or
      (ConvertTo-SigningContinuationCanonicalJson $Proof.effectiveRecords) -cne (ConvertTo-SigningContinuationCanonicalJson $Continuation.effectiveRecords)) { throw 'Runtime signing continuation record set mismatch.' }
  foreach ($pin in @($Continuation.runtimeInputs.firstPartyBuild, $Continuation.runtimeInputs.externalBuild, $Continuation.runtimeInputs.externalEvidence)) {
    if ($pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Runtime effective native origin/build input missing or mismatched.' }
  }
  $attemptDirectory = if ($OutputDirectory) { $OutputDirectory } else { Join-Path $signingEvidenceDir "continuations\$($Proof.attempt)" }
  $component = $Continuation.PSObject.Properties['reportsComponentReuse']
  $runtimeManifest = Join-Path $attemptDirectory $(if ($component) { 'runtime-origin-image-manifest.json' } else { 'runtime-effective-image-manifest.json' })
  Invoke-NativeCommand -Stage 'Runtime' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\generate-image-signing-manifest.mjs'),
    '--build', $Continuation.runtimeInputs.firstPartyBuild.path,
    '--external-build', $Continuation.runtimeInputs.externalBuild.path,
    '--external-evidence', $Continuation.runtimeInputs.externalEvidence.path, '--out', $runtimeManifest)
  $rendered = Get-Content -LiteralPath $runtimeManifest -Raw | ConvertFrom-Json
  if (@($rendered.records).Count -ne 38 -or @($rendered.records.key | Sort-Object -Unique).Count -ne 38) { throw 'Runtime requires exactly 38 effective image records.' }
  if ($component) {
    $request = Join-Path $attemptDirectory 'runtime-component-manifest-check.json'
    Write-SigningContinuationImmutable $request ([ordered]@{
      continuation=[ordered]@{path=$SigningContinuationPath;sha256=$SigningContinuationSha256}
      manifest=[ordered]@{path=$runtimeManifest;sha256=(Get-SigningContinuationHash $runtimeManifest)};proof=$Proof
    })
    $helper = Join-Path $repoRoot 'tools/deploy/reports-component-reuse.mjs'
    if ((Get-SigningContinuationHash $helper) -cne $component.Value.helper.sha256) { throw 'Component runtime helper pin changed.' }
    & node '--max-old-space-size=128' $helper '--verify-runtime-manifest' $request (Get-SigningContinuationHash $request)
    if ($LASTEXITCODE -ne 0) { throw 'Component generated origin/38-proof ledger mismatch.' }
    # Preserve the historical blank fields after comparing their authenticated actual origins.
    $rendered.records = $Continuation.effectiveRecords
    $runtimeManifest = Join-Path $attemptDirectory 'runtime-effective-image-manifest.json'
    Write-SigningContinuationImmutable $runtimeManifest $rendered
  }
  foreach ($expected in @($Continuation.effectiveRecords)) {
    $match = @($rendered.records | Where-Object { $_.key -ceq $expected.key })
    if ($match.Count -ne 1) { throw 'Runtime effective image record missing.' }
    $fields = @('imageRef','classification','originBuildId','sourceRevision','releaseConfigDigest','mirroredSource')
    if ($expected.classification -ceq 'derived-support') { $fields += 'baseImageRef' }
    foreach ($field in $fields) {
      $left = $match[0].PSObject.Properties[$field]; $right = $expected.PSObject.Properties[$field]
      if ([string]$(if ($left) { $left.Value }) -cne [string]$(if ($right) { $right.Value })) { throw "Runtime effective image/origin mismatch for $($expected.key): $field." }
    }
  }
  # Both existing image renderers consume these same checked native inputs.
  $script:firstPartyBuildPath = $Continuation.runtimeInputs.firstPartyBuild.path
  $script:externalBuildPath = $Continuation.runtimeInputs.externalBuild.path
  $script:externalEvidencePath = $Continuation.runtimeInputs.externalEvidence.path
  $script:imageOverlayPath = Join-Path $attemptDirectory 'image-values.yaml'
  $script:tailscaleImageOverlayPath = Join-Path $attemptDirectory 'tailscale-image-values.yaml'
  $script:runtimeSignedManifestPath = $runtimeManifest
}

function Invoke-ReleaseImageSigning {
  param([string]$SourceRevision, [string]$SourceUri, [string]$ReleaseServiceAccount, [string]$ReleaseConfigDigest, [string]$EvidenceBucket, [switch]$InitialOriginSigning)
  if ($SigningContinuationPath) {
    if (-not $preview) { $null = Invoke-SigningContinuation }
    return
  }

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
  # The typed Cloud controller occupies two of staging's four public-pool CPUs.
  $batchSize = if ($InitialOriginSigning) { 1 } else { 5 }
  for ($offset = 0; $offset -lt $records.Count; $offset += $batchSize) {
    $batch = @($records | Select-Object -Skip $offset -First $batchSize)
    $submitted = [System.Collections.Generic.List[object]]::new()
    foreach ($record in $batch) {
      $submissionPath = Join-Path $signingEvidenceDir "$($record.key).submitted.json"
      $evidencePrefix = "release-evidence/$RunId/$($record.key)"
      # The RECORD's commit, not the run's, when the manifest carries one. The reasoning and
      # the tests live with the function in operator-assertion-rotation.ps1.
      $recordSourceRevision = Resolve-RecordSourceRevision -RunSourceRevision $SourceRevision -Record $record
      $substitutions = @(
        "_IMAGE_REF=$($record.imageRef)",
        "_KMS_KEY_REF=$kmsKeyRef",
        "_SOURCE_URI=$SourceUri",
        "_SOURCE_REVISION=$recordSourceRevision",
        "_ORIGIN_BUILD_ID=$($record.originBuildId)",
        "_IMAGE_CLASSIFICATION=$($record.classification)",
        "_MIRRORED_SOURCE=$($record.mirroredSource)",
        "_RELEASE_SERVICE_ACCOUNT=$ReleaseServiceAccount",
        "_RELEASE_CONFIG_DIGEST=$ReleaseConfigDigest",
        "_EVIDENCE_BUCKET=$EvidenceBucket",
        "_EVIDENCE_PREFIX=$evidencePrefix"
      ) -join ','
      if ($record.classification -ceq 'derived-support') { $substitutions += ",_BASE_IMAGE_REF=$($record.baseImageRef),_ORIGIN_RELEASE_CONFIG_DIGEST=$($record.releaseConfigDigest)" }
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
      $submitted.Add([pscustomobject]@{
        Record = $record; BuildId = [string]$submission.id; EvidencePrefix = $evidencePrefix
        SourceRevision = $recordSourceRevision
      })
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
        sourceRevision = $item.SourceRevision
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
  $script:runtimeSigningProofComplete = $false
  if ($SigningContinuationPath) {
    if ($preview) { return }
    $continuation = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
    if ($RuntimeRetainedClosurePath) {
      $proof = Invoke-RetainedRuntime38 $continuation
      Assert-SigningContinuationRuntimeImages -Continuation $continuation -Proof $proof -SourceAdmissionSha256 $script:retainedRuntimeSourceAdmissionSha256 -OutputDirectory $script:retainedRuntimeOutputDirectory
    } else {
      $proof = Invoke-SigningContinuation -ReadOnly
      Assert-SigningContinuationRuntimeImages -Continuation $continuation -Proof $proof
    }
    $script:runtimeSigningProofComplete = $true
    $script:runtimeCurrentSigningProof = $proof
    return
  }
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

# THE SMTP RELAY ACCOUNT LOGIN, supplied per run instead of committed.
#
# Brevo authenticates an ACCOUNT RELAY LOGIN, which is not the address mail is sent
# from. Until 2026-08-14 the environment input carried a field called `smtpUser` that
# held the From address, and it rendered into `runtimePlaceholders.alerts-smtp-user`,
# which is the SMTP_USER of BOTH iam-service and alerts-service. Measured against
# smtp-relay.brevo.com:587, that pair answers `535 5.7.8 Authentication failed`, so
# neither service could send at all. reports-service was unaffected only because it
# reads its login from a mounted Secret Manager value rather than from the profile.
#
# The login is a credential half and must not enter the tree, so the generated profile
# now renders `alerts-smtp-user: ''` and the value arrives here, from the same private
# config that already supplies every relay password. It is the value Terraform pushes
# to <prefix>-reports-smtp-user, which is the one login this cell has.
#
# Run-scoped for the same reason the operator-assertion overrides above are: it changes
# no tracked file, so the source commit and release-config digest are untouched and a
# RunId resume still works.
#
# It is masked out of printed output. The first version of this change accepted the leak
# on the grounds that a login is only the username half -- and the repository's own
# `no private-config value reaches a -DryRun transcript` test failed it. The test was
# right: see $script:RedactedPrivateValues above. The KEY is never passed on a command
# line by this script at all. The login does still reach the Helm release's stored values
# on the cluster, exactly as the address it replaces already did.
if ($privateConfig -and ($selectedPhases -contains 'Runtime')) {
  $relayLoginSecretName = "$secretPrefix-reports-smtp-user"
  $relayLoginProperty = $privateConfig.RuntimeSecretValueOverrides.PSObject.Properties[$relayLoginSecretName]
  $relayLogin = if ($null -eq $relayLoginProperty) { '' } else { ([string]$relayLoginProperty.Value).Trim() }
  if (-not $relayLogin) {
    # Read-PrivateConfig already requires this name, so reaching here means the required
    # list changed. Refuse anyway: an empty login renders SMTP_USER empty, which makes
    # iam-service write a realm SMTP block with auth off and alerts-service disable email
    # silently. Both are failures that look like a green deploy.
    throw ("Private config has no usable value for $relayLoginSecretName. That is the SMTP " +
      'relay account login, and both iam-service and alerts-service take their SMTP_USER ' +
      'from it. Without it the operator-realm bootstrap invitation cannot be sent and the ' +
      'post-upgrade hook fails the release.')
  }
  if ($relayLogin -match '[,=]') {
    # Same reasoning as the rotation overrides above: this is rendered into one Helm
    # --set-string, which splits on ',' and on '='. A login containing either would be
    # silently rewritten into a different override.
    throw ("The SMTP relay account login in the private config contains ',' or '=', which a " +
      'Helm --set-string silently splits on. Nothing was applied.')
  }
  $script:RedactedPrivateValues += $relayLogin
  $rotationHelmOverrides += @(
    '--set-string', "runtimePlaceholders.alerts-smtp-user=$relayLogin"
  )
}

if ($ReviewedRuntimeCustodyPath) {
  $reviewedRuntime = Assert-ReviewedRuntimeCustody
  $chartPath = [string]$reviewedRuntime.chartPath
  $runtimeChartArguments = @('--chart', $chartPath, '--release', $release)
}

foreach ($requiredPath in @($backendPath, $tfvarsPath, $baseValuesPath, $productValuesPath,
    $ProjectBootstrapTfvarsPath, $tailscaleValuesPath, $firstPartyCloudBuildConfigPath, $webPreflightCloudBuildConfigPath, $externalCloudBuildConfigPath,
    $signingCloudBuildConfigPath, $manifestPreflightCloudBuildConfigPath, $targetRendererPath) | Where-Object { $_ }) {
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
if ($project -ceq 'veyviz-staging' -and -not $SourceRepositoryResource) {
  throw 'Staging preflight requires -SourceRepositoryResource; use the staging deployment wrapper.'
}
# The web-build preflight below is the only step that shells out to npx. Asserted here with the
# others so a machine without it refuses by name, rather than failing mid-preflight with a raw
# PowerShell "command not found" that names nothing an operator can act on.
#
# DELIBERATELY ABOVE THE HELM PAIR, not between it. `deploy-orchestrator-contract.test.mjs` pins
# `Assert-Tool 'helm'` and `Assert-HelmMajorVersion -Minimum 4` as ADJACENT lines, so that nobody
# can assert helm exists without also asserting its major version. Inserting here first split that
# pair and reddened the gate; the gate is right and this line moved.
if (-not $SourceRepositoryResource) { Assert-Tool 'npx' }
Assert-Tool 'helm'
Assert-HelmMajorVersion -Minimum 4

if ($selectedPhases -contains 'Builds' -and -not $DerivedSupportImages -and -not $SourceRepositoryResource) {
  # Cloud Build builds the web image last. Compile locally before paid Builds work; web imports
  # Contracts and Shared from dist, so preserve the image's Contracts -> Shared -> Web order.
  #
  # PUSH-LOCATION IS LOAD-BEARING, NOT TIDINESS. Every other native call in this file is absolute --
  # `Join-Path $repoRoot ...` or `-chdir=` -- so the script has never cared which directory it was
  # invoked from. These builds resolve the pnpm workspace from the PROCESS working directory, and a
  # review measured the consequence: invoked by absolute path from C:\Users\rahul, pnpm walked that
  # tree instead and exited 127 (`EPERM ... scandir '...\.gstack'`). Without this, a deploy that
  # works today starts failing for a reason that names neither the deploy nor the web app.
  Push-Location -LiteralPath $repoRoot
  try {
    Invoke-NativeCommand -Stage 'Preflight' -FilePath 'npx' -Arguments @(
      'pnpm@9.12.3', '--filter', '@veyviz/contracts', 'run', 'build'
    )
    Invoke-NativeCommand -Stage 'Preflight' -FilePath 'npx' -Arguments @(
      'pnpm@9.12.3', '--filter', '@veyviz/shared', 'run', 'build'
    )
    Invoke-NativeCommand -Stage 'Preflight' -FilePath 'npx' -Arguments @(
      'pnpm@9.12.3', '--filter', '@veyviz/web', 'run', 'build'
    )
  }
  finally {
    # In `finally` so a failed build still restores the caller's directory rather than leaving the
    # session somewhere it did not ask to be.
    Pop-Location
  }
}

if ($project -ceq 'veyviz-staging') {
  # Validate the current pushed executor, before a held RunId can restore its older image source/config.
  $manifestPreflightSource = Get-SourceProvenance -RequirePushed -InitialSigning:([bool]$InitialSigningOriginsPath)
  $manifestPreflightConfig = Get-ReleaseConfigSnapshot
  Invoke-RemoteManifestPreflight -SourceRevision $manifestPreflightSource.commit -ConfigDigest $manifestPreflightConfig.digest
} else {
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
}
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
Initialize-ReleaseRun -InitialSigning:([bool]$InitialSigningOriginsPath)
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
if ($InitialSigningOriginsPath) { $terraformReadPhases += 'Signing' }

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
      # NOT `-CreateGlobalEdge $false`. That is right for a greenfield cell and destroys the
      # public front door on one that already has an edge; -CreateGlobalEdgeFromState reads
      # the state and answers false for the first case and true for the second. See
      # foundation-edge-selection.ps1.
      Invoke-TerraformPlanGate -Stage $currentPhase -CreateGlobalEdgeFromState `
        -PublishMongoServiceUris $true -PlanEvidencePath $foundationPlanEvidencePath `
        -PlanMetadataPath $foundationPlanMetadataPath -PrivateConfig $privateConfig
    }
    'Builds' {
      $derivedBaseline = if ($DerivedSupportImages) { Read-DerivedSupportBaseline } else { $null }
      if ($RetainedDerivedSupportPath) { Assert-RetainedDerivedSupport }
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
      # exactly HEAD instead, and -SourceRepositoryResource hands it no local
      # bytes at all and names the connected repository plus the commit, so
      # Google fetches the source itself. See each switch's own comment for why.
      #
      # Note that --config is read from LOCAL disk by gcloud in every one of the
      # three modes, including this one - the build steps are inlined into the
      # submitted Build message rather than fetched. That is not a provenance
      # hole: Get-SourceProvenance -RequirePushed has already refused a dirty
      # worktree, so the local cloudbuild.images.yaml IS the committed one, and
      # $script:releaseConfigSnapshot.digest pins its bytes into the build.
      if ($SourceRepositoryResource -and $UseGitArchiveSource) {
        throw 'Builds cannot combine -SourceRepositoryResource with -UseGitArchiveSource; the first uploads nothing and the second uploads a tarball.'
      }
      $firstPartySource = $repoRoot
      $firstPartySourceArguments = @("--gcs-source-staging-dir=$sourceStagingDir")
      if ($SourceRepositoryResource) {
        $expectedResourcePattern = '^projects/{0}/locations/{1}/connections/[^/]+/repositories/[^/]+$' -f `
          [regex]::Escape($project), [regex]::Escape($region)
        if ($SourceRepositoryResource -notmatch $expectedResourcePattern) {
          throw "Builds requires -SourceRepositoryResource to name a repository in project $project and region $region; got '$SourceRepositoryResource'."
        }
        # The revision is the SAME commit the provenance manifest pinned, by SHA,
        # not a branch name - so a push landing mid-deploy cannot move what gets
        # built out from under the RunId.
        $firstPartySource = $SourceRepositoryResource
        $firstPartySourceArguments = @("--revision=$sourceRevision")
        Write-Output "Builds source: connected repository $SourceRepositoryResource at $sourceRevision (nothing uploaded from this machine)"
      } elseif ($UseGitArchiveSource) {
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
      if ($DerivedSupportImages) {
        $derivedConfig = Join-Path $repoRoot 'cloudbuild.tailscale-derived.yaml'
        $derivedBuildPath = Join-Path $artifactDir 'cloudbuild-tailscale-derived.json'
        Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments (@(
          'builds','submit',$firstPartySource,"--project=$project","--region=$region","--service-account=$releaseServiceAccount"
        ) + $firstPartySourceArguments + @("--config=$derivedConfig","--substitutions=$firstPartySubstitutions",'--format=json','--quiet')) -OutputPath $derivedBuildPath
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),
          '--baseline',$derivedBaseline.externalEvidence.path,'--external-build',$derivedBaseline.externalBuild.path,
          '--build',$derivedBuildPath,'--config',$derivedConfig,'--registry',$registry,
          '--source-revision',$sourceRevision,'--release-config-digest',$script:releaseConfigSnapshot.digest,'--out',$externalEvidencePath
        )
        [IO.File]::Copy($derivedBaseline.firstPartyBuild.path,$firstPartyBuildPath,$false)
        [IO.File]::Copy($derivedBaseline.externalBuild.path,$externalBuildPath,$false)
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\generate-image-signing-manifest.mjs'),
          '--build',$firstPartyBuildPath,'--external-build',$externalBuildPath,'--external-evidence',$externalEvidencePath,'--out',$signingManifestPath
        )
        Write-Host 'Two derived support digests captured. Fresh scans/signing and explicit continuation admission remain required.'
        break
      }
      # $null means the full committed config, which is what has always shipped and what
      # -IncrementalBuilds off always produces.
      $imageBuildSet = Get-ImageBuildSet -SourceRevision $sourceRevision
      if ($ExpectedBuildImages) {
        $expectedImages = @($ExpectedBuildImages.Split(',') | ForEach-Object { $_.Trim() } | Sort-Object)
        $actualImages = if ($imageBuildSet) { @($imageBuildSet.build | Sort-Object) } else { @() }
        if (-not $imageBuildSet -or $imageBuildSet.fullRebuild -or
            ($expectedImages -join ',') -cne ($actualImages -join ',')) {
          throw "Build image set differs from reviewed set '$ExpectedBuildImages'; no build submitted."
        }
      }
      if ($SourceRepositoryResource) {
        Invoke-RemoteWebPreflight -SourceRevision $sourceRevision -ReleaseServiceAccount $releaseServiceAccount `
          -SourceArguments $firstPartySourceArguments
      }
      $submittedConfigPath = $firstPartyCloudBuildConfigPath
      $submittedBuildPath = $firstPartyBuildPath
      if (-not $imageBuildSet -or @($imageBuildSet.build) -contains 'keycloak') {
        # Use the admitted commit's immutable base, rather than the historical Cloud Build default.
        # Preview provenance uses the literal <HEAD>; only Execute has an admitted SHA.
        $keycloakSourceRevision = if ($preview) { 'HEAD' } else { $sourceRevision }
        $keycloakDockerfile = & git -C $repoRoot show "${keycloakSourceRevision}:docker/keycloak/Dockerfile"
        if ($LASTEXITCODE -ne 0) { throw 'Cannot read the admitted Keycloak Dockerfile; no build submitted.' }
        $keycloakBaseMatches = [regex]::Matches(($keycloakDockerfile -join "`n"), '(?m)^ARG KEYCLOAK_BASE_IMAGE=(quay\.io/keycloak/keycloak@sha256:[a-f0-9]{64})\r?$')
        if ($keycloakBaseMatches.Count -ne 1) { throw 'Keycloak requires exactly one immutable base ARG; no build submitted.' }
        $keycloakBaseImage = $keycloakBaseMatches[0].Groups[1].Value
        $firstPartySubstitutions += ",_KEYCLOAK_BASE_IMAGE=$keycloakBaseImage"
        Write-Output "Keycloak source base: $keycloakBaseImage at $sourceRevision"
      }
      if ($imageBuildSet) {
        # Deletion only: `--narrow-config` drops reused steps, images, and their unused
        # substitutions; it rewrites no retained step, so `_RELEASE_CONFIG_DIGEST` pins the COMMITTED
        # config - still describes every step this submission runs. The gate asserts that byte
        # identity rather than trusting it.
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          (Join-Path $repoRoot 'tools\deploy\compute-image-build-set.mjs'),
          '--narrow-config', $imageBuildSetPath, '--out', $narrowCloudBuildConfigPath
        )
        $submittedConfigPath = $narrowCloudBuildConfigPath
        $submittedBuildPath = $narrowFirstPartyBuildPath
      }
      Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments (@(
        'builds', 'submit', $firstPartySource, "--project=$project", "--region=$region",
        "--service-account=$releaseServiceAccount"
      ) + $firstPartySourceArguments + @(
        "--config=$submittedConfigPath", "--substitutions=$firstPartySubstitutions",
        '--format=json', '--quiet'
      )) -OutputPath $submittedBuildPath
      if ($imageBuildSet) {
        # Everything downstream - the Helm image overlay, the signing manifest, and Runtime's
        # own regeneration - reads $firstPartyBuildPath, so the reused digests are merged into
        # THAT file rather than special-cased at each reader. The merge carries each reused
        # image's own commit in `imageOrigins`, which is what makes the carried digest
        # attributable to the commit that actually produced it.
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          (Join-Path $repoRoot 'tools\deploy\merge-first-party-build-evidence.mjs'),
          '--narrow', $submittedBuildPath, '--reuse', $imageBuildSetPath,
          '--registry', $registry, '--out', $firstPartyBuildPath
        )
      }
      Invoke-NativeCapture -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
        'builds', 'submit', '--no-source', "--project=$project", "--region=$region",
        "--service-account=$releaseServiceAccount",
        "--config=$externalCloudBuildConfigPath", "--substitutions=$externalSubstitutions",
        '--format=json', '--quiet'
      ) -OutputPath $externalBuildPath
      Convert-ExternalBuildEvidence
      if ($RetainedDerivedSupportPath) {
        Assert-RetainedDerivedSupport
        $effectiveExternalEvidencePath = Join-Path $artifactDir 'external-image-evidence-derived.json'
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),
          '--retained',$RetainedDerivedSupportPath,'--baseline',$externalEvidencePath,'--external-build',$externalBuildPath,'--out',$effectiveExternalEvidencePath
        )
        $externalEvidencePath = $effectiveExternalEvidencePath
        Save-RetainedDerivedSelection
      }
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-helm-image-values.mjs'),
        '--build', $firstPartyBuildPath, '--external', $externalEvidencePath,
        '--registry', $registry, '--out', $imageOverlayPath
      )
      if (-not $SkipImageSigning) {
        Invoke-ReleaseImageSigning -SourceRevision $sourceRevision `
          -SourceUri $buildSource.remoteUrl `
          -ReleaseServiceAccount $releaseServiceAccount `
          -ReleaseConfigDigest $script:releaseConfigSnapshot.digest -EvidenceBucket $evidenceBucket
      }
    }
    'Signing' {
      # No image Builds submissions, local web compilation or Terraform state mutation.
      if ($InitialSigningOriginsPath) {
        Initialize-InitialSigningOrigins
        if ($preview) {
          $releaseServiceAccount = "projects/$project/serviceAccounts/$releaseServiceAccountId@$project.iam.gserviceaccount.com"
          $evidenceBucket = $releaseEvidenceBucket
          $fallbackSource = $script:sourceProvenance.commit
        } else {
          $releaseServiceAccount = Get-NativeValue -Stage 'Signing' -FilePath 'terraform' -Arguments @("-chdir=$terraformDir",'output','-raw','cloud_build_release_service_account_resource')
          $evidenceBucket = Get-NativeValue -Stage 'Signing' -FilePath 'terraform' -Arguments @("-chdir=$terraformDir",'output','-raw','cloud_build_release_evidence_bucket')
          $fallbackSource = $script:initialSigningFallbackSourceRevision
          if ($releaseServiceAccount -cne "projects/$project/serviceAccounts/$releaseServiceAccountId@$project.iam.gserviceaccount.com" -or
              $evidenceBucket -cne $releaseEvidenceBucket -or $fallbackSource -cnotmatch '^[a-f0-9]{40}$') { throw 'Initial signing release account, bucket or native fallback source changed.' }
        }
        Invoke-ReleaseImageSigning -SourceRevision $fallbackSource -SourceUri $script:sourceProvenance.remoteUrl `
          -ReleaseServiceAccount $releaseServiceAccount -ReleaseConfigDigest $script:releaseConfigSnapshot.digest -EvidenceBucket $evidenceBucket -InitialOriginSigning
      } else { Invoke-ReleaseImageSigning }
    }
    'Runtime' {
      Assert-Artifact -Path $firstPartyBuildPath -Description 'first-party Cloud Build evidence'
      Assert-Artifact -Path $externalEvidencePath -Description 'external image mirror evidence'
      if (-not $SkipImageSigning) {
        Assert-ReleaseImageSigningEvidence
      }

      Invoke-NativeCapture -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-json', 'helm_runtime_values'
      ) -OutputPath $terraformRuntimePath
      Invoke-NativeCapture -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        ('-chdir=' + $terraformDir), 'output', '-json', 'helm_media_runtime_values'
      ) -OutputPath $terraformMediaRuntimePath
      Invoke-NativeCapture -Stage $currentPhase -FilePath 'terraform' -Arguments @(
        "-chdir=$terraformDir", 'output', '-json', 'tailscale_operator_runtime'
      ) -OutputPath $tailscaleRuntimePath
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-terraform-helm-runtime-values.mjs'),
        '--input', $terraformRuntimePath, '--media-input', $terraformMediaRuntimePath,
        '--out', $runtimeOverlayPath
      )
      Invoke-UnsignedRuntimeImages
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
      if (-not $SkipImageSigning) {
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
          '--max-old-space-size=128',(Join-Path $repoRoot 'tools\deploy\merge-derived-support-evidence.mjs'),'--assert-rendered',
          '--build',$firstPartyBuildPath,'--external-build',$externalBuildPath,'--external-evidence',$externalEvidencePath,
          '--manifest',$runtimeSignedManifestPath,'--image-values',$imageOverlayPath,'--tailscale-values',$tailscaleImageOverlayPath
        )
      }
      Invoke-StrictRuntimeImageSelection -Mode prepare -InvocationId prepare
      Invoke-ReviewedRuntimeImageSelection
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
        (Join-Path $repoRoot 'tools\deploy\generate-tailscale-runtime-values.mjs'),
        '--input', $tailscaleRuntimePath, '--out', $tailscaleRuntimeOverlayPath,
        '--project', $project, '--secret-prefix', $secretPrefix
      )

      # A chart that requires a Secret Manager secret which does not exist must fail HERE,
      # not fifteen minutes later as a rolled-back release. On 2026-08-14 the chart mounted
      # <prefix>-iam-operator-bootstrap-secret into iam-service through the CSI driver; the
      # secret was absent, the pod never became ready, and Helm reverted the release.
      # Terraform declares that secret and only the Foundation phase applies Terraform, so a
      # chart change can require a secret no phase of this run creates.
      #
      # This line and not an earlier one:
      #  - the Preflight block runs on every -Execute invocation including -Phase Foundation,
      #    where the secret legitimately does not exist yet, and cannot see the runtime
      #    overlay that supplies project-id and secret-prefix;
      #  - validate-helm-runtime-chart.mjs runs AFTER `helm upgrade --install
      #    tailscale-operator`, whose own chart mounts two Secret Manager secrets by CSI and
      #    waits 20m - already too late for the admin plane.
      # Here all three generated overlays exist, gcloud is authenticated, and the first helm
      # call of the run is still 40-odd lines below.
      #
      # $rotationHelmOverrides sits INSIDE the hub group on purpose. It carries
      # `--set operatorRealmBootstrap.enabled=true`, which turns on the workload whose secret
      # caused the incident; appended after the tailscale --chart it would apply to the wrong
      # chart and this gate would look straight past the thing it exists for.
      #
      # NOT fenced behind -DryRun. Invoke-NativeCommand already short-circuits on $preview,
      # so a rehearsal prints the planned line and checks nothing. Stated rather than sold as
      # a win: -DryRun can never answer "would this deploy fail on a missing secret".
      #
      # KNOWN CONSEQUENCE, named rather than left to be found. The tailscale upgrade below is
      # deliberately DEFERRED - a dead admin plane must not stop the product upgrade. This
      # check is not: one invocation covers both charts and a missing tailscale OAuth secret
      # now stops the product rollout too. Deferring it would buy nothing, because the
      # tailscale upgrade would then still run and still spend its 20m timeout on the same
      # missing mount. Both charts' secrets come from the same Terraform in the same
      # Foundation apply, so the operator's remedy is identical either way.
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments (@(
          (Join-Path $repoRoot 'tools\deploy\assert-required-secrets-exist.mjs'),
          '--project', $project,
          '--concurrency', '1',
          '--target-tfvars', $tfvarsPath,
          '--out', (Join-Path $runtimeArtifactDir 'required-secrets.json'),
          '--chart', $chartPath, '--release', $release, '--namespace', $namespace,
          '--values', $baseValuesPath, '--values', $productValuesPath
        ) + $runtimeValuesArguments + @(
          '--values', $runtimeOverlayPath, '--values', $imageOverlayPath,
          '--set-string', 'mongodb.auth.phase=enforced',
          '--set-string', 'mongodb.networkPolicy.mode=clients'
        ) + $script:reviewedSelectedImageArguments + $rotationHelmOverrides + @(
          '--chart', $tailscaleChartPath, '--release', 'tailscale-operator',
          '--namespace', 'tailscale',
          '--values', $tailscaleValuesPath, '--values', $tailscaleImageOverlayPath,
          '--values', $tailscaleRuntimeOverlayPath
        ) + $script:reviewedSelectedTailImageArguments)

      # A relay credential that cannot authenticate must fail HERE too, for the same
      # reason the secret-existence gate above exists: the alternative is finding out
      # from a rolled-back release. assert-required-secrets-exist.mjs proves the secret
      # EXISTS; it cannot prove the value inside it is accepted by the relay, and on
      # 2026-08-14 every SMTP secret this cell needs existed while two of the three
      # services could not authenticate with any of them.
      #
      # It renders the same chart with the same values and overrides this run will
      # install, reads the SMTP_USER each service will actually get, fetches the matching
      # password from Secret Manager, and performs a real AUTH against the configured
      # relay. It never delivers a message and never prints a credential.
      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments (@(
          (Join-Path $repoRoot 'tools\deploy\assert-smtp-relay-auth.mjs'),
          '--project', $project,
          '--secret-prefix', $secretPrefix,
          '--out', (Join-Path $runtimeArtifactDir 'smtp-relay-auth.json'),
          '--chart', $chartPath, '--release', $release, '--namespace', $namespace,
          '--values', $baseValuesPath, '--values', $productValuesPath
        ) + $runtimeValuesArguments + @(
          '--values', $runtimeOverlayPath, '--values', $imageOverlayPath
        ) + $script:reviewedSelectedImageArguments + $rotationHelmOverrides)

      $temporaryRenderedManifestPath = Join-Path ([System.IO.Path]::GetTempPath()) `
        "$project-render-$PID-$([guid]::NewGuid().ToString('N')).yaml"
      $temporaryDeployedManifestPath = Join-Path ([System.IO.Path]::GetTempPath()) `
        "$project-deployed-render-$PID-$([guid]::NewGuid().ToString('N')).yaml"
      $reviewedRenderArgumentsPath = ''
      $reviewedRenderArgumentsSha256 = ''
      try {
        Invoke-NativeCommand -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
          'container', 'clusters', 'get-credentials', $cluster,
          "--location=$clusterLocation", "--project=$project", '--quiet'
        )
        # One switch, one meaning: this run does not auto-roll-back. The rollback flag implies
        # a wait, so dropping it must not drop the wait -- both calls below already ask for
        # --wait explicitly, and the run still fails loudly on a failed upgrade. It simply
        # fails WHERE it failed rather than reverting to a revision that may be unpullable.
        #
        # T4-11, measured on the helm this machine actually invokes (v4.1.4): `--atomic` no
        # longer appears in `helm upgrade --help` at all and passing it prints
        # "Flag --atomic has been deprecated, use --rollback-on-failure instead". It still
        # works today as a hidden alias, which is exactly the kind of thing that stops working
        # in a patch release and takes a deploy with it. `--rollback-on-failure` is the
        # supported spelling and means the same thing.
        #
        # The wait is NOT lost. In helm 4 `--wait` became a WaitStrategy whose default when
        # the flag is ABSENT is `hookOnly` and whose value when the flag is given bare is
        # `watcher` -- so the explicit `--wait` on both calls below still waits for resources,
        # and `--rollback-on-failure` would default it to `watcher` anyway. Keep both explicit:
        # the pinned test that proves the wait is spelled out is the reason a recovery run
        # cannot silently stop waiting.
        $atomicArguments = if ($DisableAtomicRollback) { @() } else { @('--rollback-on-failure') }
        if ($DisableAtomicRollback) {
          Write-Output "[$currentPhase] --rollback-on-failure is DISABLED for this run: a failed upgrade will stop, not roll back."
        }
        if ($ReviewedRuntimeCustodyPath) {
          $reviewedRuntime = Assert-ReviewedRuntimeCustody
          $reviewedRuntimeStageAdmission = Read-PinnedRuntimeStageAdmission
          $reviewedRuntimeOverrides = $rotationHelmOverrides
          $reviewedTurnNonce = if ($PreserveAdminRuntime) { $reviewedRuntime.turnReconcileNonce } else { $RunId }
          $reviewedMongoNonce = if ($PreserveAdminRuntime) { $reviewedRuntime.mongoRolloutNonce } else { "$RunId-enforced" }
          $reviewedRuntimeOverrides += @('--set-string', "machineIngress.turnTcpProxy.reconcileNonce=$reviewedTurnNonce")
          $reviewedKid = $null
          if (-not $PSBoundParameters.ContainsKey('OperatorAssertionActiveKid')) {
            $reviewedKid = Get-DeployedOperatorAssertionKid
            if ($reviewedKid) { $reviewedRuntimeOverrides += @('--set-string', "tenancy.operatorAssertionActiveKid=$reviewedKid") }
          }
          # Use regenerated overlays and the exact final overrides, before either Helm effect.
          $reviewedRenderArguments = [ordered]@{
            hub = @('template', $release, $chartPath, '--dry-run=server', '--is-upgrade', '--namespace', $namespace,
              '--values', $baseValuesPath, '--values', $productValuesPath) + $runtimeValuesArguments + @(
              '--values', $runtimeOverlayPath, '--values', $imageOverlayPath) + $script:reviewedSelectedImageArguments + $reviewedRuntimeOverrides + @(
              '--set-string', 'mongodb.auth.phase=enforced', '--set-string', 'mongodb.networkPolicy.mode=clients',
              '--set-string', "mongodb.auth.rolloutNonce=$reviewedMongoNonce")
            tailscale = @('template', 'tailscale-operator', $tailscaleChartPath, '--dry-run=server', '--is-upgrade', '--namespace', 'tailscale',
              '--values', $tailscaleValuesPath, '--values', $tailscaleImageOverlayPath, '--values', $tailscaleRuntimeOverlayPath) + $script:reviewedSelectedTailImageArguments
          }
          $reviewedRenderArgumentsPin = Write-ReviewedRuntimeRenderArguments -Document $reviewedRenderArguments
          if ($reviewedRenderArgumentsPin) {
            $reviewedRenderArgumentsPath = $reviewedRenderArgumentsPin.path
            $reviewedRenderArgumentsSha256 = $reviewedRenderArgumentsPin.sha256
          }
          $reviewedCheckArguments = @((Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs'),
            '--custody', $ReviewedRuntimeCustodyPath, '--sha256', $ReviewedRuntimeCustodySha256,
            '--run-id', $RunId, '--runtime-values', $RuntimeValuesPath,
            '--check-render', '--render-arguments', $reviewedRenderArgumentsPath,
            '--render-arguments-sha256', $reviewedRenderArgumentsSha256, '--tailscale-chart', $tailscaleChartPath)
          if ($PreserveAdminRuntime) { $reviewedCheckArguments += '--preserve-admin' }
          $reviewedCheckArguments += $script:reviewedSelectionCheckArguments
          Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments $reviewedCheckArguments
        }
        # The immutable launch policy is config-bound; start the live observer only after
        # this invocation's fresh signing proof and exact render have both succeeded.
        Invoke-StrictRuntimeImageSelection -Mode before-helm -InvocationId pre-observer -RenderArgumentsPath $reviewedRenderArgumentsPath -RenderArgumentsSha256 $reviewedRenderArgumentsSha256
        Start-ReviewedRuntimeObserver
        # Observer failure must escape the deferred Tailscale catch and block hub effects.
        Assert-ReviewedRuntimeObserver -MinimumWaitSeconds $(if ($PreserveAdminRuntime) { 1800 } else { 1200 })
        # DEFERRED on purpose: a dead tailscale operator shuts the admin door and touches
        # no customer, so it must not stop the product upgrade below. It still fails the
        # run, at the end of the phase.
        #
        # The UPGRADE is inside the same guard, not only the health assertion. An
        # admin-plane `helm upgrade` that exits non-zero is the same class of fault as one
        # that converges over a dead pod, and leaving it outside meant the deferral bought
        # nothing in the case it was written for: the product upgrade below never started.
        # The same guard also catches the parts of Assert-HelmReleaseHealthy that throw
        # outside its own try - the `helm status` call, its JSON parse, and the
        # release/namespace mismatch refusal - none of which -DeferFailure could reach.
        if ($RuntimeDeadlineUtc -and -not $PreserveAdminRuntime -and -not $script:runtimeImageSelectionAuthorityPin) {
          if ($RuntimeDeadlineUtc) { $null = Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout $RuntimeHelmTimeout -OrdinaryRuntimeDeadlineUtc $RuntimeDeadlineUtc }
        }
        $tailRuntimeTimeout = if ($RuntimeHelmTimeout -ceq '10m') { '10m' } else { '20m' }
        try {
          if (-not $PreserveAdminRuntime -and -not $script:runtimeImageSelectionAuthorityPin) {
          Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
              'upgrade', '--install', 'tailscale-operator', $tailscaleChartPath,
              '--namespace', 'tailscale', '--create-namespace', '--values', $tailscaleValuesPath,
              '--values', $tailscaleImageOverlayPath, '--values', $tailscaleRuntimeOverlayPath
            ) + $atomicArguments + @(
              '--wait', '--wait-for-jobs',
              '--timeout', $tailRuntimeTimeout, '--history-max', '20'
            ))
          }
          if ($PreserveAdminRuntime -and $RuntimeIterationPath -and $reviewedRuntimeStageAdmission) {
            Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments @(
              (Join-Path $repoRoot 'tools\deploy\assert-reviewed-runtime-custody.mjs'),
              '--custody',$ReviewedRuntimeCustodyPath,'--sha256',$ReviewedRuntimeCustodySha256,'--run-id',$RunId,
              '--runtime-values',$RuntimeValuesPath,'--preserve-admin','--check-retained-tail-health')
          } else {
            Assert-HelmReleaseHealthy -Release 'tailscale-operator' -Namespace 'tailscale' `
              -StatusPath $tailscaleHelmStatusPath -WorkloadsPath $tailscaleWorkloadsLivePath -DeferFailure
          }
        } catch {
          $tailscaleFailure = "Runtime tailscale admin-plane step failed: $($_.Exception.Message)"
          Write-Warning $tailscaleFailure
          $script:deferredRuntimeFailures += $tailscaleFailure
        }

        $runtimeRotationOverrides = $rotationHelmOverrides
        # Metadata-only, but operationally important on GKE Dataplane V2. If TURN TCP moved
        # from the standalone Service in a prior revision while both Services briefly named
        # the same VIP/port pair, Cilium can retain the old owner and omit the new frontend.
        # A run-scoped annotation makes every canonical Runtime release reconcile that Service
        # again without changing an image, a listener, or a cloud resource.
        # Reviewed preservation carries the fresh deployed nonce instead.
        if ($PreserveAdminRuntime) {
          $runtimeRotationOverrides += @('--set-string', "machineIngress.turnTcpProxy.reconcileNonce=$($reviewedRuntime.turnReconcileNonce)")
        } else {
          $runtimeRotationOverrides += @('--set-string', "machineIngress.turnTcpProxy.reconcileNonce=$RunId")
        }
        if (-not $PSBoundParameters.ContainsKey('OperatorAssertionActiveKid')) {
          if ($preview) {
            # Planned here rather than inside the function because its return value is
            # captured, and PowerShell would capture these lines along with it. The argument
            # vectors come from the SAME builder the -Execute path calls, so the rehearsal
            # cannot drift from the run it rehearses -- only the revision differs, and that
            # placeholder is shared too.
            $plannedKidReads = Get-DeployedKidHelmCommandPlan -Release $release `
              -Namespace $namespace -Revision $DeployedKidRevisionPlaceholder
            Write-PlannedCommand -Stage $currentPhase -FilePath 'helm' `
              -Arguments $plannedKidReads.History
            Write-PlannedCommand -Stage $currentPhase -FilePath 'helm' `
              -Arguments $plannedKidReads.Values
          }
          $deployedKid = if ($ReviewedRuntimeCustodyPath) { $reviewedKid } else { Get-DeployedOperatorAssertionKid }
          if ($deployedKid) {
            $runtimeRotationOverrides += @(
              '--set-string', "tenancy.operatorAssertionActiveKid=$deployedKid"
            )
            Write-Output "[$currentPhase] carrying forward deployed operator-assertion kid '$deployedKid'."
          }
        }

        # The rotation overrides sit INSIDE $helmValueArguments so every downstream arg set
        # inherits them -- lint, template and both Mongo-phase upgrades. Appending them to
        # one call would rotate the kid on the enforced upgrade and not the bootstrap one.
        $helmValueArguments = @(
          '--values', $baseValuesPath,
          '--values', $productValuesPath
        ) + $runtimeValuesArguments + @(
          '--values', $runtimeOverlayPath,
          '--values', $imageOverlayPath
        ) + $script:reviewedSelectedImageArguments + $runtimeRotationOverrides
        # The validator gets the same ROTATION overrides, so the render it inspects carries
        # the operator's typed kid rather than the values-file default. Not full argument
        # parity, and do not claim it: the two Mongo-phase `--set-string` overrides below
        # are appended after this call and the validator never sees them. They are fixed
        # values this script chooses, not operator input, which is why the gap is tolerated.
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments (@(
            (Join-Path $repoRoot 'tools\deploy\validate-helm-runtime-chart.mjs'),
            '-f', $baseValuesPath, '-f', $productValuesPath
          ) + $runtimeChartArguments + $runtimeValuesArguments + @(
            '-f', $runtimeOverlayPath, '-f', $imageOverlayPath,
            '--target-tfvars', $tfvarsPath, '--namespace', $namespace,
            '--reject-placeholders', '--require-digests'
          ) + $script:reviewedSelectedImageArguments + $runtimeRotationOverrides)
        $bootstrapHelmValueArguments = $helmValueArguments + @(
          '--set-string', 'mongodb.auth.phase=bootstrap',
          '--set-string', 'mongodb.networkPolicy.mode=closed'
        )
        $enforcedHelmValueArguments = $helmValueArguments + @(
          '--set-string', 'mongodb.auth.phase=enforced',
          '--set-string', 'mongodb.networkPolicy.mode=clients',
          '--set-string', "mongodb.auth.rolloutNonce=$(if ($PreserveAdminRuntime) { $reviewedRuntime.mongoRolloutNonce } else { "$RunId-enforced" })"
        )
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'lint', $chartPath
          ) + $bootstrapHelmValueArguments)
        Invoke-NativeCapture -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'template', $release, $chartPath, '--namespace', $namespace
          ) + $bootstrapHelmValueArguments) -OutputPath $temporaryRenderedManifestPath

        $turnTcpOwnership = $null
        if (-not $preview) {
          $turnTcpOwnershipJson = Get-NativeValue -Stage $currentPhase -FilePath 'node' -Arguments @(
            (Join-Path $repoRoot 'tools\deploy\detect-turn-tcp-ownership.mjs'),
            '--manifest', $temporaryRenderedManifestPath
          )
          $turnTcpOwnership = $turnTcpOwnershipJson | ConvertFrom-Json
        }

        $mongoState = Get-HelmMongoState
        if ($PreserveAdminRuntime -and (-not $mongoState.Exists -or $mongoState.Phase -cne 'enforced' -or $mongoState.NetworkMode -cne 'clients')) {
          throw 'PreserveAdminRuntime requires existing enforced/clients Mongo; bootstrap transition refused.'
        }
        if (-not $mongoState.Exists -or
            ($mongoState.Phase -eq 'bootstrap' -and $mongoState.NetworkMode -eq 'closed')) {
          # Do not use --wait or --atomic here: post-install user reconciliation
          # must run before unrelated application readiness. The closed policy
          # keeps unauthenticated Mongo reachable only by its Helm bootstrap jobs.
          Assert-ReviewedRuntimeObserver -MinimumWaitSeconds 1800
          if ($RuntimeDeadlineUtc) { $null = Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout $RuntimeHelmTimeout -OrdinaryRuntimeDeadlineUtc $RuntimeDeadlineUtc }
          Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
              'upgrade', '--install', $release, $chartPath,
              '--namespace', $namespace, '--create-namespace'
            ) + $bootstrapHelmValueArguments + @(
              '--timeout', $RuntimeHelmTimeout, '--history-max', '20'
            ))
        } elseif ($mongoState.Phase -ne 'enforced' -or
                  $mongoState.NetworkMode -notin @('closed', 'clients')) {
          throw "Runtime refuses unsupported Mongo release state phase=$($mongoState.Phase) networkMode=$($mongoState.NetworkMode)."
        }

        # Helm applies new/changed resources before deleting resources omitted by the new
        # revision. A one-step TURN TCP move therefore presents both Services to Dataplane V2
        # at once; Cilium refuses machine-ingress-public because turn-tcp still owns the same
        # VIP/ports, and it does not retry after Helm removes turn-tcp. If the final render
        # assigns TURN TCP to machine ingress and the old Service is live, publish an explicit
        # intermediate Helm revision with neither owner, wait for the old object to disappear,
        # then let the final revision claim the ports. Every mutation remains Helm-owned.
        if (-not $preview -and $turnTcpOwnership.owner -eq 'machine-ingress' -and $mongoState.Exists) {
          Invoke-NativeCapture -Stage $currentPhase -FilePath 'helm' -Arguments @(
            'get', 'manifest', $release, '--namespace', $namespace
          ) -OutputPath $temporaryDeployedManifestPath
          $deployedTurnTcpOwnershipJson = Get-NativeValue -Stage $currentPhase -FilePath 'node' -Arguments @(
            (Join-Path $repoRoot 'tools\deploy\detect-turn-tcp-ownership.mjs'),
            '--manifest', $temporaryDeployedManifestPath
          )
          $deployedTurnTcpOwnership = $deployedTurnTcpOwnershipJson | ConvertFrom-Json
          if ($deployedTurnTcpOwnership.owner -eq 'standalone') {
            $turnTcpTransitionArguments = $enforcedHelmValueArguments + @(
              '--set', 'machineIngress.turnTcpProxy.enabled=false',
              '--set', 'machineIngress.turnTcpProxy.standaloneServiceEnabled=false'
            )
            Write-Output "[$currentPhase] releasing standalone TURN TCP ownership in an intermediate Helm revision."
            Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
                'lint', $chartPath
              ) + $turnTcpTransitionArguments)
            Assert-ReviewedRuntimeObserver -MinimumWaitSeconds 1800
            if ($RuntimeDeadlineUtc) { $null = Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout $RuntimeHelmTimeout -OrdinaryRuntimeDeadlineUtc $RuntimeDeadlineUtc }
            Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
                'upgrade', $release, $chartPath, '--namespace', $namespace
              ) + $turnTcpTransitionArguments + $atomicArguments + @(
                '--wait', '--wait-for-jobs', '--timeout', $RuntimeHelmTimeout, '--history-max', '20'
              ))
            Invoke-NativeCapture -Stage $currentPhase -FilePath 'helm' -Arguments @(
              'get', 'manifest', $release, '--namespace', $namespace
            ) -OutputPath $temporaryDeployedManifestPath
            $transitionedTurnTcpOwnershipJson = Get-NativeValue -Stage $currentPhase -FilePath 'node' -Arguments @(
              (Join-Path $repoRoot 'tools\deploy\detect-turn-tcp-ownership.mjs'),
              '--manifest', $temporaryDeployedManifestPath
            )
            $transitionedTurnTcpOwnership = $transitionedTurnTcpOwnershipJson | ConvertFrom-Json
            if ($transitionedTurnTcpOwnership.owner -ne 'none') {
              throw ("TURN TCP ownership transition expected no public owner but Helm reports '{0}'; " +
                'final Helm upgrade refused.' -f $transitionedTurnTcpOwnership.owner)
            }
            Start-Sleep -Seconds 10
          }
        }

        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'lint', $chartPath
          ) + $enforcedHelmValueArguments)
        if ($ReviewedRuntimeCustodyPath) {
          $null = Assert-ReviewedRuntimeCustody
          $finalReviewedCheckArguments = $reviewedCheckArguments
          if (-not $PreserveAdminRuntime) { $finalReviewedCheckArguments += '--hub-only' }
          if ($RuntimeIterationPath -and $PreserveAdminRuntime) {
            $iteration = Read-RuntimeIteration
            $privateParent = Split-Path -Parent ([IO.Path]::GetFullPath($ReviewedRuntimeCustodyPath))
            Assert-ReviewedRuntimePrivateParent -Directory $privateParent
            $privateAttemptDirectory = Join-Path $privateParent "runtime-pre-effect-$($iteration.attempt)"
            if (Test-Path -LiteralPath $privateAttemptDirectory) { throw 'Pre-effect Runtime attempt already consumed.' }
            New-Item -ItemType Directory -Path $privateAttemptDirectory | Out-Null
            $preEffectPath = Join-Path $privateAttemptDirectory 'admission.actual.json'
            $attemptJournal = Join-Path $runtimeArtifactDir 'admission.actual.json'
            $script:runtimePreEffectAttemptPin = [pscustomobject]@{path=$attemptJournal;sha256=(Get-SigningContinuationHash $attemptJournal)}
            $finalReviewedCheckArguments += @('--admit-output',$preEffectPath,'--runtime-attempt',$attemptJournal,
              '--runtime-attempt-sha256',$script:runtimePreEffectAttemptPin.sha256)
          }
          Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments $finalReviewedCheckArguments
          if ($RuntimeIterationPath -and $PreserveAdminRuntime) {
            $script:runtimePreEffectAdmissionPin = [pscustomobject]@{path=$preEffectPath;sha256=(Get-SigningContinuationHash $preEffectPath)}
          }
        }
        Invoke-StrictRuntimeImageSelection -Mode before-helm -InvocationId pre-upgrade -RenderArgumentsPath $reviewedRenderArgumentsPath -RenderArgumentsSha256 $reviewedRenderArgumentsSha256
        Assert-ReviewedRuntimeObserver -MinimumWaitSeconds 1800
        $hubRuntimeTimeout = Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout $RuntimeHelmTimeout -OrdinaryRuntimeDeadlineUtc $RuntimeDeadlineUtc
        Assert-RuntimeControllerResourceAdmission
        Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments (@(
            'upgrade', $release, $chartPath, '--namespace', $namespace
          ) + $enforcedHelmValueArguments + $atomicArguments + @(
            '--wait', '--wait-for-jobs', '--timeout', $hubRuntimeTimeout, '--history-max', '20'
          ))
        Assert-HelmReleaseHealthy -Release $release -Namespace $namespace `
          -StatusPath $helmStatusPath -WorkloadsPath $workloadsLivePath
        Assert-ReviewedSelectedDeployment
        Invoke-StrictRuntimeImageSelection -Mode after-helm -InvocationId post-upgrade
      } finally {
        # The cleanup cannot be allowed to throw, for the same reason the manifest update was
        # moved out of a `finally`: PowerShell REPLACES the exception already being handled
        # with one thrown from `finally`, and $ErrorActionPreference is 'Stop' here. A locked
        # or read-only temp file would therefore have destroyed the product failure that
        # stopped the run before the outer catch ever saw it, and the run would have reported
        # a temp-file delete as its cause - taking the deferred admin-plane failure with it.
        # A leftover temp render is cosmetic; the error it would have eaten is not, so this
        # is warned about rather than raised.
        try {
          if (Test-Path -LiteralPath $temporaryRenderedManifestPath) {
            Remove-Item -LiteralPath $temporaryRenderedManifestPath -Force
          }
          if (Test-Path -LiteralPath $temporaryDeployedManifestPath) {
            Remove-Item -LiteralPath $temporaryDeployedManifestPath -Force
          }
        } catch {
          Write-Warning ("Could not delete the temporary rendered manifest " +
            "$temporaryRenderedManifestPath - $($_.Exception.Message)")
        }
      }

      # The drain. Without it "deferred" would mean "ignored", and the run would report
      # success over a dead component -- the exact defect this whole check exists to end.
      if ($script:deferredRuntimeFailures.Count -gt 0) {
        throw ('Runtime deployed the product release but a deferred check failed:' +
          [Environment]::NewLine + ($script:deferredRuntimeFailures -join [Environment]::NewLine))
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

        # Google's global Application Load Balancer can enforce REJECT_INVALID by completing
        # server-authenticated TLS and then closing without a wire-level certificate alert.
        # A close alone is ambiguous, so capture the exact negative probe and, when necessary,
        # require Google's fresh certificate-specific load-balancer log for this forwarding rule.
        Invoke-NativeCapture -Stage $currentPhase -FilePath 'node' -Arguments @(
          (Join-Path $repoRoot 'tools\deploy\verify-greenfield-dns-tls.mjs'),
          '--no-client-probe', $ingestDomain
        ) -OutputPath $noClientProbePath
        $noClientProbe = Get-Content -LiteralPath $noClientProbePath -Raw | ConvertFrom-Json
        if ($noClientProbe.schemaVersion -ne 1 -or
            $noClientProbe.hostname -ne $ingestDomain -or
            -not $noClientProbe.serverCertificateValidated -or
            -not $noClientProbe.handshakeCompleted -or
            -not $noClientProbe.requestWritten -or
            [int]$noClientProbe.responseBytes -ne 0) {
          throw 'No-client TLS probe did not validate the ingest server before a zero-response rejection.'
        }

        $edgeJson = Get-NativeValue -Stage $currentPhase -FilePath 'terraform' -Arguments @(
          "-chdir=$terraformDir", 'output', '-json', 'global_edge'
        )
        $edge = $edgeJson | ConvertFrom-Json
        $ingestForwardingRule = [string]$edge.ingest_forwarding_rule
        if (-not $ingestForwardingRule) {
          throw 'Terraform returned no ingest forwarding rule for no-client mTLS proof.'
        }
        $providerEvidence = $null
        if ($noClientProbe.providerLogRequired) {
          # gcloud.cmd strips embedded quotes from a positional Logging filter on Windows. An
          # RFC3339 timestamp then reaches the Logging parser unquoted and its first ':' makes
          # the whole query invalid. These three exact identifiers are safe unquoted tokens;
          # freshness is enforced below on the structured timestamp and again by the Node proof.
          $logFilter = @(
            'resource.type=http_load_balancer',
            "resource.labels.forwarding_rule_name=$ingestForwardingRule",
            'jsonPayload.statusDetails=client_cert_not_provided'
          ) -join ' AND '
          $noClientProbeStartedAt = [DateTimeOffset]::Parse([string]$noClientProbe.startedAt)
          # The provider can stamp the edge event just before the client records its local start.
          # Match the verifier's bounded skew allowance; anything older still fails closed.
          $noClientProviderEarliestAt = $noClientProbeStartedAt.AddSeconds(-5)
          $providerLogMatch = @()
          for ($logAttempt = 1; $logAttempt -le 12; $logAttempt++) {
            $providerLogJson = Get-NativeValue -Stage $currentPhase -FilePath $gcloudCommand -Arguments @(
              'logging', 'read', $logFilter, "--project=$project", '--limit=20', '--order=desc',
              '--format=json(timestamp,jsonPayload.statusDetails,resource.labels.forwarding_rule_name)'
            )
            # Windows PowerShell 5's ConvertFrom-Json can preserve a top-level JSON array as one
            # pipeline item. Iterate the assigned array explicitly so property enumeration cannot
            # turn timestamp into System.Object[] and bypass the freshness comparison.
            $providerLogEntries = $providerLogJson | ConvertFrom-Json
            $providerLogMatch = @(
              foreach ($providerLogEntry in $providerLogEntries) {
                if ($providerLogEntry.jsonPayload.statusDetails -eq 'client_cert_not_provided' -and
                    $providerLogEntry.resource.labels.forwarding_rule_name -eq $ingestForwardingRule -and
                    [DateTimeOffset]::Parse([string]$providerLogEntry.timestamp) -ge $noClientProviderEarliestAt) {
                  $providerLogEntry
                }
              }
            )
            if ($providerLogMatch.Count -gt 0) { break }
            if ($logAttempt -lt 12) { Start-Sleep -Seconds 5 }
          }
          if ($providerLogMatch.Count -eq 0) {
            throw 'No fresh client_cert_not_provided log corroborated the provider TLS close.'
          }
          $providerEvidence = [ordered]@{
            kind = 'google-cloud-load-balancer-log'
            project = $project
            forwardingRule = $ingestForwardingRule
            statusDetails = 'client_cert_not_provided'
            timestamp = [string]$providerLogMatch[0].timestamp
          }
        }
        Write-SafeJson -Path $noClientProofPath -Value ([ordered]@{
            schemaVersion = 1
            complete = $true
            hostname = $ingestDomain
            runId = $RunId
            sourceCommit = $script:sourceProvenance.commit
            configDigest = $script:releaseConfigSnapshot.digest
            probe = [ordered]@{
              startedAt = [string]$noClientProbe.startedAt
              completedAt = [string]$noClientProbe.completedAt
              serverCertificateValidated = [bool]$noClientProbe.serverCertificateValidated
              handshakeCompleted = [bool]$noClientProbe.handshakeCompleted
              requestWritten = [bool]$noClientProbe.requestWritten
              responseBytes = [int]$noClientProbe.responseBytes
              transportOutcome = [string]$noClientProbe.transportOutcome
              rejectionCode = [string]$noClientProbe.rejectionCode
            }
            provider = $providerEvidence
          })

        $nameServers = @($dnsEvidence.nameServers | ForEach-Object { [string]$_ }) -join ','
        $dnsTlsArguments = @(
          (Join-Path $repoRoot 'tools\deploy\verify-greenfield-dns-tls.mjs'),
          '--app-domain', $appDomain, '--ingest-domain', $ingestDomain,
          '--base-domain', $baseDomain,
          '--app-ip', [string]$appDnsRecord[0].value,
          '--ingest-ip', [string]$ingestDnsRecord[0].value,
          '--run-id', $RunId,
          '--source-commit', $script:sourceProvenance.commit,
          '--config-digest', $script:releaseConfigSnapshot.digest,
          '--gcp-project', $project,
          '--ingest-forwarding-rule', $ingestForwardingRule,
          '--no-client-proof', $noClientProofPath
        )
        # External-DNS handoffs intentionally carry no Terraform-managed name servers.
        # Windows PowerShell drops an empty native-process argument, which previously made
        # --name-servers consume --run-id and shifted every provenance argument after it.
        # Omit the optional pair entirely; the verifier already defaults it to an empty list.
        if ($nameServers) {
          $dnsTlsArguments += @('--name-servers', $nameServers)
        }
        Invoke-NativeCapture -Stage $currentPhase -FilePath 'node' `
          -Arguments $dnsTlsArguments -OutputPath $dnsTlsProofPath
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
            -not $dnsTlsEvidence.tls.ingest.serverCertificate.authorized -or
            -not $dnsTlsEvidence.tls.ingest.noClientCertificate.rejected -or
            -not $dnsTlsEvidence.validClientProven -or
            -not $dnsTlsEvidence.applicationRouteProven -or
            -not $dnsTlsEvidence.tls.ingest.validClientCertificate.proven -or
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
  } catch {
    # The other half of the drain, and the reason it is HERE rather than only at the end of
    # the Runtime case: the drain below the switch is only reached on the happy path, so a
    # product lint/template/upgrade/health exception thrown after a tailscale violation was
    # recorded took the recorded failure down with it. The run failed - on the product
    # error - with no mention anywhere that the admin door was shut.
    #
    # A bare `throw` when nothing is deferred, so the original error object, its type and
    # its stack survive untouched in the ordinary case. Measured rather than assumed: the
    # bare throw still rethrows THIS error after the call below has handled an exception of
    # its own inside its own scope.
    #
    # The manifest update runs HERE and on the success path below, and NOT in a `finally`:
    # PowerShell specifies that an exception thrown from `finally` replaces the one already
    # being handled, so a manifest write that failed would have erased the product failure
    # that stopped the run. Ordering is product error first (it is why the run stopped),
    # then the deferred admin-plane failure, then the manifest failure last - it is the
    # least of the three and must displace neither.
    $manifestFailure = Update-ReleaseRunManifestSafely
    if ($script:deferredRuntimeFailures.Count -eq 0 -and -not $manifestFailure) { throw }
    $failureDetail = Add-DeferredRuntimeFailureDetail -Message $_.Exception.Message
    if ($manifestFailure) {
      $failureDetail = $failureDetail + [Environment]::NewLine +
        'The release run manifest could not be updated either, so this run''s recorded artifact digests are stale: ' +
        $manifestFailure
    }
    throw $failureDetail
  }
  # Success path. Nothing is in flight here, so a manifest failure is the only failure and
  # is thrown normally rather than swallowed - a phase that cannot record what it produced
  # has not finished.
  Update-ReleaseRunManifest
}

Write-Output "Artifacts: $artifactDir"
