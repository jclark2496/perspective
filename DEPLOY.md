# Deploying Perspective

Plain Node server, **no runtime npm dependencies** (Node 22 in CI and on the server; 18+ works locally).
It serves the static app, `/config.js` (built from env at runtime), `/api/intake`, `/api/lines` and `/healthz`. The site is public; there is no sign-in.

## Release path

Pull requests to **main** run the tests. Merging to **main** runs `.github/workflows/deploy.yml`: tests → a clean Git archive of only the runtime files → rsync over strictly verified SSH → non-root deployment → service restart → smoke checks. Manual Actions dispatch on main is available for retries.

A dedicated `perspective-deploy` account owns `/opt/perspective/incoming` and `/opt/perspective/releases`. Each release is named with its full Git commit. `/opt/perspective/current` is swapped atomically only after preflight checks. `perspective.service` runs as a separate `perspective` user on loopback port 8791. The deploy account can sudo only `systemctl restart perspective.service`; it cannot run a root shell. The reverse proxy and DNS are outside this workflow.

After restart, `deploy/smoke.js` runs against loopback and the public URL. It requires:

- the expected commit in `/healthz`;
- the opening page with its three topics;
- no Google Maps key in `/config.js`;
- the app's scripts, MapLibre modules, worker and CSS, and the Earth textures;
- 404 for server files such as `/server.js` and `/.env`.

Any failure restores the previous release and restarts it. Releases are kept for recovery; keep at least the current and previous when pruning.

### GitHub Actions secrets

| Secret | Value |
|---|---|
| `VPS_HOST` | The server's hostname or IP. |
| `VPS_USER` | `perspective-deploy` |
| `VPS_SSH_KEY` | A dedicated ed25519 private deploy key, never committed. |
| `VPS_SSH_KNOWN_HOSTS` | The server's verified host key in known_hosts format. Don't accept an unverified scan in CI. |

No app API keys go into the workflow. Temporary SSH material is removed on exit. Pull-request runs never receive deployment secrets. Deployments are serialized without cancelling an in-progress release.

## Environment

`/etc/perspective.env` (chmod 600) holds the optional settings in `deploy/perspective.env.example`. With nothing set, the site runs with no AI and no map keys. See the README for `LINES_PROVIDER`, `SATELLITE`, `GOOGLE_3D` and the tuning variables. `/var/cache/perspective` holds the AI response cache, which contains what people typed; keep it private.

## One-time provisioning

`deploy/provision.sh` is an administrator-only bootstrap for an existing installation. It takes a dedicated SSH **public** key and `deploy/perspective.service`. It backs up the existing unit and environment, snapshots the prior app for rollback, creates the locked deploy account with a restricted key and a narrow sudo rule, and reloads systemd. It leaves the running process alone until the first Actions deployment restarts it. Never upload the SSH private key to the server.

## Reverse proxy (Caddy)

```
perspective.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8791
}
```

Caddy sets `X-Forwarded-For` itself; the server takes the rightmost entry, so clients can't spoof their IP to dodge the rate limit.

## Updating and recovery

Open a PR, wait for checks, and merge to **main**. A successful run records the commit at `/opt/perspective/tip`. If a release smoke fails, Actions fails and the script restores the prior version. For a deliberate rollback, revert the commit through a PR; merging produces a new, tested release through the same path.

## Notes

- `vendor/bundle.js` (three.js r169 + 3d-tiles-renderer) is prebuilt and committed.
- Browser calls to other services: ipwho.is (location guess), nominatim.openstreetmap.org (place search) and OpenFreeMap (map tiles). ESRI imagery and Google Map Tiles only with `SATELLITE=on` (and `GOOGLE_3D=on`).
- The in-memory rate limit resets on restart and is per process (fine for a single instance).
