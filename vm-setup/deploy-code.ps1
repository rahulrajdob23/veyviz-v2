param(
    [string]$PROJECT_ID = "",
    [string]$ZONE = "asia-south1-b",
    [string]$VM_NAME = "veyviz-hub-vm-b",
    [string]$REMOTE_TARGET = "~/veyviz-hub",
    [string]$ARCHIVE_NAME = "veyviz-hub-deploy.tar.gz",
    [string]$ZIP_NAME = "",
    [switch]$IncludeEnvVm
)

$ErrorActionPreference = "Stop"

function Resolve-GcloudCli {
    foreach ($candidate in @("gcloud.cmd", "gcloud.exe")) {
        $command = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($command) {
            return $command.Source
        }
    }

    $command = Get-Command gcloud -CommandType Application -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    throw "gcloud.cmd or gcloud.exe is required."
}

$gcloudCli = Resolve-GcloudCli

if (-not $PROJECT_ID) {
    $PROJECT_ID = (& $gcloudCli config get-value project).Trim()
}

if (-not $PROJECT_ID) {
    throw "PROJECT_ID is required."
}

if (-not $PSBoundParameters.ContainsKey("ARCHIVE_NAME") -and $ZIP_NAME) {
    $ARCHIVE_NAME = $ZIP_NAME
}

$archiveNameLower = $ARCHIVE_NAME.ToLowerInvariant()
$useTarArchive = $archiveNameLower.EndsWith(".tar.gz") -or $archiveNameLower.EndsWith(".tgz")
$useZipArchive = $archiveNameLower.EndsWith(".zip")

if (-not ($useTarArchive -or $useZipArchive)) {
    throw "ARCHIVE_NAME must end with .tar.gz, .tgz, or .zip"
}

if ($useTarArchive -and -not (Get-Command tar.exe -ErrorAction SilentlyContinue)) {
    throw "tar.exe is required to create .tar.gz deployment archives on Windows."
}

Write-Host "Preparing deployment package..." -ForegroundColor Green

# 1. Zip files locally
# Create a temporary folder for the payload
$tempDir = Join-Path $env:TEMP "veyviz-deploy"
if (Test-Path $tempDir) { Remove-Item $tempDir -Recurse -Force }
New-Item -ItemType Directory -Path $tempDir | Out-Null

# Items to deploy
$itemsToCopy = @(
    "apps",
    "services",
    "libs",
    "runtime",
    "docker",
    "keycloak",
    "vm-setup",
    "tools",
    "docs",
    "scripts"
)

# Files to copy: Copy ALL root files to ensure config files (eslint, prettier, tsconfig, etc.) are included
# Excluding .env (local secrets), .git, and specific OS/editor files.
Get-ChildItem -Path . -File | Where-Object { 
    $_.Name -ne ".env" -and 
    ($IncludeEnvVm -or $_.Name -ne ".env.vm") -and
    $_.Name -notlike ".env.vm.bak*" -and
    $_.Name -notlike ".env.vm.runtime*" -and
    $_.Name -notlike ".tmp*" -and
    $_.Name -notlike "tmp-*" -and
    $_.Name -notlike "temp_*" -and
    $_.Name -ne ".DS_Store" -and
    $_.Name -ne "Thumbs.db"
} | ForEach-Object {
    if (Test-Path -LiteralPath $_.FullName) {
        Copy-Item -LiteralPath $_.FullName $tempDir
    }
}

if ($IncludeEnvVm) {
    Write-Host "Including .env.vm in deployment payload..." -ForegroundColor Yellow
} elseif (Test-Path ".env.vm") {
    Write-Host "By default, .env.vm is excluded from deployment to avoid accidental production env overwrite." -ForegroundColor Yellow
    Write-Host "Use -IncludeEnvVm only when you intentionally want to push .env.vm changes to the VM." -ForegroundColor Yellow
}

