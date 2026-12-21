# MEEKAS VPS deployment

This deployment uses one Docker application container, SQLite stored on the VPS disk, and Caddy as the web proxy. It is suitable for the current single-server POS/KDS deployment. A future multi-server setup should move the database to PostgreSQL.

## First deployment

Run these commands as `root` on the Ubuntu VPS:

```bash
apt-get update
apt-get install -y ca-certificates curl git ufw
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

mkdir -p /opt/meekas/data
git clone https://github.com/tekabedeal-cmyk/MEEKAS.git /opt/meekas/app
cd /opt/meekas/app
cp .env.vps.example .env
nano .env
docker compose -f compose.vps.yaml up -d --build

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
```

Open `https://77.216.217.129` to verify the site. Caddy obtains and renews a short-lived, publicly trusted IP-address certificate automatically. Keep ports 80 and 443 reachable in both the VPS firewall and the VPS provider firewall. The UDP rule enables HTTP/3; HTTPS itself uses TCP 443.

## Preserve the current menu and staff database

The application database is deliberately not in Git. To deploy the current local menu, employees and POS data, copy `backend/gezi.db` into `/opt/meekas/app/data/gezi.db` **before** starting the containers. Take a backup of the VPS `data/gezi.db` first if one already exists.

## HTTPS without a domain

The VPS setup uses the public IP address directly, so a domain name is not required. The `Caddyfile` requests a Let's Encrypt short-lived IP certificate; the `web` service uses Caddy 2.10.1 or newer and keeps certificate data in persistent Docker volumes. Let's Encrypt IP certificates are valid for about six days, so leave Caddy running and keep ports 80 and 443 open for automatic renewal.

After changing deployment files, apply them on the VPS with:

```bash
cd /opt/meekas/app
git pull --ff-only
docker compose -f compose.vps.yaml up -d --build
docker compose -f compose.vps.yaml logs -f web
```

Confirm Caddy obtains the certificate, then open `https://77.216.217.129` in a browser.

## Operations

```bash
cd /opt/meekas/app
git pull --ff-only
docker compose -f compose.vps.yaml up -d --build
docker compose -f compose.vps.yaml logs -f --tail=100
```

Back up `/opt/meekas/app/data/gezi.db` before upgrades and keep a copy off the server.
