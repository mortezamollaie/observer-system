# Observer

Observer is a self-hosted operations dashboard for teams that run their own Linux servers. It connects to servers over SSH to monitor them, runs saved command projects and deployments, backs up container databases to S3-compatible storage, and starts short-lived development environments for branches, all from one web interface.

## Features

- **Server monitoring:** SSH connectivity checks, CPU, memory, disk, load and network samples, service probes (TCP, HTTP, HTTPS) and HTTP uptime monitors.
- **Alerts:** webhook alerts (Slack, Discord, Mattermost) for outages, resource thresholds and failing probes, SMS alerts through SMS.ir, and Telegram notifications.
- **Server tools:** an audited in-browser SSH terminal, Docker container lists, live container logs and container shells.
- **Command projects:** ordered command steps for one server or several, `{{name}}` variables requested at run time, nested folders, tags, run history and live output.
- **Auto Deploy:** GitHub and Gitea webhooks that run a command project on pushes, merged pull requests, or both.
- **Project pools:** track project folders on your servers, edit their `.env`, deploy with Docker Compose or saved commands, bind domains through Nginx, and start per-branch development environments with HTTPS.
- **Backups:** S3 accounts and buckets, backup freshness and retention per project, and scheduled PostgreSQL, MySQL, MariaDB, MongoDB and Redis dumps from running containers.
- **Integrations:** a GitHub App for repositories and pull requests, ArvanCloud DNS records, and VPN links (sing-box) used to reach blocked APIs such as Telegram.
- **Access control:** server groups with viewer, operator and maintainer roles, and per-feature permissions for users.

## Architecture

Docker Compose runs these services:

| Service | Role |
| --- | --- |
| `frontend` | Nginx serving the React dashboard and proxying `/api` to the backend. The only service published on a host port. |
| `backend` | FastAPI API, WebSocket terminals and log streams. |
| `worker` | Scheduled jobs: server checks, probes, uptime, alerts, retention, bucket sync and container backups. |
| `command-worker` | Command runs, deployments, installers and development environments. |
| `vpn-worker` | Health checks for VPN links through a local sing-box engine. |
| `telegram-worker` | Queued Telegram notifications. |
| `postgres` | PostgreSQL 16 database. |

## Requirements

- Docker Engine with the Docker Compose v2 plugin.
- About 2 GB of RAM and a few GB of disk for the images and the database.
- For servers you add: SSH access with a key or password. Docker features need Docker on that server, used directly or through passwordless `sudo`.

## Quick start

1. Clone the repository and create your configuration:

   ```bash
   git clone https://github.com/mortezamollaie/observer-system.git
   cd observer-system
   cp .env.example .env
   ```

2. Replace the example values in `.env`. Observer refuses to start while they are unchanged.

   - `POSTGRES_PASSWORD`, and the same password inside `DATABASE_URL`.
   - `SECRET_KEY`: a random value of at least 32 characters, for example from `openssl rand -base64 48`.
   - `CREDENTIAL_ENCRYPTION_KEY`: a Fernet key, for example from

     ```bash
     python3 -c 'import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())'
     ```

     Keep this key stable and back it up: saved SSH keys, tokens and other credentials can only be decrypted with it.
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD` (16 characters or more): the administrator created on first start.

3. Build and start the stack:

   ```bash
   docker compose up --build -d
   ```

4. Open `http://localhost:3000` and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

Check the services with `docker compose ps` and follow their logs with `docker compose logs -f backend worker command-worker`.

## Production deployment

Compose publishes the dashboard on `127.0.0.1:3000` only. To serve it publicly:

1. In `.env`, set `APP_ENV=production`, set `FRONTEND_ORIGIN` and `OBSERVER_PUBLIC_URL` to the public HTTPS origin (for example `https://observer.example.com`), and keep `APP_BIND_HOST=127.0.0.1` when the reverse proxy runs on the same host.
2. Put a TLS reverse proxy in front of it. It must pass WebSocket upgrades, which the terminals and log streams use. An Nginx example:

   ```nginx
   server {
       listen 443 ssl http2;
       server_name observer.example.com;
       ssl_certificate     /etc/letsencrypt/live/observer.example.com/fullchain.pem;
       ssl_certificate_key /etc/letsencrypt/live/observer.example.com/privkey.pem;

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection "upgrade";
           proxy_read_timeout 1h;
       }
   }
   ```

3. Restart the stack with `docker compose up -d` so the new settings apply.

In production, session cookies are marked `Secure`, so the dashboard only works over HTTPS.

## Updating

```bash
git pull
docker compose up --build -d
```

Database schema changes are applied automatically when the backend starts.

## Backing up Observer

Back up these three things together:

- The PostgreSQL database, for example `docker compose exec postgres pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > observer.sql`.
- The `./data/project-logos` directory.
- Your `.env`, above all `CREDENTIAL_ENCRYPTION_KEY`. Without it, the credentials stored in the database cannot be decrypted.

