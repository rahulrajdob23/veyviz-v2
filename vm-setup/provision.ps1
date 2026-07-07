param(
    [string]$PROJECT_ID = "",
    [string]$REGION = "asia-south1",
    [string]$ZONE = "asia-south1-a",
    [string]$VM_NAME = "veyviz-hub-vm",
    [string]$IP_NAME = "veyviz-hub-ip",
    [string]$NETWORK_TAG = "veyviz-hub",
    [string]$MACHINE_TYPE = "e2-standard-2",
    [string]$BOOT_DISK_SIZE = "30GB",
    [string]$BOOT_DISK_TYPE = "pd-balanced",
    [bool]$ENABLE_SPOT = $false,
    [string]$LABELS = "app=veyviz,service=hub-dashboard,env=prod,owner=platform,cost_center=engineering",
    [switch]$ALLOW_PUBLIC_RTSP_INGEST,
    [switch]$SKIP_BUCKET_PROVISIONING,
    [string]$GCS_BUCKET_PREFIX = ""
)

if (-not $PROJECT_ID) {
    $PROJECT_ID = (gcloud config get-value project).Trim()
}

if (-not $PROJECT_ID) {
    throw "PROJECT_ID is required."
}

Write-Host "Setting project to $PROJECT_ID..." -ForegroundColor Green
gcloud config set project $PROJECT_ID

if (-not $SKIP_BUCKET_PROVISIONING) {
    Write-Host "Ensuring required GCS buckets exist..." -ForegroundColor Green
    $bucketScript = Join-Path $PSScriptRoot "create-buckets.ps1"
    $bucketArgs = @{
        PROJECT_ID = $PROJECT_ID
        REGION = $REGION
    }
    if ($GCS_BUCKET_PREFIX) {
        $bucketArgs["BUCKET_PREFIX"] = $GCS_BUCKET_PREFIX
    }
    & $bucketScript @bucketArgs
}

# 1. Reserve Static IP
Write-Host "Reserving Static IP '$IP_NAME'..." -ForegroundColor Green
# Check if exists first (simple check)
$ipExists = gcloud compute addresses list --filter="name=($IP_NAME)" --format="value(name)"
if (-not $ipExists) {
    gcloud compute addresses create $IP_NAME --region=$REGION
} else {
    Write-Host "IP '$IP_NAME' already exists." -ForegroundColor Yellow
}

$STATIC_IP = gcloud compute addresses describe $IP_NAME --region=$REGION --format="value(address)"
Write-Host "Reserved IP: $STATIC_IP" -ForegroundColor Cyan

# 2. Firewall Rules
Write-Host "Creating Firewall Rules..." -ForegroundColor Green

# Use a function to avoid errors if rule exists
function Create-FirewallRule {
    param ($Name, $Allow, $Tags)
    $ruleExists = gcloud compute firewall-rules list --filter="name=($Name)" --format="value(name)"
    if (-not $ruleExists) {
        gcloud compute firewall-rules create $Name --allow=$Allow --target-tags=$Tags --description="Veyviz Hub Rule"
        Write-Host "Created rule: $Name"
    } else {
        Write-Host "Rule '$Name' already exists." -ForegroundColor Yellow
    }
}

Create-FirewallRule -Name "allow-veyviz-web" -Allow "tcp:80,tcp:443" -Tags $NETWORK_TAG
Create-FirewallRule -Name "allow-veyviz-streaming-playback" -Allow "tcp:8888,tcp:8889,udp:8000" -Tags $NETWORK_TAG
Create-FirewallRule -Name "allow-veyviz-webrtc" -Allow "tcp:3478,udp:3478,udp:49160-49200" -Tags $NETWORK_TAG
if ($ALLOW_PUBLIC_RTSP_INGEST) {
    Create-FirewallRule -Name "allow-veyviz-rtsp-ingest" -Allow "tcp:8554" -Tags $NETWORK_TAG
}

# 3. Create VM
Write-Host "Creating VM '$VM_NAME'..." -ForegroundColor Green
$vmExists = gcloud compute instances list --filter="name=($VM_NAME)" --format="value(name)"

if (-not $vmExists) {
    $spotArgs = @()
    if ($ENABLE_SPOT) {
        $spotArgs = @("--provisioning-model=SPOT", "--instance-termination-action=STOP")
    }

    gcloud compute instances create $VM_NAME `
        --zone=$ZONE `
        --machine-type=$MACHINE_TYPE `
        --image-family=debian-12 `
        --image-project=debian-cloud `
        --boot-disk-size=$BOOT_DISK_SIZE `
        --boot-disk-type=$BOOT_DISK_TYPE `
        --address=$STATIC_IP `
        --tags=$NETWORK_TAG `
        --labels=$LABELS `
        --service-account=default `
        --scopes=cloud-platform `
        @spotArgs `
        --metadata=enable-oslogin=TRUE
    Write-Host "VM Created successfully!" -ForegroundColor Green
} else {
    Write-Host "VM '$VM_NAME' already exists." -ForegroundColor Yellow
}

Write-Host "`nProvisioning Complete!" -ForegroundColor Green
Write-Host "VM Name: $VM_NAME"
Write-Host "Public IP: $STATIC_IP"
Write-Host "Zone: $ZONE"
Write-Host "`nNext Steps:"
Write-Host "1. Update your Domain DNS to point to $STATIC_IP"
Write-Host "2. Copy files to VM: 'scp -r . ...'"
Write-Host "3. Run vm-setup\\configure-secret-manager-access.ps1 and vm-setup\\initialize-secret-manager.ps1"
Write-Host "4. SSH into VM and run setup."
