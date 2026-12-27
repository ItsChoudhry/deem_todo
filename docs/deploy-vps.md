# Deploying Deem's Todo on a VPS

Runs **Rust Axum server + SQLite + React PWA** behind **Nginx Proxy Manager (`vps-proxy`)** on the shared `proxy` Docker network using the prebuilt image from GitHub Actions (`ghcr.io/itschoudhry/deem_todo:latest`).

## 1. On the VPS

Make sure `vps-proxy` is already running (so the `proxy` Docker network exists), then:

```bash
git clone git@github.com:ItsChoudhry/deem_todo.git ~/deem-todo
cd ~/deem-todo
docker compose pull && docker compose up -d
```

*(For a private GHCR package, ensure Docker on the VPS is logged into `ghcr.io` with a PAT that has `read:packages`, and mount `~/.docker/config.json` into Watchtower if using Watchtower for private pulls — or set the GHCR package visibility to Public.)*

## 2. Map Domain in Nginx Proxy Manager

Open the NPM Web UI → **Hosts → Proxy Hosts → Add Proxy Host**:
- **Domain Names:** `your-todo.duckdns.org` (or your custom domain)
- **Scheme:** `http`
- **Forward Hostname / IP:** `deems-todo-app`
- **Forward Port:** `8080`
- **SSL tab:** Request a new SSL Certificate + Force SSL + HTTP/2 Support → **Save**

Verify it's live:
```bash
curl -s https://your-domain.com/api/v1/health
```

## 3. Enable Automatic Updates in `vps-proxy` Watchtower

Add `deems-todo-app` under `watchtower.command` in `~/vps-proxy/docker-compose.yml` and reload Watchtower:

```bash
cd ~/vps-proxy
docker compose up -d watchtower
```

## 4. Resetting a Forgotten PIN

```bash
docker compose exec app /app/todo-server reset-pin Deem 1234
```

They can sign in with `1234` and change it back anytime in **Settings**.

## 5. Backups

The SQLite database lives in the `todo_data` Docker volume at `/data/todo.db`:

```bash
docker compose exec app cp /data/todo.db /data/todo-backup.db
docker compose cp app:/data/todo-backup.db ./todo-backup-$(date +%F).db
```