## Configuration reference

`.env.example` lists every environment variable with a short description. The main settings are:

| Variable | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Database created by the `postgres` service |
| `DATABASE_URL` | PostgreSQL connection string used by the backend and workers |
| `SECRET_KEY` | Signing secret for sessions |
| `CREDENTIAL_ENCRYPTION_KEY` | Fernet key that encrypts stored credentials |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Administrator created on first start |
| `APP_ENV` | `development` or `production` |
| `APP_PORT`, `APP_BIND_HOST` | Host port and address where the dashboard is published |
| `FRONTEND_ORIGIN` | Browser origin allowed to call the API |
| `OBSERVER_PUBLIC_URL` | Public root URL, used to build GitHub App and webhook URLs |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Session lifetime, from 5 to 60 minutes |
| `SERVER_CHECK_INTERVAL_MINUTES` | Initial server check interval; change it later in Settings |
| `ALERT_WEBHOOK_URL` | Optional default webhook for alerts |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG` | GitHub App identity |
| `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET` | GitHub App signing key and webhook secret |
| `IMAGE_REGISTRY`, `PIP_INDEX_URL`, `DEBIAN_MIRROR`, `NPM_REGISTRY` | Optional build mirrors; leave blank for the official registries |

### Build mirrors

The images build from Docker Hub, PyPI, Debian and npm by default. Where those are slow or blocked, set the mirror variables in `.env` before `docker compose build`. `IMAGE_REGISTRY` replaces `docker.io/library` for the base images, and `DEBIAN_MIRROR` replaces `deb.debian.org` and must serve both `/debian` and `/debian-security`.

## Add a server

Open **Servers → Add server**, enter the server's SSH address and credentials, then complete the connection check. Install the generated public key in the remote account's `~/.ssh/authorized_keys` if you use key authentication. Observer records the SSH host fingerprint on first trust and checks it on later connections.

## Connect GitHub repositories

Create a GitHub App for this Observer deployment and make it available to any account that should be able to install it. Set `OBSERVER_PUBLIC_URL`, `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_APP_WEBHOOK_SECRET` in that deployment's environment. In GitHub App settings, enable the webhook and copy the Setup URL and Webhook URL shown in **GIT → Repositories**. Use the same webhook secret in GitHub and Observer. Grant read access to pull requests to display their descriptions and changed-file diffs; repository metadata is required to list repositories. Subscribe to `installation`, `installation_repositories`, and `pull_request` so Observer can keep repository access and pull-request status in sync.

## VPN links

The VPN page accepts HTTPS subscription URLs and individual VLESS, VMess, Trojan, Shadowsocks, Hysteria2, TUIC, SOCKS, and HTTP links. Imported credentials and subscription URLs are encrypted at rest. VPN server addresses must resolve to public IP addresses; Shadowsocks plugin links and unsupported transports are rejected with an import error.

## Run project-pool development environments

Register the repository and project under **PROJECT POOLS → Repositories** and **Projects**. On the project row, choose **Configure environment profile** and set the repository-relative Dockerfile path and build context, application port, optional runtime-command override and seed command, health path, lifetime, and resource limits. Observer checks out the selected branch and builds a dedicated image from that source for each environment; it does not start the app from a generic development image. Assign the Observer users allowed to start environments. An optional HTTPS Git token is encrypted at rest and is never returned by the API.

The target server must already be registered with working SSH credentials and a verified host key, run Docker Engine in single-node Swarm manager mode, and have host Nginx, Certbot with the Nginx plugin, `systemd`, and non-interactive sudo available. The domain DNS must point to this server, and inbound TCP ports 80 and 443 must be reachable for HTTP routing and certificate issuance. In **PROJECT POOLS → Environments**, choose the project, server, bound domain, branch, and lifetime. Observer clones that branch, builds its Dockerfile into a per-environment image, and starts the app as a Docker container with its host port bound only to `127.0.0.1`. The project profile can optionally attach a private PostgreSQL service and isolated network, with configurable database name, user, image, and encrypted password; frontend-only projects can disable the database. Observer then installs an Nginx site for the domain, requests a certificate through Certbot, and marks the environment Ready after the HTTPS health check succeeds. The app port is not published on external interfaces; Nginx is the public entry point on 80/443. The page shows stage history, errors, retries, and manual cleanup; the worker also removes environments after their configured lifetime. Ready environments provide an audited interactive shell for authorized users; terminal contents are not stored.

Environment cloning currently accepts HTTPS repository URLs. Git access tokens can be configured per project for private HTTPS repositories. Observer manages only its own marked Nginx site files and leaves issued certificates in place for Certbot renewal. DNS must resolve to the server before environment creation; no Traefik network or image-based proxy is used.

Project creation also supports services started from the tracked build folder with Docker Compose, including ordinary mappings such as `8020:8000`. Port scans inspect running containers belonging to that project and show their Compose service names, published host ports, and container ports. On the Domain step, choose the web service's published host port (`8020` in this example). Nginx connects through `127.0.0.1` for IPv4 wildcard publications, `::1` for IPv6 wildcard publications, or the specific published host IP. Observer rechecks project ownership and the current binding before installing the route and leaves the Compose file and Docker bindings unchanged. A database port is not an HTTP application upstream.

Open a created project's **Manage environment and deployment** action to edit and save its `.env`, including projects already running. Save changes before choosing **Redeploy** (current source) or **Update & deploy** (latest code from the saved branch, preserving the saved `.env`). Docker Compose deployments use the existing Compose project name and rebuild/recreate services without removing data volumes or domain routes; Compose v2 with `--wait` is required. Your Compose file must reference variables through `environment` interpolation or `env_file` for them to reach its services. The **Commands** section supports up to 50 named, ordered steps with individual timeouts; steps run from the tracked project folder and stop after the first failure. Choose **Saved commands** to use that sequence for deployment. Runs execute in the command worker, survive page navigation, and appear in project run history. Existing multiline commands are kept as a single step. Concurrent project operations are blocked, and stale `.env` edits must be reloaded before saving.

## Configure monitoring and SMS

Use **Settings** to change the global monitoring interval and configure the SMS.ir API key, pattern ID, and pattern parameter names. Use **Notifications** to choose a server, set its CPU, memory, and disk thresholds, and provide the recipient number. A test-send action is available in Settings. Alerts are sent when a metric reaches its threshold and become eligible again after it falls below the threshold.

The Settings page also reports worker schedules and the last recorded execution of each job.

## Reference project directory

Resources > Projects stores project names, plain-text descriptions and uploaded logos independently of deployment projects. Administrators create projects and open them to edit or delete their reference information. Logos accept PNG, JPEG and WebP up to 2 MB and 16 megapixels; the server normalizes them to PNG.

Compose bind-mounts `./data/project-logos` on the deployment host into `/var/lib/observer/project-logos` in the backend. The one-shot `project-media-init` service sets ownership to UID/GID 10001 before backend startup. The backend remains read-only except for this mount and its temporary directory. Keep this host directory alongside the deployment and back it up together with PostgreSQL. Container rebuilds and recreation preserve these files. `PROJECT_MEDIA_DIR` configures the in-container location only when the mount is adjusted to match. Logo requests require an administrator session. Replacing a logo or deleting its reference project removes the old file.

Each reference project can also track multiple hosted sources, such as a backend or frontend, with an optional domain, port, and GitHub repository URL. A source can point to a registered Observer server, an external server with a title and IP address, or another provider/location such as Cloudflare. Source records are shown on the project detail page and can be edited or removed independently. Removing a reference project removes its sources; removing a monitored server preserves the source and clears its server link.

## Development

The simplest development setup is the Compose stack with `APP_ENV=development` in `.env`. Rebuild a service after changing its code, for example `docker compose up --build -d backend`.

Run the backend tests inside the backend image, so the dependencies match production:

```bash
docker compose run --rm --no-deps -v "$PWD/backend:/app" backend python -m unittest discover -s tests
```

To work on the backend without Docker, use Python 3.12 and lint with Ruff:

```bash
cd backend
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt ruff
python -m unittest discover -s tests
ruff check app tests
```

Check that the frontend builds:

```bash
cd frontend
npm ci
npm run build
```

For a separate development database, `docker compose exec backend python -m app.scripts.seed_command_demo` explicitly adds 15 fictional command projects, sample run history, three servers without SSH credentials, and nested folders. The **Monitoring** folder has nine projects to exercise pagination. The seed can be repeated without duplicating its records and refuses to run outside `APP_ENV=development`. It does not create login credentials; sign in using the administrator configured for that development stack.

`backend/README.md` describes the backend layers and where new code belongs.

## Project layout

```text
backend/            FastAPI API, database models, services, workers and tests
  app/api/          HTTP and WebSocket routes
  app/services/     Domain logic: SSH, monitoring, commands, backups, integrations
  app/workers/      Background processes started by Compose
frontend/           React dashboard built with Vite and served by Nginx
docker-compose.yml  The full stack
.env.example        Configuration template
```

## Security

Observer stores SSH keys and other credentials, and it runs commands on your servers. Treat it as critical infrastructure:

- Publish it only behind HTTPS, and limit who can reach it, for example with a VPN or an IP allow list.
- Give users the smallest server roles and feature permissions they need.
- Keep `.env` private, and back up `CREDENTIAL_ENCRYPTION_KEY` in a safe place.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Observer is released under the [MIT License](LICENSE).
