#!/bin/bash
set -e

# Install dependencies
sudo apt-get update
sudo apt-get install -y ffmpeg screen curl

# Download video if missing
if [ ! -f "slow_paced_video.mp4" ]; then
    echo "Downloading sample video..."
    # A royalty-free stock video (approx 30s)
    curl -L -o slow_paced_video.mp4 "https://download.samplelib.com/mp4/sample-30s.mp4"
fi

# Kill valid existing session
screen -S stream -X quit >/dev/null 2>&1 || true

# Start the loop
# Note: Using 'veryfast' preset to ensure e2-micro (2 vCPU) can handle the encoding in real-time.
# 'medium' preset might cause stuttering on this machine type.
screen -dmS stream bash -c 'while true; do \
    ffmpeg -re -stream_loop -1 -i slow_paced_video.mp4 \
    -c:v libx264 -preset veryfast -crf 20 \
    -pix_fmt yuv420p -profile:v high -level 4.1 \
    -an \
    -f rtsp -rtsp_transport tcp \
    rtsp://publisher:publisher-pass@hub.veyviz.com:8554/agents/demo_agent/cam_01/sd; \
    sleep 2; done'

echo "Stream started in screen session 'stream'."
