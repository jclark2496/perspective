// Perspective server: static files + /api/intake + /api/lines + /config.js (from env) + /healthz.
// Plain Node (>=18, uses global fetch). No runtime npm dependencies.
const http = require('http'), fs = require('fs'), path = require('path');
const { getLines, getIntake, STATIC, HEAVY, pickProvider, aiEnabled } = require('./api/lines');

const ROOT = __dirname;
// Written from the exact Git commit by CI, never inferred from an editable checkout.
const RELEASE = (() => { try { const value = fs.readFileSync(path.join(ROOT, 'REVISION'), 'utf8').trim(); return /^[a-f0-9]{40}$/.test(value) ? value : 'development'; } catch { return 'development'; } })();
const PORT = +process.env.PORT || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';            // behind Caddy: use X-Forwarded-For from loopback
const RL_MAX = +process.env.RATE_LIMIT_MAX || 20;                 // requests per window per IP on /api/*
const RL_WINDOW = +process.env.RATE_LIMIT_WINDOW_MS || 10 * 60 * 1000;
const BODY_LIMIT = +process.env.BODY_LIMIT_BYTES || 8 * 1024;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const BASE_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' };
// Paid or licensed services are off unless the operator turns them on.
//   LINES_PROVIDER=anthropic|xai plus its key   personalized first caption (see api/lines.js)
//   SATELLITE=on                                 ESRI World Imagery fallback and ?satellite (needs an imagery licence for production)
//   SATELLITE=on GOOGLE_3D=on GOOGLE_MAPS_KEY=…   Google Photorealistic 3D Tiles in satellite mode (billed per use)
const flag = name => process.env[name] === 'on';
const clientConfig = () => {
  const satellite = flag('SATELLITE');
  return { AI: aiEnabled(), SATELLITE: satellite, GOOGLE_MAPS_KEY: satellite && flag('GOOGLE_3D') ? process.env.GOOGLE_MAPS_KEY || '' : '' };
};
const send = (res, code, body, type = 'application/json', extra = {}) => { res.writeHead(code, { ...BASE_HEADERS, 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };

// --- client IP (rightmost X-Forwarded-For entry = the one Caddy appended) ---
const isLoopback = a => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
function clientIp(req) {
  const remote = req.socket.remoteAddress || '';
  if (TRUST_PROXY && isLoopback(remote)) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return remote;
}

// --- in-memory fixed-window rate limit ---
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(); let h = hits.get(ip);
  if (!h || now - h.start >= RL_WINDOW) { h = { start: now, n: 0 }; hits.set(ip, h); }
  h.n++;
  return h.n > RL_MAX ? Math.ceil((h.start + RL_WINDOW - now) / 1000) : 0;
}
setInterval(() => { const now = Date.now(); for (const [ip, h] of hits) if (now - h.start >= RL_WINDOW) hits.delete(ip); }, 60 * 1000).unref();

// --- JSON body with size cap ---
async function readJson(req) {
  if (+req.headers['content-length'] > BODY_LIMIT) throw Object.assign(new Error('body too large'), { status: 413 });
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > BODY_LIMIT) throw Object.assign(new Error('body too large'), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('invalid json'), { status: 400 }); }
}

// --- static whitelist ---
const STATIC_FILES = new Set(['/index.html', '/app.js', '/experience.js', '/performance.js', '/startup.js', '/night-city.mjs', '/night-model.mjs']);
const STATIC_DIRS = ['/vendor/', '/assets/', '/data/'];
const isServable = rel => STATIC_FILES.has(rel) || STATIC_DIRS.some(d => rel.startsWith(d));

function createServer({ revision = RELEASE } = {}) {
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return send(res, 200, JSON.stringify({ ok: true, revision }));

    if (url.pathname.startsWith('/api/')) {
      const wait = rateLimited(clientIp(req));
      if (wait) return send(res, 429, JSON.stringify({ error: 'rate limited', retryAfter: wait }), 'application/json', { 'retry-after': String(wait) });
      if (url.pathname === '/api/lines' && req.method === 'POST') {
        const q = await readJson(req);
        try { return send(res, 200, JSON.stringify(await getLines(q))); }
        catch (e) { console.error('lines error:', e.message); return send(res, 200, JSON.stringify({ ...(q.severity === 'heavy' ? HEAVY : STATIC), crisis: false, severity: q.severity || 'medium', provider: 'static-fallback' })); }
      }
      if (url.pathname === '/api/intake' && req.method === 'POST') return send(res, 200, JSON.stringify(await getIntake(await readJson(req))));
      return send(res, 404, JSON.stringify({ error: 'not found' })); // includes /api/tts: narration is off in production
    }

    if (url.pathname === '/config.js') // from env at runtime; never stored in the repo
      return send(res, 200, `window.PERSPECTIVE_CONFIG = ${JSON.stringify(clientConfig())};`, TYPES['.js']);

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
    let rel; try { rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { return send(res, 400, 'bad request', 'text/plain'); }
    const p = path.normalize(path.join(ROOT, rel));
    rel = p.slice(ROOT.length).split(path.sep).join('/');
    if (!p.startsWith(ROOT + path.sep) || !isServable(rel) || rel.split('/').some(s => s.startsWith('.'))) return send(res, 404, 'not found', 'text/plain');
    let st; try { st = fs.statSync(p); } catch { return send(res, 404, 'not found', 'text/plain'); }
    if (st.isDirectory()) return send(res, 404, 'not found', 'text/plain');
    const lastMod = st.mtime.toUTCString();
    // Releases replace files in place, so browsers revalidate rather than reuse a stale copy.
    const cache = 'no-cache';
    if (req.headers['if-modified-since'] === lastMod) { res.writeHead(304, { ...BASE_HEADERS, 'last-modified': lastMod, 'cache-control': cache }); return res.end(); }
    res.writeHead(200, { ...BASE_HEADERS, 'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'content-length': st.size, 'last-modified': lastMod, 'cache-control': cache });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(p).pipe(res);
  } catch (e) {
    if (e.status) return send(res, e.status, JSON.stringify({ error: e.message }));
    console.error(e); send(res, 500, JSON.stringify({ error: 'server error' }));
  }
});
server.requestTimeout = 60000; server.headersTimeout = 15000;
return server;
}
module.exports = { createServer, clientConfig };
if (require.main === module) {
const server = createServer();
server.listen(PORT, HOST, () => console.log(`perspective server on http://${HOST}:${PORT}`, '| lines provider:', pickProvider(), '| satellite:', clientConfig().SATELLITE ? 'on' : 'off', '| google 3D tiles:', clientConfig().GOOGLE_MAPS_KEY ? 'on' : 'off', `| rate limit: ${RL_MAX}/${Math.round(RL_WINDOW / 1000)}s per IP`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
}
