#!/usr/bin/env bash
# One-time bootstrap script for an Ubuntu 24.04 AWS EC2 instance (t4g.small / t3.small).
# Run as a user with sudo privileges:
#   bash scripts/deploy/setup-ec2.sh

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/nexus-chat}"
REPO_URL="${REPO_URL:-https://github.com/Rajat25022005/Nexus-chat.git}"
SWAP_SIZE="${SWAP_SIZE:-4G}"

echo "==> [1/4] Configuring ${SWAP_SIZE} swapfile (protects 2 GB RAM hosts during builds)..."
if ! swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l "${SWAP_SIZE}" /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
fi
sudo sysctl -w vm.swappiness=10 >/dev/null
if ! grep -q '^vm.swappiness=' /etc/sysctl.conf; then
  echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf >/dev/null
fi

echo "==> [2/4] Installing Docker Engine, Compose plugin, git, and ufw..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg git ufw

if ! command -v docker >/dev/null 2>&1; then
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "${VERSION_CODENAME}") stable" | \
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

sudo usermod -aG docker "$USER" || true
sudo systemctl enable --now docker

echo "==> [3/4] Configuring UFW firewall (ports 22, 80, 443 only)..."
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw --force enable

echo "==> [4/4] Preparing repository directory at ${APP_DIR}..."
if [ ! -d "${APP_DIR}/.git" ]; then
  sudo mkdir -p "${APP_DIR}"
  sudo chown -R "$USER:$USER" "${APP_DIR}"
  git clone "${REPO_URL}" "${APP_DIR}"
else
  echo "Repository already exists at ${APP_DIR}, skipping clone."
fi

cat <<EOF

======================================================================
Bootstrap complete! Next steps:

1. Re-login (or run 'newgrp docker') so your user picks up docker group.
2. Create and edit your production environment file:
     cd ${APP_DIR}
     cp .env.production.example .env.production
     nano .env.production
3. Start the production stack:
     docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
======================================================================
EOF
