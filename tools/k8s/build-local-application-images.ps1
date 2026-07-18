param(
  [switch]$List,
  [string]$Image,
  [switch]$All,
  [string]$ArtifactsRoot = "artifacts/image-build",
  [switch]$Strict
)

$ErrorActionPreference = "Stop"

$Catalog = @(
  [pscustomobject]@{
    Name = "alerts-service"
    Dockerfile = "services/alerts/Dockerfile"
    Tag = "veyviz-local/alerts-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/alerts", "run", "build")
  },
  [pscustomobject]@{
    Name = "api-gateway"
    Dockerfile = "services/api-gateway/Dockerfile"
    Tag = "veyviz-local/api-gateway:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/api-gateway", "run", "build")
  },
  [pscustomobject]@{
    Name = "analytics-service"
    Dockerfile = "services/analytics/Dockerfile"
    Tag = "veyviz-local/analytics-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/analytics", "run", "build")
  },
  [pscustomobject]@{
    Name = "forensics-service"
    Dockerfile = "services/forensics/Dockerfile"
    Tag = "veyviz-local/forensics-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/forensics", "run", "build")
  },
  [pscustomobject]@{
    Name = "integration-dispatcher"
    Dockerfile = "services/integration-dispatcher/Dockerfile"
    Tag = "veyviz-local/integration-dispatcher:phase3-local-build"
    PackageBuild = @()
  },
  [pscustomobject]@{
    Name = "cloud-processor"
    Dockerfile = "services/cloud-processor/Dockerfile"
    BuildContext = "services/cloud-processor"
    DockerfileForBuild = "services/cloud-processor/Dockerfile"
    Tag = "veyviz-local/cloud-processor:phase3-local-build"
    PackageBuild = @()
  },
  [pscustomobject]@{
    Name = "live-transcoder"
    Dockerfile = "services/live-transcoder/Dockerfile"
    BuildContext = "services/live-transcoder"
    DockerfileForBuild = "services/live-transcoder/Dockerfile"
    Tag = "veyviz-local/live-transcoder:phase3-local-build"
    PackageBuild = @()
  },
  [pscustomobject]@{
    Name = "mobile-experience-service"
    Dockerfile = "services/mobile-experience/Dockerfile"
    Tag = "veyviz-local/mobile-experience-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/mobile-experience", "run", "build")
  },
  [pscustomobject]@{
    Name = "mqtt-bridge"
    Dockerfile = "services/mqtt-bridge/Dockerfile"
    Tag = "veyviz-local/mqtt-bridge:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/mqtt-bridge", "run", "build")
  },
  [pscustomobject]@{
    Name = "signaling"
    Dockerfile = "services/signaling/Dockerfile"
    Tag = "veyviz-local/signaling:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/signaling", "run", "build")
  },
  [pscustomobject]@{
    Name = "topology-service"
    Dockerfile = "services/topology/Dockerfile"
    Tag = "veyviz-local/topology-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/topology", "run", "build")
  },
  [pscustomobject]@{
    Name = "web"
    Dockerfile = "apps/web/Dockerfile"
    Tag = "veyviz-local/web:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/web", "run", "build")
  },
  [pscustomobject]@{
    Name = "recordings-service"
    Dockerfile = "services/recordings/Dockerfile"
    Tag = "veyviz-local/recordings-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/recordings", "run", "build")
  },
  [pscustomobject]@{
    Name = "reports-service"
    Dockerfile = "services/reports/Dockerfile"
    Tag = "veyviz-local/reports-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/reports", "run", "build")
  },
  [pscustomobject]@{
    Name = "runtime-config-controller"
    Dockerfile = "services/runtime-config-controller/Dockerfile"
    Tag = "veyviz-local/runtime-config-controller:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/runtime-config-controller", "run", "build")
  },
  [pscustomobject]@{
    Name = "watchlist-service"
    Dockerfile = "services/watchlist/Dockerfile"
    Tag = "veyviz-local/watchlist-service:phase3-local-build"
    PackageBuild = @("pnpm", "--filter", "@veyviz/watchlist", "run", "build")
  }
)

function Write-Usage {
  Write-Host "Usage:"
  Write-Host "  powershell -File tools/k8s/build-local-application-images.ps1 -List"
  Write-Host "  powershell -File tools/k8s/build-local-application-images.ps1 -Image <image-name>"
  Write-Host "  powershell -File tools/k8s/build-local-application-images.ps1 -All"
  Write-Host ""
  Write-Host "Builds use local veyviz-local/* tags only and never push to a registry."
}

