#!/bin/bash
set -euo pipefail

# Colors for output
GREEN='\033[0;32m'
NC='\033[0m' # No Color

echo -e "${GREEN}Starting Veyviz Hub VM Setup...${NC}"
chmod +x "$(dirname "$0")"/*.sh 2>/dev/null || true

# 1. Update and Install Essentials
echo -e "${GREEN}[1/5] Installing dependencies...${NC}"
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y git curl wget unzip htop fail2ban jq

# 2. Install Docker
echo -e "${GREEN}[2/5] Installing Docker...${NC}"
if ! command -v docker &> /dev/null; then
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    rm get-docker.sh
    sudo usermod -aG docker $USER
    echo "Docker installed."
else
    echo "Docker already installed."
fi

# 3. Setup Directories
echo -e "${GREEN}[3/5] Creating directory structure...${NC}"
mkdir -p ~/veyviz-hub/docker/caddy
mkdir -p ~/veyviz-hub/keycloak
mkdir -p ~/veyviz-hub/services/api-gateway/src/services

# 4. Setup MediaMTX Specifics (as per mediamtx-vm-setup.md)
echo -e "${GREEN}[4/5] Setting up MediaMTX persistence...${NC}"
sudo mkdir -p /etc/mediamtx
sudo mkdir -p /opt/hd-transcode /etc/hd-transcode /var/log/hd-transcode

# 5. Generate secure credentials if running for the first time
echo -e "${GREEN}[5/6] Ensuring all secrets are cryptographically secure...${NC}"
ENV_FILE="${HOME}/veyviz-hub/.env.vm"

if [ -f "$ENV_FILE" ]; then
    # SEC-04: Replace any weak/default passwords with auto-generated secure values on first run.
    # Each openssl rand -hex 32 generates a unique 64-character hex string.

    # Redis password
    if grep -qE "REDIS_PASSWORD=quadbridge|REDIS_PASSWORD=$" "$ENV_FILE"; then
        NEW_REDIS_PASS=$(openssl rand -hex 32)
        sed -i "s|REDIS_PASSWORD=.*|REDIS_PASSWORD=${NEW_REDIS_PASS}|g" "$ENV_FILE"
        # Also update Redis URL which embeds the password
        sed -i "s|REDIS_URL=redis://:.*@redis|REDIS_URL=redis://:${NEW_REDIS_PASS}@redis|g" "$ENV_FILE"
        echo "  [SEC] Generated new REDIS_PASSWORD"
    fi

    # Keycloak admin password
    if grep -qE "KEYCLOAK_ADMIN_PASSWORD=Keycloak|KEYCLOAK_ADMIN_PASSWORD=$" "$ENV_FILE"; then
        NEW_KC_PASS=$(openssl rand -hex 20)
        sed -i "s|KEYCLOAK_ADMIN_PASSWORD=.*|KEYCLOAK_ADMIN_PASSWORD=${NEW_KC_PASS}|g" "$ENV_FILE"
        sed -i "s|KEYCLOAK_DB_PASSWORD=.*|KEYCLOAK_DB_PASSWORD=${NEW_KC_PASS}|g" "$ENV_FILE"
        echo "  [SEC] Generated new KEYCLOAK_ADMIN_PASSWORD"
    fi

    # TURN server password
    if grep -qE "TURN_PASS=Turn@|TURN_PASS=veyviz-secret|TURN_PASS=$" "$ENV_FILE"; then
        NEW_TURN_PASS=$(openssl rand -hex 16)
        sed -i "s|TURN_PASS=.*|TURN_PASS=${NEW_TURN_PASS}|g" "$ENV_FILE"
        sed -i "s|TURN_CLI_PASSWORD=.*|TURN_CLI_PASSWORD=${NEW_TURN_PASS}|g" "$ENV_FILE"
        echo "  [SEC] Generated new TURN_PASS"
    fi

    echo ""
    echo "[IMPORTANT] New auto-generated bootstrap secrets have been written to ${ENV_FILE}."
    echo "            Move long-term production secrets to GCP Secret Manager and use vm-setup/start-stack.sh."
    echo "            Run: grep -E 'REDIS_PASSWORD|KEYCLOAK_ADMIN|TURN_PASS' ${ENV_FILE}"
    echo "            to view them. Save them in a secure vault before redeploying AI nodes."
else
    echo "[WARN] ${ENV_FILE} not found â€” skipping secret generation. Upload .env.vm first."
fi

# 6. Install Tailscale (Zero-Trust VPN for private inter-service networking)
# SEC-07: Tailscale creates an encrypted WireGuard mesh between this VM and any
# external nodes (e.g., AI GPU machines), so Redis/MQTT never need to be exposed
# to the public internet.
echo -e "${GREEN}[6/7] Installing Tailscale VPN...${NC}"
if ! command -v tailscale &> /dev/null; then
    curl -fsSL https://tailscale.com/install.sh | sh
    echo "  [SEC] Tailscale installed."
else
    echo "  Tailscale already installed."
fi

# Enable and start the Tailscale daemon
sudo systemctl enable tailscaled
sudo systemctl start tailscaled

echo ""
echo "[ACTION REQUIRED] Authenticate this machine to your Tailscale network:"
echo "  Run: sudo tailscale up --advertise-tags=tag:hub-vm"
echo "  Then note the Tailscale IP (e.g. 100.x.x.x) for your AI nodes to connect Redis."

# 7. Final Instructions
echo -e "${GREEN}[7/7] Setup complete!${NC}"
echo "Please log out and log back in to apply Docker group changes."
echo "Then upload your .env.vm and docker-compose.vm.yml to ~/veyviz-hub/"
echo "Use ./vm-setup/start-stack.sh to launch with Secret Manager-backed runtime env injection."
