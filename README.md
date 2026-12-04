# Perspective

A quiet zoom out from your city to the edge of the universe and back. Text captions, optional ambient sound, no narration.

Live at **https://perspective.sandalsrocks.com**.

## What it does

- You type what's weighing on you, pick one of three common worries, or continue without typing.
- The camera starts over your own city at night: real roads and buildings from OpenStreetMap, lit warm against midnight blue. It climbs through the region to a sunlit Earth, the Milky Way, the cosmic web and a collection of speculative universes, then brings you home.
- Four outward captions connect the feeling to a longer life, to everyone who has felt it, and to the space beyond this moment. The ending is the same for everyone: “This still matters. It doesn’t have to become your whole world.”
- A timeline at the bottom compares the moment to a lifetime and to human history, using WHO life expectancy data.
- Pause, Sound and Return stay within reach the whole way. The journey takes about 90 seconds out and 13 seconds home.
- If what you type suggests you might be in danger, crisis support appears right away, with US support links and an international helpline directory. That check runs in the browser and never waits on a server.

## The three topics

Under the field are three buttons:

- I’m nervous about the future
- I’m not ready for my exams
- Work feels like too much right now

Each has its own first three captions, written in advance in `experience.js` (`TOPICS`). A topic is never sent to an AI provider, even on a server that has one. To change them, edit `TOPICS` and the three buttons in `index.html`; `npm test` checks that the two match.

## No keys needed

The public site runs with **no API keys and no AI**:

| Piece | Source | Key |
|---|---|---|
| Night city | [OpenFreeMap](https://openfreemap.org/) vector tiles, drawn with self-hosted MapLibre GL | none |
| Earth, clouds, night lights, Moon | images shipped in `assets/` | none |
| Galaxy, cosmic web, universes | drawn in code | none |
| Your starting city | [ipwho.is](https://ipwho.is/) from your IP, or a place you search with [Nominatim](https://nominatim.org/) | none |
| Captions | written in advance in `experience.js` | none |

Without an AI provider, nothing a visitor types leaves the browser: the app doesn't even call its own caption API.

## Add your own AI key (optional)

If you host your own copy, an AI model can write the first caption for whatever someone types: a short, careful acknowledgment of their words. Everything after it stays authored, and the crisis path never uses AI.

AI is opt-in. A key alone does nothing; you must also name the provider:

```sh
ANTHROPIC_API_KEY=sk-ant-…  LINES_PROVIDER=anthropic  node server.js
# or
XAI_API_KEY=xai-…  LINES_PROVIDER=xai  node server.js
```

The model's reply is validated before use: 2–8 words, no exclamation marks, no pep talk, nothing that calls the worry small, and no numbers. Anything else falls back to the written line. Responses are cached on disk in `CACHE_DIR` (they contain what people typed, so keep it private). `/api/*` is rate limited per IP. The Privacy note on the opening switches to say that typed words go to an AI provider.

## Optional satellite mode

The older satellite renderer is still here for anyone with an imagery licence, and off by default:

- `SATELLITE=on` enables `?satellite` and the fallback used if the night city can't start. It loads ESRI World Imagery, which needs a licence for production use.
- `SATELLITE=on GOOGLE_3D=on GOOGLE_MAPS_KEY=…` adds Google Photorealistic 3D Tiles over the city. Google bills per use; restrict the key to your domain and the Map Tiles API.

Without these, the server never sends a Maps key to the browser, and the deploy smoke test fails if one would be exposed.

## Run it

```sh
npm test
node server.js            # http://127.0.0.1:8787
```

Open `http://127.0.0.1:8787/?noip` to start over Dallas without a location lookup, or `?lat=…&lon=…&place=…` for anywhere else. Node 18 or newer; there are no runtime npm dependencies.

| Variable | Default | |
|---|---|---|
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Keep it on loopback behind a reverse proxy. |
| `LINES_PROVIDER` | none | `anthropic` or `xai`, with the matching key, to turn on the AI caption. |
| `SATELLITE`, `GOOGLE_3D`, `GOOGLE_MAPS_KEY` | off | See above. |
| `CACHE_DIR` | `./cache` | AI response cache. |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | `20` / `600000` | Per-IP limit on `/api/*`. |
| `BODY_LIMIT_BYTES` | `8192` | Larger JSON bodies get 413. |
| `TRUST_PROXY` | `1` | Use the proxy's `X-Forwarded-For` for requests from loopback. |

## How it's built

- `index.html`, `startup.js`: the opening card. It works, crisis support included, while the 3D module is still downloading.
- `app.js`: the journey: three.js scene, camera path, captions, timeline, sound and controls.
- `night-city.mjs`, `night-model.mjs`: the MapLibre night city and how its camera hands off to the globe.
- `experience.js`: shared by browser and server: the captions, topics, crisis and heavy-topic checks, and the timing rules.
- `performance.js`: resolution caps for phones, the image queue, location lookup.
- `server.js`, `api/lines.js`: static files, `/config.js`, the optional AI caption and `/healthz`.
- `deploy/`: the GitHub Actions release to a VPS: a clean archive, a non-root deploy account, an atomic release swap, smoke checks and automatic rollback. See [DEPLOY.md](DEPLOY.md).

Phones cap rendering at 1.5× pixel density and 1.5 million pixels, and lower resolution after sustained slow frames. Still scenes don't redraw.

## Credits and licences

- Code: MIT, see [LICENSE](LICENSE).
- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles from [OpenFreeMap](https://openfreemap.org/) in the [OpenMapTiles](https://openmaptiles.org/) schema; the credit stays on screen while the map shows. The warm road light is an artistic treatment, not a photograph.
- Earth day and night textures: NASA Blue Marble and Black Marble (public domain).
- Life expectancy: WHO Global Health Observatory (CC BY 4.0), rounded.
- three.js (MIT), 3d-tiles-renderer (Apache-2.0), MapLibre GL JS (BSD-3-Clause, `vendor/maplibre/LICENSE.txt`).
- Fonts: Newsreader, Instrument Serif, Cormorant Garamond, IBM Plex Mono and Inter, all SIL OFL, self-hosted with their licences in `vendor/fonts/`.
- The galaxies and other universes are illustrations, not observations.
