"""Host Nginx and Certbot management for environment and project domains."""

import ipaddress
import shlex

from app.services.project_pools.environment_remote import run_environment_script


def check_host_proxy(client):
    run_environment_script(client, """set -eu
if [ "$(id -u)" -eq 0 ]; then root() { "$@"; }
else command -v sudo >/dev/null 2>&1 && sudo -n true || { echo 'Configure non-interactive sudo for Nginx and Certbot before creating environments.' >&2; exit 29; }; root() { sudo -n "$@"; }
fi
command -v nginx >/dev/null 2>&1 || { echo 'Install Nginx on the host before creating development environments.' >&2; exit 30; }
command -v certbot >/dev/null 2>&1 || { echo 'Install Certbot and its Nginx plugin on the host before creating development environments.' >&2; exit 31; }
[ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ] || { echo 'This setup requires /etc/nginx/sites-available and /etc/nginx/sites-enabled.' >&2; exit 32; }
root nginx -t >/dev/null
root systemctl is-active --quiet nginx || { echo 'Start the host Nginx service before creating development environments.' >&2; exit 33; }
certbot plugins 2>/dev/null | grep -qi nginx || { echo 'Enable the Certbot Nginx plugin before creating development environments.' >&2; exit 34; }
""", timeout=45)


def install_nginx_site(client, environment, domain, host_port, owner_type="environment", upstream_host="127.0.0.1"):
    address = ipaddress.ip_address(upstream_host)
    if address.is_unspecified or address.is_multicast or getattr(address, "scope_id", None):
        raise ValueError("Choose a concrete upstream IP address.")
    port = int(host_port)
    if not 1 <= port <= 65535:
        raise ValueError("Choose an upstream port between 1 and 65535.")
    upstream = f"[{address}]:{port}" if address.version == 6 else f"{address}:{port}"
    q = shlex.quote
    available = f"/etc/nginx/sites-available/{domain}"
    enabled = f"/etc/nginx/sites-enabled/{domain}"
    marker = f"# Managed by Observer {owner_type} {environment.public_id}"
    run_environment_script(client, f"""set -eu
if [ "$(id -u)" -eq 0 ]; then root() {{ "$@"; }}
else command -v sudo >/dev/null 2>&1 && sudo -n true || {{ echo 'Configure non-interactive sudo to update the Nginx site.' >&2; exit 29; }}; root() {{ sudo -n "$@"; }}
fi
available={q(available)}
enabled={q(enabled)}
marker={q(marker)}
if [ -e "$available" ] && ! grep -Fxq "$marker" "$available"; then echo 'An unmanaged Nginx site already uses this domain; it was left unchanged.' >&2; exit 35; fi
if [ -e "$enabled" ] && [ ! -L "$enabled" ]; then echo 'The enabled Nginx site path is not a symlink; it was left unchanged.' >&2; exit 36; fi
if [ -L "$enabled" ] && [ "$(readlink -f "$enabled")" != "$(readlink -m "$available")" ]; then echo 'An unmanaged Nginx site already owns this domain; it was left unchanged.' >&2; exit 37; fi
tmp=$(mktemp)
backup_dir=$(mktemp -d)
had_file=0
old_link=''
if [ -e "$available" ]; then had_file=1; cp -a "$available" "$backup_dir/site"; fi
if [ -L "$enabled" ]; then old_link=$(readlink "$enabled"); fi
restore_site() {{
  if [ "$had_file" = 1 ]; then root install -m 0644 "$backup_dir/site" "$available"; else root rm -f "$available"; fi
  if [ -n "$old_link" ]; then root ln -sfn "$old_link" "$enabled"; else root rm -f "$enabled"; fi
  root nginx -t >/dev/null 2>&1 && root systemctl reload nginx >/dev/null 2>&1 || true
}}
cat > "$tmp" <<'OBSERVER_NGINX'
{marker}
server {{
    listen 80;
    listen [::]:80;
    server_name {domain};

    location / {{
        proxy_pass http://{upstream};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }}
}}
OBSERVER_NGINX
root install -m 0644 "$tmp" "$available"
root ln -sfn "$available" "$enabled"
rm -f "$tmp"
if ! root nginx -t >/dev/null; then restore_site; rm -rf "$backup_dir"; echo 'Nginx rejected the generated site configuration; the previous config was restored.' >&2; exit 38; fi
if ! root systemctl reload nginx; then restore_site; rm -rf "$backup_dir"; echo 'Nginx could not reload; the previous config was restored.' >&2; exit 39; fi
rm -rf "$backup_dir"
""", timeout=60)


def remove_nginx_site(client, environment, domain, owner_type="environment"):
    if not domain:
        return
    q = shlex.quote
    available = f"/etc/nginx/sites-available/{domain}"
    enabled = f"/etc/nginx/sites-enabled/{domain}"
    marker = f"# Managed by Observer {owner_type} {environment.public_id}"
    run_environment_script(client, f"""set -eu
if [ "$(id -u)" -eq 0 ]; then root() {{ "$@"; }}
else command -v sudo >/dev/null 2>&1 && sudo -n true || {{ echo 'Configure non-interactive sudo to remove the Nginx site.' >&2; exit 29; }}; root() {{ sudo -n "$@"; }}
fi
available={q(available)}
enabled={q(enabled)}
marker={q(marker)}
if [ -e "$available" ] && grep -Fxq "$marker" "$available"; then
  if [ -L "$enabled" ] && [ "$(readlink -f "$enabled")" = "$(readlink -m "$available")" ]; then root rm -f "$enabled"; fi
  root rm -f "$available"
  root nginx -t >/dev/null
  root systemctl reload nginx
fi
""", timeout=60)
