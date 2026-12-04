#!/usr/bin/env bash
set -Eeuo pipefail
for name in VPS_HOST VPS_USER VPS_SSH_KEY VPS_SSH_KNOWN_HOSTS GITHUB_SHA; do
  [[ -n ${!name:-} ]] || { echo "Missing $name" >&2; exit 1; }
done
[[ $VPS_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && $VPS_USER == perspective-deploy ]] || { echo 'Invalid deploy host/user' >&2; exit 1; }
[[ $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $(git rev-parse HEAD) == "$GITHUB_SHA" ]] || { echo 'Release SHA mismatch' >&2; exit 1; }
[[ ${GITHUB_REF:-} == refs/heads/main ]] || { echo 'Only main may deploy' >&2; exit 1; }

umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
printf '%s\n' "$VPS_SSH_KEY" > "$scratch/key"
printf '%s\n' "$VPS_SSH_KNOWN_HOSTS" > "$scratch/known_hosts"
unset VPS_SSH_KEY VPS_SSH_KNOWN_HOSTS
ssh-keygen -y -f "$scratch/key" >/dev/null
mkdir "$scratch/release"
# Only runtime files and the release tools; never .git, local credentials, or caches.
git archive "$GITHUB_SHA" -- index.html app.js experience.js performance.js startup.js night-city.mjs night-model.mjs server.js package.json package-lock.json api assets vendor data deploy/remote-deploy.sh deploy/smoke.js | tar -x -C "$scratch/release"
printf '%s\n' "$GITHUB_SHA" > "$scratch/release/REVISION"
ssh_args=(-i "$scratch/key" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$scratch/known_hosts" -o ConnectTimeout=15)
target="$VPS_USER@$VPS_HOST"
ssh "${ssh_args[@]}" "$target" "mkdir -p /opt/perspective/incoming/$GITHUB_SHA"
export RSYNC_RSH="ssh -i $scratch/key -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$scratch/known_hosts -o ConnectTimeout=15"
rsync -az --delete --chmod=D755,F644 "$scratch/release/" "$target:/opt/perspective/incoming/$GITHUB_SHA/"
ssh "${ssh_args[@]}" "$target" "bash /opt/perspective/incoming/$GITHUB_SHA/deploy/remote-deploy.sh $GITHUB_SHA"
echo "Deployed $GITHUB_SHA to https://perspective.sandalsrocks.com"