function Resolve-RepoRoot {
  $scriptDir = Split-Path -Parent $PSCommandPath
  return (Resolve-Path (Join-Path $scriptDir "..\..")).Path
}

function Format-CommandDisplay {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  if ($Arguments.Count -eq 0) {
    return $FilePath
  }

  $escaped = $Arguments | ForEach-Object {
    if ($_ -match "\s") {
      return '"' + ($_ -replace '"', '\"') + '"'
    }
    return $_
  }
  return "$FilePath $($escaped -join ' ')"
}

function New-ArtifactsDirectory {
  param([string]$RepoRoot)

  $root = Join-Path $RepoRoot $ArtifactsRoot
  New-Item -ItemType Directory -Path $root -Force | Out-Null

  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $candidate = Join-Path $root $timestamp
  $suffix = 1
  while (Test-Path $candidate) {
    $candidate = Join-Path $root ("{0}-{1:00}" -f $timestamp, $suffix)
    $suffix += 1
  }

  New-Item -ItemType Directory -Path $candidate -Force | Out-Null
  return $candidate
}

function Convert-ToRepoRelativePath {
  param(
    [string]$RepoRoot,
    [string]$Path
  )

  $rootFull = (Resolve-Path $RepoRoot).Path.TrimEnd([char[]]@("\", "/"))
  $pathFull = (Resolve-Path $Path).Path
  $rootUri = New-Object System.Uri(($rootFull + [System.IO.Path]::DirectorySeparatorChar))
  $pathUri = New-Object System.Uri($pathFull)
  $relative = $rootUri.MakeRelativeUri($pathUri).ToString()
  return [System.Uri]::UnescapeDataString($relative) -replace "\\", "/"
}

function Test-DockerAvailability {
  param(
    [string]$ArtifactsDir
  )

  $logPath = Join-Path $ArtifactsDir "docker-availability.log"
  $docker = Get-Command docker -ErrorAction SilentlyContinue
  if (-not $docker) {
    "docker command was not found on PATH" | Set-Content -Path $logPath -Encoding utf8
    return [pscustomobject]@{
      Available = $false
      Reason = "docker command was not found on PATH"
      LogPath = $logPath
    }
  }

  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & docker version --format '{{.Server.Version}}' 2>&1
    $exitCode = $LASTEXITCODE
  } catch {
    $output = @($_.Exception.Message)
    $exitCode = 1
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  $output | Set-Content -Path $logPath -Encoding utf8

  if ($exitCode -ne 0) {
    $reason = ($output -join " ").Trim()
    if ([string]::IsNullOrWhiteSpace($reason)) {
      $reason = "docker version failed with exit code $exitCode"
    }
    return [pscustomobject]@{
      Available = $false
      Reason = $reason
      LogPath = $logPath
    }
  }

  return [pscustomobject]@{
    Available = $true
    Reason = "docker daemon available: $($output -join ' ')"
    LogPath = $logPath
  }
}

function Invoke-LoggedCommand {
  param(
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$LogPath
  )

  $display = Format-CommandDisplay -FilePath $FilePath -Arguments $Arguments
  @("COMMAND: $display", "") | Set-Content -Path $LogPath -Encoding utf8

  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $FilePath @Arguments *>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) {
        $_.ToString() | Out-File -FilePath $LogPath -Encoding utf8 -Append
      } else {
        "$_" | Out-File -FilePath $LogPath -Encoding utf8 -Append
      }
    }
    $exitCode = $LASTEXITCODE
  } catch {
    $_.Exception.Message | Out-File -FilePath $LogPath -Encoding utf8 -Append
    $exitCode = 1
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }

  if ($null -eq $exitCode) {
    $exitCode = 0
  }

  return [pscustomobject]@{
    Command = $display
    ExitCode = $exitCode
  }
}

