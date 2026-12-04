#!/usr/bin/env bash
set -Eeuo pipefail
revision=${1:-}
[[ $revision =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid release SHA' >&2; exit 1; }
[[ $(id -un) == perspective-deploy && $EUID -ne 0 ]] || { echo 'Use the dedicated non-root deploy user' >&2; exit 1; }
root=/opt/perspective
incoming="$root/incoming/$revision"
release="$root/releases/$revision"
exec 9>"$root/deploy.lock"
flock -w 300 9
[[ -L $root/current && -f $incoming/server.js && $(cat "$incoming/REVISION") == "$revision" ]] || { echo 'Release prerequisites missing' >&2; exit 1; }
[[ $(systemctl show perspective.service -p WorkingDirectory --value) == "$root/current" ]] || { echo 'Service is not configured for releases' >&2; exit 1; }
node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)'
node --check "$incoming/server.js"
node --input-type=module --check < "$incoming/app.js"
previous=$(readlink -f "$root/current")
[[ $previous == "$root/releases/"* && -f $previous/server.js ]] || { echo 'Invalid rollback target' >&2; exit 1; }
# Re-running the same commit leaves the active release untouched.
if [[ -e $release ]]; then
  diff -qr "$incoming" "$release" >/dev/null || { echo 'Existing release contents differ' >&2; exit 1; }
  rm -rf "$incoming"
else
  mv "$incoming" "$release"
fi
swap() { ln -s "$1" "$root/current.next"; mv -Tf "$root/current.next" "$root/current"; }
restart() { sudo -n /usr/bin/systemctl restart perspective.service; }
rollback() {
  result=$?
  trap - ERR INT TERM
  echo 'Release failed; restoring the previous version.' >&2
  rm -f "$root/current.next"
  swap "$previous"
  if restart; then
    curl -fsS --retry 8 --retry-delay 1 --retry-connrefused --max-time 5 http://127.0.0.1:8791/healthz >/dev/null || echo 'Rollback health failed; operator attention required.' >&2
  else
    echo 'Rollback restart failed; operator attention required.' >&2
  fi
  exit "${result:-1}"
}
trap rollback ERR
trap 'false' INT TERM
swap "$release"
restart
# Full checks locally and through the real TLS reverse proxy.
node "$release/deploy/smoke.js" http://127.0.0.1:8791 "$revision"
node "$release/deploy/smoke.js" https://perspective.sandalsrocks.com "$revision"
trap - ERR INT TERM
printf '%s\n' "$revision" > "$root/tip"
echo "Release healthy: $revision"
# Keep this release and its rollback target. Older releases can be removed manually.
