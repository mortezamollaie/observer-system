# Observer backend

FastAPI application, background workers and the PostgreSQL schema behind the Observer dashboard.

## Layers

Code is split into layers with a one-way dependency direction:

| Layer | Folder | Responsibility |
|---|---|---|
| Entry points | `app/main.py`, `app/workers/`, `app/scripts/` | Build the API app, run background processes, developer scripts |
| API | `app/api/` | HTTP and WebSocket endpoints, request validation, dependencies (`deps.py`) |
| Schemas | `app/schemas/` | Pydantic request and response models |
| Services | `app/services/` | Domain logic: SSH and remote operations, scheduling, integrations |
| Data | `app/db/` | SQLAlchemy models, session, startup schema upgrades and seed data |
| Core | `app/core/` | Settings, security, encryption, middleware and other shared helpers |

Rules that keep the layers independent:

- Only `app/main.py` imports from `app.api`; services, schemas, workers, models and core never do.
- Services never import schemas. Schemas may reuse small validation helpers from services and core.
- `core` depends on nothing else in the application except settings it defines itself.
- Routes stay thin: they check access, call services and serialize responses. Logic that a worker
  or another domain also needs belongs in `services`.
- Request and response models live in `app/schemas/<domain>.py`, not in route modules.
- Each route package exposes one `router` from its `__init__.py`; `app/api/router.py` registers the
  packages. FastAPI matches routes in registration order, so keep static paths (`/page`) ahead of
  parameter paths (`/{id}`) that could match them.
- Keep modules focused and under about 400 lines; split by responsibility when one grows past that.
- Names imported by other modules are public (no leading underscore).

## Where to add code