function Build-Image {
  param(
    [pscustomobject]$Entry,
    [string]$RepoRoot,
    [string]$ArtifactsDir
  )

  $imageDir = Join-Path $ArtifactsDir $Entry.Name
  New-Item -ItemType Directory -Path $imageDir -Force | Out-Null

  $dockerfilePath = Join-Path $RepoRoot $Entry.Dockerfile
  if (-not (Test-Path $dockerfilePath)) {
    "Missing Dockerfile: $($Entry.Dockerfile)" | Set-Content -Path (Join-Path $imageDir "failure.log") -Encoding utf8
    return [pscustomobject]@{
      Image = $Entry.Name
      Status = "failed"
      Reason = "missing Dockerfile: $($Entry.Dockerfile)"
      Tag = $Entry.Tag
    }
  }

  if ($Entry.PackageBuild.Count -gt 0) {
    $packageBuild = Invoke-LoggedCommand `
      -FilePath $Entry.PackageBuild[0] `
      -Arguments ([string[]]$Entry.PackageBuild[1..($Entry.PackageBuild.Count - 1)]) `
      -LogPath (Join-Path $imageDir "package-build.log")

    if ($packageBuild.ExitCode -ne 0) {
      return [pscustomobject]@{
        Image = $Entry.Name
        Status = "failed"
        Reason = "package build failed with exit code $($packageBuild.ExitCode)"
        Tag = $Entry.Tag
        PackageBuildCommand = $packageBuild.Command
      }
    }
  } else {
    "No package build command is required for $($Entry.Name); proceeding to Docker build." |
      Set-Content -Path (Join-Path $imageDir "package-build.log") -Encoding utf8
  }

  $buildContext = if ($Entry.PSObject.Properties.Name -contains "BuildContext") {
    $Entry.BuildContext
  } else {
    "."
  }
  $dockerfileForBuild = if ($Entry.PSObject.Properties.Name -contains "DockerfileForBuild") {
    $Entry.DockerfileForBuild
  } else {
    $Entry.Dockerfile
  }
  $dockerArgs = @("build", "-f", $dockerfileForBuild, "-t", $Entry.Tag, $buildContext)
  $dockerBuild = Invoke-LoggedCommand `
    -FilePath "docker" `
    -Arguments $dockerArgs `
    -LogPath (Join-Path $imageDir "docker-build.log")

  if ($dockerBuild.ExitCode -ne 0) {
    return [pscustomobject]@{
      Image = $Entry.Name
      Status = "failed"
      Reason = "docker build failed with exit code $($dockerBuild.ExitCode)"
      Tag = $Entry.Tag
      DockerBuildCommand = $dockerBuild.Command
    }
  }

  return [pscustomobject]@{
    Image = $Entry.Name
    Status = "built"
    Reason = "local image built"
    Tag = $Entry.Tag
    DockerBuildCommand = $dockerBuild.Command
  }
}

function Invoke-WorkspacePrebuilds {
  param(
    [array]$Selected,
    [string]$ArtifactsDir
  )

  $packageBuildCount = @($Selected | Where-Object { $_.PackageBuild.Count -gt 0 }).Count
  if ($packageBuildCount -eq 0) {
    return
  }

  $prebuildDir = Join-Path $ArtifactsDir "workspace-prebuild"
  New-Item -ItemType Directory -Path $prebuildDir -Force | Out-Null

  $prebuilds = @(
    [pscustomobject]@{
      Name = "@veyviz/shared"
      Command = @("pnpm", "--filter", "@veyviz/shared", "run", "build")
    },
    [pscustomobject]@{
      Name = "@veyviz/runtime-config"
      Command = @("pnpm", "--filter", "@veyviz/runtime-config", "run", "build")
    }
  )

  foreach ($prebuild in $prebuilds) {
    Write-Host "PREBUILD $($prebuild.Name) STATUS BUILDING"
    $logName = ($prebuild.Name -replace "[^A-Za-z0-9._-]", "-").Trim("-")
    $result = Invoke-LoggedCommand `
      -FilePath $prebuild.Command[0] `
      -Arguments ([string[]]$prebuild.Command[1..($prebuild.Command.Count - 1)]) `
      -LogPath (Join-Path $prebuildDir "$logName.log")

    if ($result.ExitCode -eq 0) {
      Write-Host "PREBUILD $($prebuild.Name) STATUS BUILT"
    } else {
      Write-Host "PREBUILD $($prebuild.Name) STATUS FAILED exitCode=$($result.ExitCode)"
    }
  }
}

function Write-Summary {
  param(
    [string]$ArtifactsDir,
    [array]$Results,
    [pscustomobject]$DockerStatus,
    [string]$RepoRoot
  )

  $relativeArtifacts = Convert-ToRepoRelativePath -RepoRoot $RepoRoot -Path $ArtifactsDir
  $summary = [ordered]@{
    generatedAt = Get-Date -Format "o"
    mode = if ($All) { "all" } elseif ($Image) { "image" } else { "unknown" }
    artifacts = $relativeArtifacts
    docker = $DockerStatus
    results = $Results
    counts = [ordered]@{
      checked = $Results.Count
      built = @($Results | Where-Object { $_.Status -eq "built" }).Count
      failed = @($Results | Where-Object { $_.Status -eq "failed" }).Count
      blocked = @($Results | Where-Object { $_.Status -eq "blocked" }).Count
      skipped = @($Results | Where-Object { $_.Status -eq "skipped" }).Count
    }
  }

  $summaryPath = Join-Path $ArtifactsDir "image-build-summary.json"
  $summary | ConvertTo-Json -Depth 8 | Set-Content -Path $summaryPath
  return $summary
}

$modeCount = 0
if ($List) { $modeCount += 1 }
if (-not [string]::IsNullOrWhiteSpace($Image)) { $modeCount += 1 }
if ($All) { $modeCount += 1 }

if ($modeCount -ne 1) {
  Write-Usage
  Write-Error "Select exactly one mode: -List, -Image <image-name>, or -All."
  exit 1
}

$repoRoot = Resolve-RepoRoot
Set-Location $repoRoot

if ($List) {
  foreach ($entry in $Catalog) {
    $packageBuild = if ($entry.PackageBuild.Count -gt 0) {
      $entry.PackageBuild -join " "
    } else {
      "none"
    }
    $buildContext = if ($entry.PSObject.Properties.Name -contains "BuildContext") {
      $entry.BuildContext
    } else {
      "."
    }
    Write-Host "IMAGE $($entry.Name) dockerfile=$($entry.Dockerfile) context=$buildContext tag=$($entry.Tag) packageBuild=$packageBuild"
  }
  Write-Host "STATUS: LIST checked=$($Catalog.Count)"
  exit 0
}

$selected = @()
if ($All) {
  $selected = @($Catalog)
} else {
  $selected = @($Catalog | Where-Object { $_.Name -eq $Image })
  if ($selected.Count -eq 0) {
    Write-Error "Unknown image `"$Image`". Run with -List to see the approved local image catalog."
    exit 1
  }
}

$artifactsDir = New-ArtifactsDirectory -RepoRoot $repoRoot
$relativeArtifacts = Convert-ToRepoRelativePath -RepoRoot $repoRoot -Path $artifactsDir
Write-Host "ARTIFACTS $relativeArtifacts"

$dockerStatus = Test-DockerAvailability -ArtifactsDir $artifactsDir
if (-not $dockerStatus.Available) {
  $results = @(
    $selected | ForEach-Object {
      $imageLogDir = Join-Path $artifactsDir $_.Name
      New-Item -ItemType Directory -Path $imageLogDir -Force | Out-Null
      "BLOCKED: $($dockerStatus.Reason)" | Set-Content -Path (Join-Path $imageLogDir "blocked.log") -Encoding utf8
      Write-Host "IMAGE $($_.Name) STATUS BLOCKED reason=$($dockerStatus.Reason)"
      [pscustomobject]@{
        Image = $_.Name
        Status = "blocked"
        Reason = $dockerStatus.Reason
        Tag = $_.Tag
      }
    }
  )
  $summary = Write-Summary -ArtifactsDir $artifactsDir -Results $results -DockerStatus $dockerStatus -RepoRoot $repoRoot
  $counts = $summary.counts
  Write-Host "STATUS: BLOCKED checked=$($counts.checked) built=$($counts.built) failed=$($counts.failed) blocked=$($counts.blocked) skipped=$($counts.skipped) artifacts=$relativeArtifacts"
  if ($Strict) {
    exit 2
  }
  exit 0
}

Invoke-WorkspacePrebuilds -Selected $selected -ArtifactsDir $artifactsDir

$results = @()
foreach ($entry in $selected) {
  Write-Host "IMAGE $($entry.Name) STATUS BUILDING tag=$($entry.Tag)"
  $result = Build-Image -Entry $entry -RepoRoot $repoRoot -ArtifactsDir $artifactsDir
  $results += $result
  Write-Host "IMAGE $($entry.Name) STATUS $($result.Status.ToUpperInvariant()) reason=$($result.Reason)"
}

$summary = Write-Summary -ArtifactsDir $artifactsDir -Results $results -DockerStatus $dockerStatus -RepoRoot $repoRoot
$counts = $summary.counts

if ($counts.failed -gt 0) {
  Write-Host "STATUS: FAILED checked=$($counts.checked) built=$($counts.built) failed=$($counts.failed) blocked=$($counts.blocked) skipped=$($counts.skipped) artifacts=$relativeArtifacts"
  exit 1
}

Write-Host "STATUS: PASS checked=$($counts.checked) built=$($counts.built) failed=$($counts.failed) blocked=$($counts.blocked) skipped=$($counts.skipped) artifacts=$relativeArtifacts"
exit 0
