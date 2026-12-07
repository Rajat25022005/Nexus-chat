# Low-Cost AWS EC2 Deployment Guide (\$70 Credits = ~4–5 Months Runway)

This guide deploys the entire Nexus Chat backend (`nexus-api`, `nexus-socket`, `nexus-ai-gateway`, `nexus-ai-worker`, `nexus-billing`, PostgreSQL 16, Redis 7, MinIO, Pub/Sub emulator, and automatic HTTPS via Caddy) on a **single low-cost AWS EC2 instance** — avoiding expensive NAT Gateways, ALBs, EKS, or RDS fees.

## Estimated Monthly Cost

| Option | Instance | Specs | Compute | 20 GB `gp3` EBS | Total / mo | Runway on \$70 |
|---|---|---|---|---|---|---|
| **Longest runway (Recommended)** | `t4g.small` (ARM64) | 2 vCPU, 2 GB RAM + 4 GB swap | ~\$12.00 | ~\$1.60 | **~\$13.60/mo** | **~5 months** |
| **x86 alternative** | `t3.small` (x86_64) | 2 vCPU, 2 GB RAM + 4 GB swap | ~\$15.00 | ~\$1.60 | **~\$16.60/mo** | **~4.2 months** |

> [!NOTE]
> Heavy local PyTorch/BGE-M3 embeddings (`nexus-rag` + `qdrant`) are placed behind an optional Docker Compose profile (`--profile rag`) so the core chat + streaming AI stack runs smoothly within 2 GB RAM. If you later upgrade to an 8 GB host (`t3.large`), run with `--profile rag`.

---

## Step 1: Launch the EC2 Instance

1. Open **AWS Console → EC2 → Launch Instance** (pick **`ap-south-1` (Mumbai)** or **`us-east-1`**).
2. **AMI**: Ubuntu Server 24.04 LTS (**64-bit Arm** for `t4g.small`, or **64-bit x86** for `t3.small`).
3. **Instance type**: `t4g.small` (cheapest, longest runway) or `t3.small`.
4. **Key pair**: Create/download a `.pem` SSH key pair (keep it safe — you'll also use it for GitHub Actions auto-deploy).
5. **Network / Security Group**: Allow only:
   - `22` (SSH — restrict to **My IP** or add GitHub Actions later)
   - `80` (HTTP — required for Let's Encrypt certificate verification)
   - `443` (HTTPS)
6. **Storage**: `20 GiB` **`gp3`** EBS volume.
7. **Elastic IP** (recommended, free while attached to a running instance): Allocate an Elastic IP in **EC2 → Elastic IPs** and associate it with your instance so the IP never changes on reboot.

## Step 2: Set an AWS Budget Alert (Important!)

Open **AWS Billing → Budgets → Create budget** (Zero-spend or Monthly Cost budget) and add email alerts at **\$25**, **\$50**, and **\$65** so you are notified before your \$70 credits run out.

## Step 3: Point Your DNS Records

In your DNS provider for `nexusainow.online`, add two `A` records pointing to your EC2 Elastic IP:

| Type | Name | Value |
|---|---|---|
| `A` | `api` | `<EC2_ELASTIC_IP>` |
| `A` | `ws` | `<EC2_ELASTIC_IP>` |

Caddy will automatically issue and renew free Let's Encrypt TLS certificates for `https://api.nexusainow.online` and `https://ws.nexusainow.online`.

## Step 4: Bootstrap the Server & Start the Stack

SSH into your EC2 instance:
```bash
ssh -i your-key.pem ubuntu@<EC2_ELASTIC_IP>
```

Since the repository is private, clone it first (or create a GitHub Personal Access Token / deploy key), then run the bootstrap script:
```bash
# Install git & clone (or copy setup-ec2.sh)
sudo apt-get update && sudo apt-get install -y git
sudo mkdir -p /opt/nexus-chat && sudo chown -R "$USER:$USER" /opt/nexus-chat
git clone https://github.com/Rajat25022005/Nexus-chat.git /opt/nexus-chat
cd /opt/nexus-chat

# Run one-time setup (creates 4 GB swap, installs Docker, enables UFW)
bash scripts/deploy/setup-ec2.sh
newgrp docker

# Configure production environment variables
cp .env.production.example .env.production
nano .env.production

# Start all core services + Caddy auto-HTTPS
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Verify everything is running and HTTPS works:
```bash
docker compose -f docker-compose.prod.yml ps
curl -I https://api.nexusainow.online/health
```

## Step 5: Connect the Frontend & Enable Auto-Deploy

1. **Point the frontend to your new AWS backend**:
   Update `client/.env.production`:
   ```env
   VITE_REST_API_URL=https://api.nexusainow.online
   VITE_SOCKET_URL=https://ws.nexusainow.online
   ```
   Pushing this change to `master` automatically redeploys Firebase Hosting via `.github/workflows/deploy-frontend.yml`.

2. **Enable automatic backend deploys on push to `master`**:
   In **GitHub → Settings → Secrets and variables → Actions**, add:
   - `EC2_HOST`: your EC2 Elastic IP (or `api.nexusainow.online`)
   - `EC2_USER`: `ubuntu`
   - `EC2_SSH_KEY`: the full contents of your `.pem` private key

   Once set, `.github/workflows/deploy-backend.yml` will automatically pull, rebuild, restart, and prune old Docker images whenever `services/**`, `proto/**`, `docker-compose.prod.yml`, or `Caddyfile` changes on `master`.