- **New endpoint:** add it to the matching module in `app/api/routes/<domain>/` (or a new module
  included from that package's `__init__.py`). Put its models in `app/schemas/`.
- **New table or column:** add the model under `app/db/models/<domain>.py` and export it from
  `app/db/models/__init__.py`. For existing databases, append an idempotent statement to
  `app/db/schema_upgrades.py`, since there is no migration tool.
- **New periodic job:** implement it in `app/services/`, schedule it in `app/workers/sync_worker.py`
  and describe it in `app/services/monitoring/worker_jobs.py`.

## Checks

```bash
python -m unittest discover -s tests
ruff check app tests
```

Run the tests inside the backend image (`docker compose run --rm backend ...`) so dependencies
match production; Ruff is not part of the image, so run it from a local virtual environment.
`ruff.toml` holds the lint settings.

## Module map

- `main.py` — Observer API application: assembles settings checks, database startup, middleware and routers.
- **`api/`** — HTTP API package.
  - **`routes/`** — HTTP and WebSocket endpoints, one package or module per domain.
    - **`backups/`** — Backup storage: S3 accounts, buckets, tracked projects, backup objects and container database backups.
      - `buckets.py` — Storage buckets: listing, creation, connection tests and project assignment.
      - `container_backup_common.py` — Helpers shared by the container backup routes: serialization and container and bucket lookups.
      - `container_backup_runs.py` — Container backup runs: manual runs, downloads and deleting stored dumps.
      - `container_backups.py` — Container database backup plans: options, listing and CRUD.
      - `objects.py` — Backup objects found in buckets: listing, manual sync, download, deletion and summary.
      - `projects.py` — Projects whose backups are tracked, and their freshness and retention settings.
      - `s3_accounts.py` — S3 accounts: listing, creation, status and bucket discovery.
    - **`commands/`** — Saved command projects, their steps, runs, tags and folders.
      - `common.py` — Helpers shared by the command routes: access checks, locking, deploy-link rules and serialization.
      - `folders.py` — Nested folders that organize command projects.
      - `projects.py` — Command project listing, creation, updates, conversion, archiving and restore.
      - `runs.py` — Starting, listing, stopping and live-streaming command runs.
      - `steps.py` — Editing a project's steps: full configuration replace, single step edits, archiving and ordering.
      - `tags.py` — Tags used to filter command projects.
    - **`deployments/`** — Auto Deploy rules and the webhooks that trigger them.
      - `common.py` — Helpers shared by the Auto Deploy routes: command selection rules and serialization.
      - `rules.py` — Auto Deploy rules: options, CRUD, status, secret rotation and delivery history.
      - `webhooks.py` — Incoming GitHub and Gitea webhooks that start Auto Deploy runs.
    - **`git/`** — GitHub App integration: installation, repositories, pull requests and webhook.
      - `installation.py` — GitHub App configuration status, install links and the post-install callback.
      - `pull_requests.py` — Pull request lists and detail views with changed files.
      - `repositories.py` — Repositories available through connected GitHub installations.
      - `webhook.py` — GitHub App webhook receiver that keeps installations and pull requests in sync.
    - **`integrations/`** — Third-party integrations: ArvanCloud DNS and servers, ParsPack DNS and VPN connections.
      - `arvan_cloud.py` — ArvanCloud cloud servers listing and details.
      - `arvan_dns.py` — ArvanCloud DNS accounts, domains and records.
      - `parspack_dns.py` — ParsPack DNS accounts, zones and records.
      - `vpn.py` — VPN subscriptions and nodes checked by the VPN worker.
    - **`monitoring/`** — Monitoring settings, SMS alerts and logs, and uptime checks.
      - `settings.py` — Monitoring interval, SMS provider settings and worker job status.
      - `sms_alerts.py` — Per-server SMS alert thresholds and recipient.
      - `sms_logs.py` — SMS delivery log listing and provider responses.
      - `uptime.py` — HTTP uptime monitors and their recent checks.
    - **`project_pools/`** — Project pools: repositories, project build folders, domains, environment profiles and environments.
      - `build_commands.py` — A project's saved commands and steps, their runs and redeploys.
      - `build_folder_list.py` — Paginated, searchable list of project build folders.
      - `build_folders.py` — Creating, resuming, dismissing and deleting project build folders.
      - `common.py` — Helpers shared by the project build-folder routes: access queries, busy checks, progress and serialization.
      - `configuration.py` — Project pool server configuration: Swarm status and build paths.
      - `domain_binding.py` — Binding a project's published port to a domain through Nginx.
      - `domains.py` — Project pool domains: CRUD, DNS checks and releasing project routes.
      - `env_file.py` — Choosing an .env template and saving a project's .env file.
      - `environment_terminal.py` — Interactive shell inside an environment's application container.
      - `environments.py` — Development environments: options, listing, creation, deletion, retry and events.
      - `profiles.py` — Environment profiles: build settings, allowed users and audit history.
      - `projects.py` — Project pool project catalog (admin-only CRUD).
      - `repositories.py` — Project pool repositories: CRUD and selection options.
      - `source.py` — Repository access checks, branch pulls, build state, port scans and file browsing for a build folder.
    - **`servers/`** — Server management: registration, checks, reports, groups, alerts, probes, operations, installers and terminals.
      - `alerts.py` — Per-server alert webhook settings.
      - `common.py` — Helpers shared by the server routes: access-checked lookup and response serialization.
      - `connection.py` — SSH connection settings, on-demand checks, Docker access and host key trust.
      - `container_logs.py` — Live container log streaming.
      - `container_terminal.py` — Interactive shell inside a container.
      - `dashboard.py` — Fleet summary shown on the dashboard.
      - `groups.py` — Server groups and member roles.
      - `installer_steps.py` — Step-by-step DNS, Docker and Nginx installers run directly from the browser.
      - `installer_tasks.py` — Background installer tasks executed by the command worker.
      - `maintenance.py` — Maintenance windows that pause alerts for a server.
      - `operations.py` — Service logs, approved service operations and the server audit trail.
      - `probes.py` — TCP, HTTP and HTTPS service probes for a server.
      - `reports.py` — Connection history and resource metrics for a server.
      - `servers.py` — Server list, detail, status updates and deletion.
      - `setup.py` — Adding servers: connection tests, managed key setup and discarding unfinished setups.
      - `streaming.py` — Shared helpers for WebSocket endpoints: origin checks, cookie authentication, session locks and timeouts.
      - `terminal.py` — Interactive SSH terminal for a server.
    - **`system/`** — System status: health, runtime information and the activity feed.
      - `activity_events.py` — Activity feed of finished command runs and deployments for toasts.
      - `health.py` — Health check and non-sensitive runtime configuration endpoints.
      - `information.py` — Observer runtime information: database, API process and worker status.
    - **`telegram/`** — Telegram bots, chats, notification routing and delivery history.
      - `bots.py` — Telegram bots: listing, adding, verifying, deleting and discovering their chats.
      - `chats.py` — Chats a bot can deliver to: adding, approval, removal and test messages.
      - `common.py` — Helpers shared by the Telegram routes: Bot API error mapping, serialization and immediate deliveries.
      - `deliveries.py` — Telegram delivery history.
      - `routing.py` — Which bot delivers each type of notification.
    - `auth.py` — Sign-in, sign-out and current-user endpoints.
    - `containers.py` — Containers workspace: inventory listing, details and refresh.
    - `references.py` — Reference projects: logos, details and the sources where each project lives.
    - `users.py` — User management: listing, creation, profile, status, password and feature permissions.
  - `deps.py` — Shared FastAPI dependencies: database sessions, authentication and permission guards.
  - `router.py` — Registry of every API router, grouped by domain.
- **`core/`** — Application configuration and security primitives.
  - `clock.py` — Timezone-aware current time used across the application.
  - `config.py` — Runtime settings loaded from environment variables and the .env file.
  - `crypto.py` — Encryption of stored credentials with the configured Fernet key.
  - `middleware.py` — HTTP middleware: trusted hosts, CORS, cookie CSRF protection and API cache headers.
  - `security.py` — Password hashing, JWT access tokens and the session cookie name.
  - `startup.py` — Settings checks that must pass before the API accepts traffic.
  - `webhook.py` — Safe outbound delivery for configured HTTPS webhooks.
- **`db/`** — Database session and ORM models.
  - **`models/`** — SQLAlchemy models, grouped by domain.
    - `backups.py` — S3 accounts, storage buckets, backup inventory and container database backups.
    - `commands.py` — Saved command projects, their steps, folders, tags and run history.
    - `deployments.py` — Auto Deploy webhook rules and the deliveries they received.
    - `dns.py` — Credentials for the ArvanCloud and ParsPack DNS integrations.
    - `github.py` — GitHub App installations, repositories and pull requests.
    - `monitoring.py` — Monitoring settings, alert policies, SMS delivery, uptime checks and worker job status.
    - `project_pools.py` — Project pool repositories, projects, build folders, environments and domains.
    - `references.py` — Reference projects and the places their sources live.
    - `servers.py` — Monitored servers, their groups, inventory, checks, probes, audit and installer history.
    - `telegram.py` — Telegram bots, chats, notification routes and delivery queue.
    - `users.py` — Workspace users, their roles and per-feature permissions.
    - `vpn.py` — Imported VPN subscriptions and the nodes checked by the VPN worker.
  - `base.py` — Declarative base class shared by every SQLAlchemy model.
  - `schema_upgrades.py` — Idempotent schema upgrades applied at API startup.
  - `seed.py` — Initial and repaired data written at API startup.
  - `session.py` — Database engine and session factory configured from settings.
- **`schemas/`** — Pydantic request and response models, one module per API domain.
  - **`project_pools/`** — Request and response models for the project pools API.
    - `build_folders.py` — Models for project build folders: creation, listing, source pull, build state, files and ports.
    - `commands.py` — Models for a project's saved command steps, runs and deployments.
    - `domain_binding.py` — Models for binding a project's published port to a domain.
    - `domains.py` — Request and response models for project pool domains.
    - `environments.py` — Models for environment profiles, server build paths and environment creation.
    - `projects.py` — Request and response models for the project pool project catalog.
    - `repositories.py` — Request and response models for project pool repositories.
  - `arvan_dns.py` — Request models for ArvanCloud DNS accounts and records.
  - `auth.py` — Request and response models for sign-in and the current user.
  - `backup_projects.py` — Request and response models for projects whose backups are tracked in storage buckets.
  - `backups.py` — Response models for backup objects and bucket syncs.
  - `buckets.py` — Request and response models for storage buckets.
  - `command_folders.py` — Request models for command folders.
  - `command_tags.py` — Request models for command tags.
  - `commands.py` — Request models for command projects, their steps, configuration and runs.
  - `container_backups.py` — Request model and allowed values for container database backup plans.
  - `containers.py` — Response models for the containers workspace.
  - `deployments.py` — Request models for Auto Deploy rules.
  - `git.py` — Response and request models for the GitHub App integration.
  - `parspack_dns.py` — Request models for ParsPack DNS accounts.
  - `references.py` — Request models for reference projects and their sources.
  - `s3_accounts.py` — Request and response models for S3 accounts and bucket discovery.
  - `server_groups.py` — Request models for server groups and their memberships.
  - `server_operations.py` — Request models for alert settings, maintenance, probes, approved operations and installers.
  - `servers.py` — Request and response models for server registration, setup, connection and listing.
  - `settings.py` — Request models for monitoring and SMS provider settings.
  - `sms_alerts.py` — Request model for per-server SMS alert thresholds.
  - `telegram.py` — Request models for Telegram bots, chats and notification routes.
  - `uptime.py` — Request and response models for uptime monitors.
  - `users.py` — Request and response models for managing users and their permissions.
  - `vpn.py` — Request model for importing VPN subscriptions and links.
- **`scripts/`** — Developer scripts run with python -m app.scripts.<name>; never imported by the application.
  - `seed_command_demo.py` — Seed a development database explicitly: python -m app.scripts.seed_command_demo.
- **`services/`** — Domain services.
  - **`access/`** — Authorization rules: per-user feature permissions and server group roles.
    - `features.py` — Per-user feature permissions (commands, deployments, containers) and their resource keys.
    - `servers.py` — Server group roles (viewer, operator, maintainer) and the checks built on them.
  - **`auth/`** — Sign-in support services.
    - `login_throttle.py` — In-memory tracking of failed sign-ins used to lock out repeated guesses per client and email.
  - **`backups/`** — Backup inventory sync, retention, health alerts and container database backups.
    - `bucket_sync.py` — Storage bucket inventory sync, retention policy and backup health alerts.
    - `container_backups.py` — Run native, read-only database dumps from live Docker containers over SSH.
    - `s3.py` — S3 client construction and endpoint validation and normalization for storage accounts.
  - **`commands/`** — Command run lifecycle: queuing, execution over SSH, output capture and templates.
    - `channel_output.py` — Reading a remote command's output with size limits, timeouts and stop requests.
    - `run_execution.py` — Executing a queued command run step by step on its target servers.
    - `run_start.py` — Queuing a command run for a project or a single step.
    - `run_state.py` — Command run progress, cancellation, notifications, serialization and crash recovery.
    - `run_targets.py` — Resolving the servers a command run targets and checking the initiating user's access.
    - `templates.py` — Parsing and safe shell substitution for manually supplied command variables.
  - **`deployments/`** — Auto Deploy webhook parsing and repository matching.
    - `repositories.py` — Normalization of Git repository URLs used to match webhook deliveries to rules.
    - `webhook_payloads.py` — GitHub and Gitea webhook signature checks and payload parsing.
  - **`git/`** — GitHub App API access and installation and pull request sync.
    - `github_app.py` — GitHub App authentication and installation repository synchronization.
  - **`installers/`** — Preflight checks, command plans and results for the DNS, Docker and Nginx installers.
    - `dns.py` — systemd-resolved DNS changer: preflight inspection, command plan and step results.
    - `docker.py` — Docker Engine and Docker Swarm installers: preflight inspection, command plans and step results.
    - `nginx.py` — Nginx installer: preflight inspection, command plan and step results.
  - **`integrations/`** — Clients for third-party providers: ArvanCloud, ParsPack and VPN subscriptions.
    - `arvan_cloud.py` — ArvanCloud cloud server (ECC) API client with secret redaction.
    - `arvan_dns.py` — ArvanCloud CDN/DNS API client.
    - `parspack_dns.py` — ParsPack DNS API client.
    - `vpn.py` — VPN share-link parsing and safe subscription downloads.
  - **`monitoring/`** — Alerts, SMS delivery, uptime checks and worker job status.
    - `alert_rules.py` — Alert state, quiet hours and maintenance suppression shared by webhook and SMS alerts.
    - `server_alerts.py` — Webhook alerts for outages, resource thresholds and failing probes.
    - `sms_alerts.py` — SMS alerts for sustained CPU, memory and disk usage.
    - `sms_providers.py` — SMS gateway adapters, registered by provider name for future integrations.
    - `uptime.py` — Concurrent HTTP checks and short history retention for Uptime monitors.
    - `worker_jobs.py` — Run worker tasks while recording their most recent execution in the database.
  - **`project_pools/`** — Project pools on remote servers: build folders, sources, deployments, domains and environments.
    - `build_cleanup.py` — Deleting build folders and cleaning up expired ones.
    - `build_folders.py` — Creating project build folders and browsing their files.
    - `build_remote.py` — SSH helpers and path rules shared by project build-folder operations.
    - `deployments.py` — Run project commands and deploy tracked project folders without replacing .env.
    - `domain_binding.py` — Create an Observer-managed host Nginx and Certbot route for a project port.
    - `domains.py` — DNS resolution checks that confirm a project pool domain points at its server.
    - `dotenv.py` — Project .env templates and revision-checked reads and writes.
    - `environment_nginx.py` — Host Nginx and Certbot management for environment and project domains.
    - `environment_operations.py` — Queue of environment operations claimed and run by the command worker.
    - `environment_provisioning.py` — Provisioning and deleting development environments on their server.
    - `environment_remote.py` — SSH helpers, resource names, stages and events shared by environment operations.
    - `git_source.py` — Repository access checks and branch pulls inside build folders.
    - `project_runtime.py` — Running project commands and detecting the ports a project publishes.
    - `repository_urls.py` — Redaction of credentials embedded in repository URLs.
    - `swarm_status.py` — Inspection of Docker Swarm readiness on servers used for project pools.
  - **`servers/`** — Server connectivity: SSH, checks, metrics, Docker access, container inventory, probes and retention.
    - `checks.py` — Scheduled and on-demand SSH checks: connection, metrics, history and outage state.
    - `containers.py` — Docker container inventory collected over SSH and kept in the database.
    - `docker_access.py` — Checks whether the SSH user can run Docker directly or through sudo.
    - `metrics.py` — Resource metrics command, parsing and storage of metric samples.
    - `probes.py` — TCP, HTTP and HTTPS service probes and their scheduling.
    - `remote_shell.py` — Opening pinned SSH sessions to a server and reading bounded command output.
    - `retention.py` — Removal of expired check history, log snapshots and metric samples.
    - `ssh.py` — SSH credentials for a server and the host key policy that enforces pinned fingerprints.
    - `ssh_keys.py` — Generation of SSH key pairs for servers Observer manages.
  - **`telegram/`** — Telegram Bot API access through VPN nodes and notification message building.
    - `api.py` — Telegram Bot API requests and durable notification enqueue helpers.
    - `messages.py` — English Telegram notification templates for command and Git webhook events.
- **`workers/`** — Long-running worker entry points.
  - `command_worker.py` — Claim and execute durable server command runs outside the API process.
  - `installer_tasks.py` — Claim, run, and recover durable server installer tasks.
  - `sync_worker.py` — Scheduler process for periodic jobs: checks, alerts, probes, uptime, retention, backups and cleanups.
  - `telegram_worker.py` — Deliver queued Telegram notifications through healthy Observer VPN nodes.
  - `vpn_worker.py` — Run active sing-box proxy checks and persist each node's latest result.
