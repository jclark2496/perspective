# MapLibre GL JS 6.15.0

Pinned upstream distribution, used by the default night-city renderer. The optional `?satellite` mode does not load it.

Source package: https://unpkg.com/maplibre-gl@6.15.0/

Files copied without modification:

- `dist/maplibre-gl.mjs`
- `dist/maplibre-gl-worker.mjs`
- `dist/maplibre-gl-shared.mjs` (upstream empty placeholder)
- `dist/maplibre-gl.css`
- `LICENSE.txt` (BSD-3-Clause and bundled third-party notices)

The worker resolves relative to the local module. Tile data comes directly from
OpenFreeMap; no Mapbox token or account is used. Attribution and data terms are
documented in the project README.