# Use Robocopy for directories to robustly exclude busy/deep folders like node_modules
# /MIR :: Mirror a directory tree (equivalent to /E plus /PURGE).
# /XD  :: Exclude Directories matching given names/paths.
# /XF  :: Exclude Files matching given names/paths.
# /NFL :: No File List - don't log file names.
# /NDL :: No Directory List - don't log directory names.
# /NJH :: No Job Header.
# /NJS :: No Job Summary.
foreach ($item in $itemsToCopy) {
    if (Test-Path $item) {
        Write-Host "Mirroring $item (excluding node_modules)..." -ForegroundColor Cyan
        $src = Join-Path (Get-Location) $item
        $dst = Join-Path $tempDir $item
        
        $excludedFiles = @(".DS_Store")
        if ($item -eq "runtime") {
            # runtime/generated is owned by the live stack. Mirroring local empty
            # generated files here would remove the VM's active camera config.
            $excludedFiles += @(
                "processor-cameras.json",
                "live-transcoder-cameras.json",
                "mediamtx.yml"
            )
        }

        # robocopy returns exit codes that are not always errors (0-7 are success/partial)
        # We suppress output to avoid noise, but robocopy is VERY fast.
        $robocopyArgs = @(
            $src,
            $dst,
            "/MIR",
            "/XD",
            "node_modules",
            ".git",
            ".next",
            "dist",
            "coverage",
            ".turbo",
            "build",
            "/XF"
        ) + $excludedFiles + @("/NFL", "/NDL", "/NJH", "/NJS")
        & robocopy @robocopyArgs
        if ($LASTEXITCODE -gt 7) {
            throw "Robocopy failed for $item with exit code $LASTEXITCODE"
        }
    } else {
        Write-Host "Warning: $item not found!" -ForegroundColor Yellow
    }
}

# Compress
$archivePath = Join-Path (Get-Location) $ARCHIVE_NAME
if (Test-Path $archivePath) { Remove-Item $archivePath }

if ($useTarArchive) {
    Write-Host "Creating tar archive..." -ForegroundColor Green
    & tar.exe -czf $archivePath -C $tempDir .
    if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed to create $ARCHIVE_NAME"
    }
} else {
    Write-Host "Creating zip archive..." -ForegroundColor Green
    Compress-Archive -Path "$tempDir\*" -DestinationPath $archivePath
}

# Clean up temp
Remove-Item $tempDir -Recurse -Force

# 2. Prepare Remote VM
$remotePrepCommand = if ($useZipArchive) {
    "sudo apt-get update && sudo apt-get install -y unzip && mkdir -p $REMOTE_TARGET"
} else {
    "mkdir -p $REMOTE_TARGET"
}
Write-Host "Preparing remote VM..." -ForegroundColor Green
& $gcloudCli compute ssh $VM_NAME --project=$PROJECT_ID --zone=$ZONE --command $remotePrepCommand
if ($LASTEXITCODE -ne 0) {
    throw "gcloud compute ssh failed while preparing the remote VM"
}

# 3. Upload archive
Write-Host "Uploading $ARCHIVE_NAME to VM..." -ForegroundColor Green
# We upload to /tmp first to avoid pscp issues with ~ expansion and permissions
& $gcloudCli compute scp $archivePath "$($VM_NAME):/tmp/$ARCHIVE_NAME" --project=$PROJECT_ID --zone=$ZONE
if ($LASTEXITCODE -ne 0) {
    throw "gcloud compute scp failed while uploading the deployment archive"
}

# 4. Extract Remote
Write-Host "Extracting files on VM..." -ForegroundColor Green
$remoteExtractCommand = if ($useZipArchive) {
    "sudo unzip -oq /tmp/$ARCHIVE_NAME -d $REMOTE_TARGET"
} else {
    "sudo tar -xzf /tmp/$ARCHIVE_NAME -C $REMOTE_TARGET"
}

# Remove deploy-owned source directories before extracting so deleted local files
# cannot survive on the VM and poison future Docker builds. Keep runtime/ intact:
# runtime/generated is owned by the live stack and carries active camera manifests.
$remoteCleanCommand = @(
    "mkdir -p $REMOTE_TARGET",
    "rm -rf $REMOTE_TARGET/apps $REMOTE_TARGET/services $REMOTE_TARGET/libs $REMOTE_TARGET/docker $REMOTE_TARGET/keycloak $REMOTE_TARGET/vm-setup $REMOTE_TARGET/tools $REMOTE_TARGET/docs $REMOTE_TARGET/scripts"
) -join " && "

$remoteCommand = "{0} && {1} && sudo chown -R `$USER:`$USER {2} && find {2} -type d -exec chmod 755 {{}} + && find {2}/vm-setup -maxdepth 1 -type f -name '*.sh' -exec chmod 755 {{}} + && rm /tmp/{3}" -f $remoteCleanCommand, $remoteExtractCommand, $REMOTE_TARGET, $ARCHIVE_NAME
& $gcloudCli compute ssh $VM_NAME --project=$PROJECT_ID --zone=$ZONE --command $remoteCommand
if ($LASTEXITCODE -ne 0) {
    throw "gcloud compute ssh failed while extracting the deployment archive"
}

# 5. Cleanup Local archive
Remove-Item $archivePath

Write-Host "Deployment Transfer Complete!" -ForegroundColor Green
Write-Host "You can now SSH into the VM and run setup:"
Write-Host "gcloud compute ssh $VM_NAME --zone=$ZONE"
Write-Host "cd $REMOTE_TARGET"
Write-Host "./vm-setup/setup.sh"
