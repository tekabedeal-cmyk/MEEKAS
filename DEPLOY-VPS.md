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
ufw --force enable
```

Open `http://77.216.217.129` to verify the site. Do not put customer ordering into general use until HTTPS is enabled.

## Preserve the current menu and staff database

The application database is deliberately not in Git. To deploy the current local menu, employees and POS data, copy `backend/gezi.db` into `/opt/meekas/app/data/gezi.db` **before** starting the containers. Take a backup of the VPS `data/gezi.db` first if one already exists.

## Enable the domain and HTTPS

Create DNS `A` records for `meekastrading.com`, `www`, `cafe`, `cloud`, and `erp`, all pointing to `77.216.217.129`. Then change `Caddyfile` to:

```caddyfile
meekastrading.com, www.meekastrading.com, cafe.meekastrading.com, cloud.meekastrading.com, erp.meekastrading.com {
	encode zstd gzip
	reverse_proxy app:8000
}
```

Open port 443 with `ufw allow 443/tcp`, then run:

```bash
docker compose -f compose.vps.yaml up -d
```

Caddy obtains and renews HTTPS certificates automatically when the DNS records point to the VPS.

## Operations

```bash
cd /opt/meekas/app
git pull --ff-only
docker compose -f compose.vps.yaml up -d --build
docker compose -f compose.vps.yaml logs -f --tail=100
```

Back up `/opt/meekas/app/data/gezi.db` before upgrades and keep a copy off the server.
