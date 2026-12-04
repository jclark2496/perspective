#!/usr/bin/env bash
# One-time administrator bootstrap. Application releases run through Actions.
# Usage: sudo bash provision.sh PUBLIC_KEY_FILE SERVICE_FILE
set -Eeuo pipefail
[[ $EUID == 0 && $(hostname) == srv1739574 ]] || { echo 'Run only as administrator on VPS2' >&2; exit 1; }
public_key=${1:?public key file required}
service_file=${2:?service unit required}
ssh-keygen -lf "$public_key" >/dev/null
[[ $(wc -l < "$public_key") == 1 && $(head -c 12 "$public_key") == 'ssh-ed25519 ' ]] || { echo 'Expected one ed25519 public key' >&2; exit 1; }
[[ -f /etc/perspective.env && -f /opt/perspective/server.js ]] || { echo 'Existing installation missing' >&2; exit 1; }
backup="/var/backups/perspective/$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 700 "$backup"
cp -a /etc/systemd/system/perspective.service /etc/perspective.env "$backup/"
if ! id perspective-deploy >/dev/null 2>&1; then useradd --create-home --shell /bin/bash perspective-deploy; fi
usermod --lock --append --groups perspective perspective-deploy
install -d -m 700 -o perspective-deploy -g perspective-deploy /home/perspective-deploy/.ssh
authorized=/home/perspective-deploy/.ssh/authorized_keys
touch "$authorized"
key=$(cat "$public_key")
if ! grep -Fq -- "$key" "$authorized"; then printf 'restrict %s\n' "$key" >> "$authorized"; fi
chown perspective-deploy:perspective-deploy "$authorized"
chmod 600 "$authorized"
printf 'perspective-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart perspective.service\n' > "$backup/sudoers.new"
visudo -cf "$backup/sudoers.new"
install -o root -g root -m 440 "$backup/sudoers.new" /etc/sudoers.d/perspective-deploy
install -d -m 755 -o perspective-deploy -g perspective-deploy /opt/perspective/releases /opt/perspective/incoming
if [[ ! -L /opt/perspective/current ]]; then
  legacy="/opt/perspective/releases/legacy-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir "$legacy"
  rsync -a --exclude releases --exclude incoming --exclude current --exclude '._*' /opt/perspective/ "$legacy/"
  ln -s "$legacy" /opt/perspective/current
fi
chown perspective-deploy:perspective-deploy /opt/perspective
install -o root -g root -m 644 "$service_file" /etc/systemd/system/perspective.service
systemctl daemon-reload
# Leave the running process intact. The first Actions release performs the restart.
echo "Provisioned. Backups: $backup. Current service has not been restarted."
