param(
    [string]$PROJECT_ID = "",
    [string]$REGION = "asia-south1",
    [string]$DEFAULT_STORAGE_CLASS = "STANDARD",
    [string]$BUCKET_PREFIX = "",
    [string]$VM_SERVICE_ACCOUNT_EMAIL = "",
    [string[]]$CORS_ORIGINS = @("https://app.veyviz.com")
)

$ErrorActionPreference = "Stop"

function Assert-LastExitCode {
    param(
        [string]$Message
    )

    if ($LASTEXITCODE -ne 0) {
        throw $Message
    }
}

function Get-DefaultComputeServiceAccount {
    param(
        [string]$ProjectId
    )

    $projectNumber = (gcloud projects describe $ProjectId --format="value(projectNumber)" --quiet).Trim()
    Assert-LastExitCode "Failed to resolve project number for $ProjectId."
    if (-not $projectNumber) {
        throw "Could not resolve the project number for $ProjectId."
    }
    return "$projectNumber-compute@developer.gserviceaccount.com"
}

if (-not $PROJECT_ID) {
    $PROJECT_ID = (gcloud config get-value project --quiet 2>$null).Trim()
}

if (-not $PROJECT_ID) {
    throw "PROJECT_ID is required. Pass -PROJECT_ID or run 'gcloud config set project <PROJECT_ID>' first."
}

if (-not $BUCKET_PREFIX) {
    $BUCKET_PREFIX = "veyviz-hub-$($PROJECT_ID.ToLower())"
}

if (-not $VM_SERVICE_ACCOUNT_EMAIL) {
    $VM_SERVICE_ACCOUNT_EMAIL = Get-DefaultComputeServiceAccount -ProjectId $PROJECT_ID
}

$bucketConfigs = @(
    @{
        EnvKey = "GCS_ALERTS_BUCKET"
        Suffix = "alerts"
        Lifecycle = @{
            rule = @(
                @{
                    action = @{ type = "Delete" }
                    condition = @{ age = 30 }
                }
            )
        }
    },
    @{
        EnvKey = "GCS_WATCHLIST_BUCKET"
        Suffix = "watchlist"
        Lifecycle = $null
    },
    @{
        EnvKey = "GCS_RECORDINGS_BUCKET"
        Suffix = "recordings"
        Lifecycle = @{
            rule = @(
                @{
                    action = @{ type = "SetStorageClass"; storageClass = "NEARLINE" }
                    condition = @{ age = 30 }
                },
                @{
                    action = @{ type = "SetStorageClass"; storageClass = "COLDLINE" }
                    condition = @{ age = 90 }
                },
                @{
                    action = @{ type = "Delete" }
                    condition = @{ age = 365 }
                }
            )
        }
    },
    @{
        EnvKey = "GCS_REPORTS_BUCKET"
        Suffix = "reports"
        Lifecycle = @{
            rule = @(
                @{
                    action = @{ type = "SetStorageClass"; storageClass = "NEARLINE" }
                    condition = @{ age = 30 }
                },
                @{
                    action = @{ type = "Delete" }
                    condition = @{ age = 180 }
                }
            )
        }
    }
)

Write-Host "Setting project to $PROJECT_ID..." -ForegroundColor Green
gcloud config set project $PROJECT_ID | Out-Null
Assert-LastExitCode "Failed to set gcloud project to $PROJECT_ID."
gcloud services enable storage.googleapis.com iamcredentials.googleapis.com --project $PROJECT_ID | Out-Null
Assert-LastExitCode "Failed to enable the required Google Cloud APIs for storage and signed URLs."

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("veyviz-gcs-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempDir | Out-Null

try {
    $corsFile = Join-Path $tempDir "cors.json"
    $corsPayload = @(
        @{
            origin = $CORS_ORIGINS
            method = @("GET", "HEAD", "OPTIONS")
            responseHeader = @("Content-Type", "Cache-Control", "Content-Length", "Content-Disposition")
            maxAgeSeconds = 3600
        }
    )
    $corsJson = $corsPayload | ConvertTo-Json -Depth 10
    if (-not $corsJson.TrimStart().StartsWith("[")) {
        $corsJson = "[`n$corsJson`n]"
    }
    [System.IO.File]::WriteAllText(
        $corsFile,
        $corsJson,
        [System.Text.UTF8Encoding]::new($false)
    )

    foreach ($bucketConfig in $bucketConfigs) {
        $bucketName = "$BUCKET_PREFIX-$($bucketConfig.Suffix)"
        $bucketUri = "gs://$bucketName"

        Write-Host "Ensuring bucket exists: $bucketUri" -ForegroundColor Cyan
        $null = gsutil ls -b $bucketUri 2>$null
        if ($LASTEXITCODE -ne 0) {
            gsutil mb -b on -c $DEFAULT_STORAGE_CLASS -l $REGION -p $PROJECT_ID $bucketUri | Out-Null
            Assert-LastExitCode "Failed to create $bucketUri."
            Write-Host "Created $bucketUri" -ForegroundColor Green
        } else {
            Write-Host "$bucketUri already exists." -ForegroundColor Yellow
        }

        gsutil pap set enforced $bucketUri | Out-Null
        Assert-LastExitCode "Failed to enable public access prevention on $bucketUri."

        gsutil cors set $corsFile $bucketUri | Out-Null
        Assert-LastExitCode "Failed to configure CORS on $bucketUri."

        gcloud storage buckets add-iam-policy-binding $bucketUri `
            --member="serviceAccount:$VM_SERVICE_ACCOUNT_EMAIL" `
            --role="roles/storage.objectAdmin" `
            --project=$PROJECT_ID `
            --quiet | Out-Null
        Assert-LastExitCode "Failed to grant storage.objectAdmin on $bucketUri to $VM_SERVICE_ACCOUNT_EMAIL."

        if ($bucketConfig.Lifecycle) {
            $lifecycleFile = Join-Path $tempDir "$($bucketConfig.Suffix)-lifecycle.json"
            [System.IO.File]::WriteAllText(
                $lifecycleFile,
                ($bucketConfig.Lifecycle | ConvertTo-Json -Depth 10),
                [System.Text.UTF8Encoding]::new($false)
            )
            gsutil lifecycle set $lifecycleFile $bucketUri | Out-Null
            Assert-LastExitCode "Failed to configure lifecycle policy on $bucketUri."
        }
    }

    gcloud iam service-accounts add-iam-policy-binding $VM_SERVICE_ACCOUNT_EMAIL `
        --member="serviceAccount:$VM_SERVICE_ACCOUNT_EMAIL" `
        --role="roles/iam.serviceAccountTokenCreator" `
        --project=$PROJECT_ID `
        --quiet | Out-Null
    Assert-LastExitCode "Failed to grant iam.serviceAccountTokenCreator to $VM_SERVICE_ACCOUNT_EMAIL."
}
finally {
    if (Test-Path $tempDir) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force
    }
}

Write-Host "`nBucket creation complete." -ForegroundColor Green
Write-Host "Compute service account granted bucket access: $VM_SERVICE_ACCOUNT_EMAIL" -ForegroundColor Green
Write-Host "Resolved runtime values:" -ForegroundColor Green
Write-Host "GCS_PROJECT_ID=$PROJECT_ID"
foreach ($bucketConfig in $bucketConfigs) {
    Write-Host "$($bucketConfig.EnvKey)=$BUCKET_PREFIX-$($bucketConfig.Suffix)"
}
