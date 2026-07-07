param(
  [string]$ProjectId = "",
  [string]$Zone = "asia-south1-a",
  [string]$VmName = "veyviz-hub-vm"
)

$ErrorActionPreference = "Stop"

if (-not $ProjectId) {
  $ProjectId = (gcloud config get-value project).Trim()
}

if (-not $ProjectId) {
  throw "ProjectId is required."
}

$serviceAccount = (
  gcloud compute instances describe $VmName `
    --zone=$Zone `
    --project=$ProjectId `
    --format="value(serviceAccounts[0].email)"
).Trim()

if (-not $serviceAccount) {
  throw "No service account attached to $VmName."
}

Write-Host "Enabling Secret Manager API for $ProjectId..."
gcloud services enable secretmanager.googleapis.com --project=$ProjectId

Write-Host "Granting roles/secretmanager.secretAccessor to $serviceAccount..."
gcloud projects add-iam-policy-binding $ProjectId `
  --member="serviceAccount:$serviceAccount" `
  --role="roles/secretmanager.secretAccessor" | Out-Null

Write-Host "Applying cloud-platform scope to $VmName..."
gcloud compute instances set-service-account $VmName `
  --zone=$Zone `
  --project=$ProjectId `
  --service-account=$serviceAccount `
  --scopes=cloud-platform

Write-Host "Secret Manager access configured for $VmName ($serviceAccount)."
