// Release smoke: the exact commit is live, the opening and runtime assets are served, and no billed map key is exposed.
const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');

async function smoke(origin, revision) {
  const url = new URL(origin);
  assert.ok(url.origin === 'http://127.0.0.1:8791' || url.protocol === 'https:' || (url.hostname === '127.0.0.1' && process.env.NODE_ENV !== 'production'), 'Invalid smoke origin');
  assert.match(revision, /^[a-f0-9]{40}$/);
  const request = (route, options={}) => fetch(url.origin+route, {signal:AbortSignal.timeout(10000), redirect:'error', ...options});
  const health = await request('/healthz');
  assert.equal(health.status,200);
  assert.deepEqual(await health.json(), {ok:true, revision});
  const app = await request('/');
  assert.equal(app.status,200);
  const html = await app.text();
  assert.match(html, /Everything looks bigger up close/);
  assert.match(html, /id="entry-topics"/);
  const config = await request('/config.js');
  assert.equal(config.status,200);
  const cfg = JSON.parse((await config.text()).replace(/^window\.PERSPECTIVE_CONFIG = |;$/g,''));
  assert.equal(cfg.GOOGLE_MAPS_KEY, '', 'A Google Maps key is exposed');
  for (const route of ['/app.js','/experience.js','/startup.js','/performance.js','/vendor/bundle.js',
    '/night-city.mjs','/night-model.mjs','/vendor/maplibre/maplibre-gl.mjs','/vendor/maplibre/maplibre-gl-worker.mjs',
    '/vendor/maplibre/maplibre-gl-shared.mjs','/vendor/maplibre/maplibre-gl.css','/assets/earth_day_4k.jpg','/assets/earth_night_4k.jpg']) {
    const response=await request(route);
    assert.equal(response.status,200,route);
    if (/\.m?js$/.test(route)) assert.match(response.headers.get('content-type'),/javascript/,route);
    if (route.endsWith('.css')) assert.match(response.headers.get('content-type'),/text\/css/,route);
    await response.arrayBuffer();
  }
  for (const route of ['/server.js','/api/lines.js','/.env','/deploy/smoke.js']) assert.equal((await request(route)).status,404,route);
}
module.exports={smoke};
if(require.main===module) (async()=>{
  for(let attempt=1; attempt<=8; attempt++) {
    try { await smoke(process.argv[2],process.argv[3]); console.log(`Smoke passed: ${process.argv[2]} (${process.argv[3]})`); return; }
    catch(error) { if(attempt===8) throw error; await delay(1500); }
  }
})().catch(error=>{console.error(`Smoke failed: ${error.message}`); process.exitCode=1;});
