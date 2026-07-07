$ErrorActionPreference = "Stop"
$ZONE = "asia-south1-a"
$VM_NAME = "ffmpeg-streamer"

Write-Host "Ensuring VM exists..."
# Check if VM exists, if not create it (commented out to avoid errors if exists, assume created)
# gcloud compute instances create $VM_NAME --zone=$ZONE --machine-type=e2-micro --provisioning-model=SPOT --tags=rtsp-streamer

Write-Host "Copying setup script to VM..."
gcloud compute scp vm-setup/remote-streamer.sh ${VM_NAME}:~/setup.sh --zone=$ZONE

Write-Host "Executing setup on VM..."
gcloud compute ssh $VM_NAME --zone=$ZONE --command "chmod +x setup.sh && ./setup.sh"

Write-Host "Streamer setup complete."
Write-Host "To view logs: gcloud compute ssh $VM_NAME --zone=$ZONE --command 'screen -r stream'"
