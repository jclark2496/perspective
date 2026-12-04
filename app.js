// Perspective — a quiet change of scale.
// One continuous camera move from Dallas to a speculative multiverse.
// Rendering trick: every frame, all positions are computed in float64 relative to the camera and
// divided by the current altitude D, so the GPU always sees numbers near 1 (no precision collapse
// across 27 orders of magnitude). Layers crossfade by log-altitude, so there are no scene cuts.
import * as THREE from './vendor/bundle.js';

// ---------- params ----------
const Core = window.PerspectiveCore;
const Perf = window.PerspectivePerf;
const P = new URLSearchParams(location.search);
// Satellite imagery (ESRI, and Google 3D with a key) is opt-in on the server. Without it the night city is the only map.
const SAT = !!(window.PERSPECTIVE_CONFIG || {}).SATELLITE;
const NIGHT = !(SAT && P.has('satellite')); // Night city is the default; ?satellite keeps the previous renderer where enabled.
document.documentElement?.classList?.toggle('night-city-mode', NIGHT);
const CAPTURE = P.has('capture');
const FIXED_T = P.has('t') ? parseFloat(P.get('t')) : null;
const MOBILE = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
// iOS Safari draws its status bar + toolbar over the page: on touch devices the canvas bleeds past the visual viewport
// (symmetrically, so the centre stays put) and the page/toolbar tint follows the map colour instead of black.
const BLEED_ON = P.has('bleed') || (matchMedia('(pointer: coarse)').matches && !CAPTURE && FIXED_T == null && !P.has('nobleed')); // ?bleed forces it (poster renders)
const Q = P.has('q') ? parseFloat(P.get('q')) : (MOBILE ? 0.55 : 1.0);
const DEFAULT_FONT = 'newsreader'; // caption serif: newsreader | instrument | cormorant (?font= to compare)
const DEFAULT_PROBLEM = ''; // never invent a concern for someone who skips
// Shrink payoff: after Zoom out the visitor's words rise out of the field and sit large over the city
// during "Take a breath.", then shrink into the location pin as the zoom starts.
const LIFT_IN = 0.9, SHRINK = 1.5; // s: words rise during "Take a breath", then shrink into the pin over the zoom's first 1.5 s

// ---------- constants (meters) ----------
const R_EARTH = 6.371e6, AU = 1.496e11, LY = 9.4607e15, KLY = 9.4607e18;
const R_MOON = 1.737e6, D_MOON = 3.844e8, R_SUN = 6.957e8, SUN_GC = 26.0 * KLY;
const WEB_U = 1e24, BUB_U = 1e27, R_UNI = 4.4e26;
const CFG = window.PERSPECTIVE_CONFIG || {};
const FONT = ['newsreader', 'instrument', 'cormorant'].includes(P.get('font')) ? P.get('font') : DEFAULT_FONT;
document.body.classList.add('f-' + FONT);
const DALLAS0 = { lat: 32.7767, lon: -96.7970, name: 'Dallas, Texas', short: 'Dallas', region: 'Texas', country: 'United States', cc: 'US', custom: false, src: 'default' };
const nearDallas = (lat, lon) => Math.hypot(lat - 32.7767, (lon + 96.797) * 0.84) < 0.25;
function mkLoc(lat, lon, city, region, country, cc, src) {
  if (nearDallas(lat, lon)) return { ...DALLAS0, src };
  const short = (city || region || country || 'Right here').slice(0, 32);
  const name = [city, region && region !== city ? region : (city ? country : '')].filter(Boolean).join(', ') || short;
  return { lat, lon, name: name.slice(0, 48), short, region: region || '', country: country || '', cc: String(cc || '').toUpperCase().slice(0, 2), custom: true, src };
}
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
async function guessLocByIP() {
  return Perf.settleWithin(window.__ipgeoP || Perf.guessLocation(), 2500);
}
const LOC = await (async () => { // ?lat=&lon=&place=&city=&region=&country=&cc= (confirmed/corrected), else IP guess, else Dallas
  const lat = parseFloat(P.get('lat')), lon = parseFloat(P.get('lon'));
  if (isFinite(lat) && isFinite(lon) && Math.abs(lat) < 85) {
    const l = mkLoc(lat, lon, P.get('city') || (P.get('place') || '').split(',')[0].trim(), P.get('region'), P.get('country'), P.get('cc'), 'url');
    if (P.get('place') && l.custom) l.name = P.get('place').slice(0, 48);
    return l;
  }
  if (CAPTURE || FIXED_T != null || P.has('noip')) return { ...DALLAS0, src: CAPTURE ? 'capture-mock' : 'preview' };
  const g = await guessLocByIP();
  return g ? mkLoc(g.lat, g.lon, g.city, g.region, g.country, g.cc, 'ip') : { ...DALLAS0 };
})();
const DALLAS = LOC;
const L0 = 3.30;         // start altitude: 10^3.3 m ≈ 2 km over downtown

// ---------- tiny math ----------
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const rad = d => d * Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const win = (L, a, b, c, d) => Math.min(sstep(a, b, L), 1 - sstep(c, d, L)); // fade in a→b, out c→d
const lerp = (a, b, t) => a + (b - a) * t;
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let rnd = mulberry32(20261022);
const gauss = () => { let u = 0, v = 0; while (u === 0) u = rnd(); v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// ---------- world frame ----------
// Y = ecliptic north. n = Dallas zenith. Camera always sits above Dallas looking straight down
// (Powers of Ten style) so "you" stay dead center the entire time.
const n = V3(0, Math.sin(rad(50)), Math.cos(rad(50))).normalize();
const up0 = V3(0, 1, 0).sub(n.clone().multiplyScalar(n.y)).normalize();
const right0 = new THREE.Vector3().crossVectors(up0, n).normalize();
const sunDir = V3(Math.sin(rad(27)), 0, Math.cos(rad(27))).normalize(); // Earth→Sun
const NDL_DALLAS = n.dot(sunDir);
function efUnit(latDeg, lonDeg) { // matches THREE.SphereGeometry equirect mapping
  const phi = rad(lonDeg + 180), lat = rad(latDeg);
  return V3(-Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat));
}
const dallasEF = efUnit(DALLAS.lat, DALLAS.lon);
const earthQ = (() => {
  const a1 = dallasEF.clone(), north = V3(0, 1, 0);
  const a2 = north.clone().sub(a1.clone().multiplyScalar(a1.dot(north))).normalize();
  const a3 = new THREE.Vector3().crossVectors(a1, a2);
  const b1 = n.clone(), b2 = up0.clone(), b3 = new THREE.Vector3().crossVectors(b1, b2);
  const A = new THREE.Matrix4().makeBasis(a1, a2, a3), B = new THREE.Matrix4().makeBasis(b1, b2, b3);
  return new THREE.Quaternion().setFromRotationMatrix(B.multiply(A.transpose()));
})();
const earthQinv = earthQ.clone().invert();
const SUN_W = sunDir.clone().multiplyScalar(AU);
const moonDir = n.clone().multiplyScalar(0.5).add(right0.clone().multiplyScalar(-0.72)).add(up0.clone().multiplyScalar(0.28)).normalize();
const MOON_W = moonDir.clone().multiplyScalar(D_MOON);
// An oblique disc with the core below-left of the visitor's centered location.
const galN = n.clone().multiplyScalar(Math.cos(rad(56))).add(right0.clone().multiplyScalar(Math.sin(rad(56))*0.28)).add(up0.clone().multiplyScalar(Math.sin(rad(56))*0.96)).normalize();
const gcDir = up0.clone().multiplyScalar(-0.97).add(right0.clone().multiplyScalar(-0.24)); gcDir.sub(galN.clone().multiplyScalar(gcDir.dot(galN))).normalize();
const GC_W = gcDir.clone().multiplyScalar(SUN_GC);
const galQ = (() => { // local: Y = disc normal, -X = direction from centre toward the Sun
  const y = galN.clone(), x = gcDir.clone(), z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
})();

// ---------- the move: a schedule built around quiet visual arrivals ----------
const EARTH_QUIET = 2.6;
const earthRevealL = Core.earthRevealAltitude(innerWidth, innerHeight);
// Each stage has a "hold" (slow drift while its line is read) and a transit to the next stage.
const STAGES = [ // a/b: altitude at hold start/end; tin: transit seconds; idle: hold when the stage has no caption (wordless)
  { a: 3.30, b: 3.50, idle: 3.0, min: 4.8 },                                                   // 1 start location (acknowledgement)
  { a: 5.72, b: 5.88, idle: 0.65, tin: 4.8 },                                         // 2 region
  { a: earthRevealL, b: earthRevealL + 0.035, idle: 1.0, tin: 4.2, via: [[0.27, 6.38], [0.64, 7.08]] },                                         // 3 Earth
  { a: 8.85, b: 9.25, idle: 0.6, tin: 2.4 },                                         // 4 Earth & Moon
  { a: 12.40, b: 12.95, idle: 1.0, tin: 3.0 },                                       // 5 solar system / pale dot
  { a: 21.18, b: 21.22, idle: 3.0, min: 5.2, quiet: 1.6, tin: 5.6, via: [[0.2, 15.0], [0.5, 17.2], [0.78, 19.4]] }, // 6 Milky Way
  { a: 27.30, b: 27.34, idle: 1.5, quiet: 2.6, tin: 8.8, via: [[0.22,22.45],[0.48,24.15],[0.75,25.9]] }, // 7 neighboring galaxies → cosmic web → observable universe
  { a: 28.20, b: 29.05, idle: 4.0, tin: 3.0 },                                       // 8 complete the collection-of-universes reveal
  { a: 29.05, b: 29.05, idle: 3.5, tin: 0 },                                         // 9 final still hold (wordless)
];
const RET = 13.0; // full descent; early returns join at their current scale
const HOME_KEYS = [[0.8, 28.0], [1.8, 26.2], [2.9, 21.4], [4.0, 17.4], [5.0, 12.8], [6.0, 9.1], [7.2, 7.5], [8.5, 6.2], [10.0, 4.9], [11.5, 3.8], [RET, L0]];
const readHold = txt => clamp(2.2 + txt.length / 14, 4.2, 6.0); // calm reading pace, no narration
function monotone(K, endSlope = 0) { // monotone cubic (Fritsch–Carlson): never overshoots, never reverses
  const xs = K.map(k => k[0]), ys = K.map(k => k[1]), N = xs.length, d = [], m = new Array(N);
  for (let i = 0; i < N - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = 0; m[N - 1] = endSlope;
  for (let i = 1; i < N - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 3 * (xs[i + 1] - xs[i - 1]) / ((2 * xs[i + 1] - xs[i] - xs[i - 1]) / d[i - 1] + (xs[i + 1] + xs[i] - 2 * xs[i - 1]) / d[i]);
  return t => {
    if (t <= xs[0]) return ys[0];
    if (t >= xs[N - 1]) return ys[N - 1] + m[N - 1] * 6 * (1 - Math.exp(-(t - xs[N - 1]) / 6));
    let i = 0; while (t > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], s = (t - xs[i]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}
let SCHED = null, SEVERITY = 'medium', SLOW = 0; // heavy problems: slower pacing
function buildSchedule(texts = [], home = []) { // captions per stage ('' = wordless stage) + home line
  const keys = [], holds = []; let t = 0;
  STAGES.forEach((s, i) => {
    if (i > 0 && s.tin) { const tin = s.tin * 0.9; (s.via || []).forEach(([f, L]) => keys.push([t + f * tin, L])); t += tin; }
    const quiet = i === 2 ? EARTH_QUIET : s.quiet || 0;
    const H = (texts[i] ? Math.max(s.min || 0, readHold(texts[i])) + SLOW : s.idle) + quiet;
    if (!keys.length || keys[keys.length - 1][1] !== s.a) keys.push([t, s.a]);
    holds.push([t, t + H]);
    if (quiet) keys.push([t + quiet, s.a]); // let Earth arrive before its caption
    t += H; keys.push([t, s.b]);
  });
  const tEnd = t, lines = holds.map(([a, b], i) => {
    const start = i === 0 ? 0.8 : i === 2 ? a + EARTH_QUIET : STAGES[i].quiet ? a + STAGES[i].quiet : STAGES[i].tin ? a - 0.2 : a + 0.3;
    return { start, end: b + 0.8, voice: i === 0 ? 1.0 : a + (STAGES[i].tin ? 0.5 : 0.7) };
  });
  for (let i = 0; i < 8; i++) lines[i].end = Math.min(lines[i].end, lines[i + 1].start + 0.6);
  lines[8].end = 1e9;
  return { texts: [...texts], homeTexts: [...home], keys, holds, out: monotone(keys, 0), tEnd, lines, homeDur: home[0] ? readHold(home.join(' ')) + 0.6 : 4.5 };
}
SCHED = buildSchedule([], []);
function reframeEarth(width, height) {
  const reveal = Core.earthRevealAltitude(width, height);
  if (Math.abs(STAGES[2].a - reveal) <= 0.0001) return;
  STAGES[2].a = reveal; STAGES[2].b = reveal + 0.035;
  const previous = SCHED;
  SCHED = buildSchedule(previous.texts, previous.homeTexts);
  // Orientation changes may reframe the outbound Earth, but the active trip
  // home must continue from the altitude at which the visitor chose Return.
  if (previous.home) { SCHED.home = previous.home; SCHED.homeFrom = previous.homeFrom; SCHED.homeDuration = previous.homeDuration; }
}
const returnDuration = () => SCHED.homeDuration ?? RET;
function Lat(t, tb) {
  if (uiStep === 'home') return L0;
  if (tb == null || t < tb) return SCHED.out(t);
  if (!SCHED.home || SCHED.homeFrom !== tb) {
    const Ls = SCHED.out(tb);
    const keys = Core.returnKeys(Ls, HOME_KEYS);
    SCHED.home = monotone(keys, 0);
    SCHED.homeDuration = keys[keys.length - 1][0];
    SCHED.homeFrom = tb;
  }
  return SCHED.home(t - tb);
}
// ---------- authored copy; only the acknowledgment may be personalized ----------
const COPY_DEFAULT = Core.STATIC.lines, HOME_DEFAULT = Core.STATIC.home;

// ---------- timeline (log time) ----------
const TICKS = [ // [log10 seconds, label, note]
  [Math.log10(3 * 86400), 'Your problem', '~3 days'],
  [Math.log10(73.3 * 3.156e7), 'A lifetime', '~71–76 yrs'],
  [Math.log10(3e5 * 3.156e7), 'Humans', '~300,000 yrs'],
  [Math.log10(4.5e9 * 3.156e7), 'Earth', '4.5 billion yrs'],
  [Math.log10(13.8e9 * 3.156e7), 'Universe', '13.8 billion yrs'],
  [Infinity, 'Everything else', '∞'],
];
let LIFE_SRC = 'World, WHO 2023';
fetch('data/life_expectancy.json').then(r => r.json()).then(j => { // WHO Global Health Observatory, life expectancy at birth by sex
  const c = (LOC.cc && j.countries[LOC.cc]) || j.global, lo = Math.min(c.male, c.female), hi = Math.max(c.male, c.female);
  TICKS[1] = [Math.log10((lo + hi) / 2 * 3.156e7), 'A lifetime', `~${Math.round(lo)}–${Math.round(hi)} yrs`];
  LIFE_SRC = `${c.name}, WHO ${j.year}`; if (typeof buildTicks === 'function' && el) { buildTicks(); lastLabelIdx = -1; }
}).catch(() => {});
let TMIN = 5.0; const TMAX = TICKS[4][0];
const tickFrac = lt => lt === Infinity ? 1 : 0.86 * (lt - TMIN) / (TMAX - TMIN);
const LT_MAP = [[L0, 0], [4.3, 0], [6.0, 1], [7.0, 1], [7.9, 2], [9.0, 2], [11.8, 3], [19.0, 3], [21.5, 4], [26.8, 4], [28.4, 5]];
function stageOf(L) { // continuous index into TICKS
  if (L <= LT_MAP[0][0]) return 0;
  for (let i = 0; i < LT_MAP.length - 1; i++) {
    const [a, ia] = LT_MAP[i], [b, ib] = LT_MAP[i + 1];
    if (L <= b) return lerp(ia, ib, sstep(0, 1, (L - a) / (b - a)));
  }
  return 5;
}
function fracOf(s) {
  const i = Math.min(4, Math.floor(s)), f = s - i;
  if (i >= 4) return lerp(tickFrac(TICKS[4][0]), 1, f);
  return lerp(tickFrac(TICKS[i][0]), tickFrac(TICKS[i + 1][0]), f);
}
function fmtDuration(s) {
  if (s >= 5) return '∞';
  const i = Math.floor(s), f = s - i;
  const lt = lerp(TICKS[i][0], TICKS[Math.min(i + 1, 4)][0], f);
  const sec = Math.pow(10, lt), yr = sec / 3.156e7;
  if (sec < 86400) return `≈ ${Math.max(1, Math.round(sec / 3600))} hours`;
  if (yr < 0.2) return `≈ ${Math.round(sec / 86400)} days`;
  if (yr < 1) return `≈ ${Math.round(yr * 12)} months`;
  if (yr < 1000) return `≈ ${yr < 10 ? yr.toFixed(1) : Math.round(yr)} years`;
  if (yr < 1e6) return `≈ ${Math.round(yr / 1000).toLocaleString('en-US')},000 years`;
  if (yr < 1e9) return `≈ ${(yr / 1e6).toFixed(yr < 1e7 ? 1 : 0)} million years`;
  return `≈ ${(yr / 1e9).toFixed(1)} billion years`;
}
function fmtAcross(m) {
  const f = (x, d = 0) => x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
  const sig = x => x < 10 ? f(x, 1) : f(Math.round(x));
  if (m < 1e3) return `${f(m)} m across`;
  if (m < 1e7) return `${sig(m / 1e3)} km across`;
  if (m < 1e9) return `${sig(m / 1e6)} thousand km across`;
  if (m < 1e12) return `${sig(m / 1e9)} million km across`;
  if (m < 0.3 * LY) return `${sig(m / AU)} AU across`;
  if (m < 1e6 * LY) return `${sig(m / LY)} light-years across`;
  if (m < 1e9 * LY) return `${sig(m / LY / 1e6)} million light-years across`;
  if (m < 1e12 * LY) return `${sig(m / LY / 1e9)} billion light-years across`;
  return `${sig(m / LY / 1e12)} trillion light-years across`;
}
const PLACES = [[4.7, LOC.name], [5.7, LOC.custom ? (LOC.region && LOC.region !== LOC.short ? LOC.region : `Around ${LOC.short}`) : 'North Texas'], [6.6, LOC.custom ? (LOC.country || 'From above') : 'North America'], [8.4, 'Earth'], [10.4, 'Earth & Moon'], [14.3, 'Solar System'], [17.0, 'Oort Cloud'], [19.6, 'Solar Neighborhood'], [22.1, 'Milky Way'], [24.3, 'Nearby galaxies'], [26.6, 'Cosmic Web'], [27.8, 'Observable Universe'], [99, 'Multiverse · speculative']];
const PINLABELS = [[4.4, LOC.short], [10.0, ''], [14.8, 'Earth'], [19.4, ''], [23.2, 'You are here'], [26.9, 'You, roughly'], [99, 'Our universe']];

// ---------- renderer ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: CAPTURE, powerPreference: 'high-performance' });
const frameGate = Perf.createFrameGate();
let nightCity = null;
const quality = Perf.createQualityGovernor(Perf.pixelRatio({width:innerWidth,height:innerHeight*(BLEED_ON?1.24:1),dpr:devicePixelRatio,mobile:MOBILE}));
renderer.setPixelRatio(CAPTURE ? 1 : FIXED_T != null ? Math.min(devicePixelRatio,2) : quality.ratio);
renderer.setClearColor(0x020308, 1);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders already output display values
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 1e-4, 1e9);
camera.position.set(0, 0, 0);
let PPU = 800;
// bloom: half-res, threshold high enough that satellite imagery never blooms
const composer = new THREE.EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
composer.addPass(new THREE.RenderPass(scene, camera));
const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 0.62);
composer.addPass(bloom);
const VIS = { fov: 45, aspect: 1 }; // framing of the *visible* viewport (all zoom logic uses this; the camera adds the bleed)
let BLEED = 0;
function resize() {
  const w = innerWidth, h = innerHeight;
  BLEED = BLEED_ON ? Math.round(h * 0.12) : 0; const hc = h + 2 * BLEED;
  if (!CAPTURE && FIXED_T == null) renderer.setPixelRatio(Math.min(quality.ratio,Perf.pixelRatio({width:w,height:hc,dpr:devicePixelRatio,mobile:MOBILE})));
  frameGate.invalidate();
  renderer.setSize(w, hc, false); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, hc);
  bloom.resolution.set(w / 2, hc / 2);
  canvas.style.width = w + 'px'; canvas.style.height = hc + 'px'; canvas.style.top = -BLEED + 'px';
  const asp = w / h;
  VIS.aspect = asp;
  VIS.fov = Core.visibleFov(w, h);
  reframeEarth(w, h);
  camera.aspect = w / hc;
  camera.fov = 2 * Math.atan(Math.tan(rad(VIS.fov / 2)) * hc / h) * 180 / Math.PI; // same scale, taller frustum
  camera.updateProjectionMatrix();
  PPU = h / (2 * Math.tan(rad(VIS.fov / 2)));
}
resize(); addEventListener('resize', resize);
const maxAniso = renderer.capabilities.getMaxAnisotropy();
const maxTex = renderer.capabilities.maxTextureSize;

// ---------- shared shader bits ----------
const LOGV = '\n#include <common>\n#include <logdepthbuf_pars_vertex>\n';
const LOGF = '\n#include <logdepthbuf_pars_fragment>\n';
const ADD = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation };
const SUB = { blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcColorFactor, blendEquation: THREE.AddEquation };

function pointsMat({ minPx = 1.2, maxPx = 96, fall = 2, profile = 4.0, blend = ADD, pxMode = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uPPU: { value: PPU }, uPR: { value: 1 }, uMinPx: { value: minPx }, uMaxPx: { value: maxPx }, uFall: { value: fall }, uProfile: { value: profile } },
    vertexShader: `
      attribute float size; attribute vec3 acol; attribute float alpha;
      uniform float uPPU, uPR, uMinPx, uMaxPx, uFall;
      varying vec3 vCol; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        ${pxMode ? 'float px = size;' : 'float px = size * length(modelViewMatrix[0].xyz) * uPPU / max(-mv.z, 1e-9);'}
        float a = alpha;
        if (px < uMinPx) { a *= pow(px / uMinPx, uFall); px = uMinPx; }
        if (px > uMaxPx) { a *= pow(uMaxPx / px, 2.0); px = uMaxPx; }
        gl_PointSize = px * uPR;
        gl_Position = projectionMatrix * mv;
        vCol = acol; vA = mv.z < 0.0 ? a : 0.0;
      }`,
    fragmentShader: `
      uniform float uOpacity, uProfile; varying vec3 vCol; varying float vA;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0; float r2 = dot(c, c); if (r2 > 1.0) discard;
        float f = exp(-r2 * uProfile) * (1.0 - r2);
        gl_FragColor = vec4(vCol * f * vA * uOpacity, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, ...blend,
  });
}
function makePoints(pos, col, size, alpha, mat, order) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('acol', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
  const p = new THREE.Points(g, mat); p.frustumCulled = false; p.renderOrder = order; return p;
}
const allPointMats = [];
function pm(opts) { const m = pointsMat(opts); allPointMats.push(m); return m; }

// ---------- layers ----------
// Every layer: {obj, origin (world m, Vector3), unit (m per local unit), quat?}
const layers = [];
function layer(obj, origin, unit, quat) { const l = { obj, origin, unit }; if (quat) obj.quaternion.copy(quat); obj.matrixAutoUpdate = true; scene.add(obj); layers.push(l); return l; }

// --- sky (directional stars at infinity; band follows the galactic plane we use later) ---
const sky = (() => {
  const N = Math.round(7000 * Math.max(Q, 0.6));
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), al = new Float32Array(N);
  const tmp = new THREE.Vector3(), e1 = gcDir.clone(), e2 = new THREE.Vector3().crossVectors(galN, gcDir);
  for (let i = 0; i < N; i++) {
    if (rnd() < 0.45) { // band
      const th = rnd() * Math.PI * 2, h = gauss() * 0.12;
      tmp.copy(e1).multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th)).addScaledVector(galN, h).normalize();
    } else tmp.set(gauss(), gauss(), gauss()).normalize();
    tmp.multiplyScalar(1e6).toArray(pos, i * 3);
    const tcol = rnd(); const c = tcol < 0.15 ? [1, 0.82, 0.62] : tcol < 0.35 ? [0.75, 0.84, 1] : [1, 0.97, 0.92];
    col.set(c, i * 3);
    const m = Math.pow(rnd(), 3.5);
    size[i] = 1.0 + m * 2.4; al[i] = 0.18 + m * 0.9;
  }
  return makePoints(pos, col, size, al, pm({ pxMode: true, minPx: 0.5, profile: 3.0 }), 0);
})();
scene.add(sky);

// --- Earth ---
const earthG = new THREE.Group();
const LEarth = layer(earthG, V3(0, 0, 0), R_EARTH, earthQ);
const loadImage = Perf.createImageLoader();
const loadTex = async (url, opts = {}) => {
  const t = new THREE.Texture(await loadImage(url,10)); t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = maxAniso; Object.assign(t, opts); t.needsUpdate = true; return t;
};
const solidTexture = (r,g,b) => { const t = new THREE.DataTexture(new Uint8Array([r,g,b,255]),1,1); t.needsUpdate=true; return t; };
const blankTexture = solidTexture(0,0,0), earthFallback = solidTexture(22,33,43);
const earthUniforms = { tDay: { value: earthFallback }, tNight: { value: blankTexture }, tCloud: { value: blankTexture }, uSun: { value: V3(0, 0, 1) }, uCamObj: { value: V3(0, 0, 2) }, uCloud: { value: 0 }, uHaze: { value: 0 }, uRim: { value: 0 }, uNdlRef: { value: NDL_DALLAS }, uNightPreview: { value: 0 } };
const globe = new THREE.Mesh(new THREE.SphereGeometry(1, MOBILE ? 192 : 256, MOBILE ? 96 : 128), new THREE.ShaderMaterial({
  uniforms: earthUniforms,
  vertexShader: `${LOGV}
    uniform vec3 uCamObj; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main() { vUv = uv; vN = normalize(position); vV = normalize(uCamObj - position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `${LOGF}
    uniform sampler2D tDay, tNight, tCloud; uniform vec3 uSun; uniform float uCloud, uRim, uNdlRef, uNightPreview;
    varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 N = normalize(vN), V = normalize(vV);
      vec3 day = texture2D(tDay, vUv).rgb;
      float ndl = dot(N, uSun);
      float light = clamp(ndl / uNdlRef, 0.0, 1.12);
      float dayMix = smoothstep(-0.10, 0.22, ndl);
      float cl = smoothstep(0.24, 0.84, texture2D(tCloud, vUv).r) * uCloud;
      float shadow = smoothstep(0.24, 0.84, texture2D(tCloud, vUv + vec2(0.0016, -0.0008)).r) * uCloud;
      float water = smoothstep(0.02, 0.09, day.b - max(day.r, day.g));
      // Small cloud shadows and a restrained lift give the continents depth.
      vec3 col = day * (light * 1.10 + 0.018) * (1.0 - shadow * 0.19);
      vec3 H = normalize(uSun + V);
      col += vec3(1.0, 0.93, 0.82) * pow(max(dot(N, H), 0.0), 72.0) * water * 0.30 * dayMix * (1.0 - cl);
      vec3 cloudLight = mix(vec3(0.15, 0.22, 0.34), vec3(0.98, 0.985, 1.0), smoothstep(-0.08, 0.65, ndl));
      col = mix(col, cloudLight, cl * 0.94);
      float lum = texture2D(tNight, vUv).r;
      col += vec3(1.0, 0.74, 0.40) * pow(smoothstep(0.14, 0.95, lum), 1.5) * 1.25 * (1.0 - dayMix) * (1.0 - cl * 0.8);
      float rim = pow(1.0 - max(dot(N, V), 0.0), 4.8);
      col += vec3(0.30, 0.56, 0.92) * rim * 0.46 * smoothstep(-0.25, 0.35, ndl) * uRim;
      // Authored night exposure, not the visitor's current time or live light data.
      vec3 night = vec3(0.008, 0.018, 0.034) + day * vec3(0.045, 0.075, 0.12);
      night += vec3(1.0, 0.76, 0.46) * pow(smoothstep(0.16, 0.95, lum), 1.8) * 1.1 * (1.0 - cl * 0.7);
      night = mix(night, vec3(0.065, 0.09, 0.14), cl * 0.5);
      night += vec3(0.16, 0.32, 0.55) * rim * 0.55 * uRim;
      col = mix(col, night, uNightPreview);
      gl_FragColor = vec4(col, 1.0);
    }`,
}));
globe.renderOrder = 1; earthG.add(globe);

// satellite patches (ESRI World Imagery pyramids around the start point; only when the server enables satellite imagery)
const TILE_META = {};
for (const z of [6, 7, 10, 13, 16]) TILE_META[z] = Perf.tilePlan(LOC.lat, LOC.lon, z); // live tiles centred on the start location
const patches = [];
function tileLonLat(x, y, z) { const nz = 2 ** z; return [x / nz * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / nz))) * 180 / Math.PI]; }
for (const z of [6, 7, 10, 13, 16]) {
  const { x0, y0, n: NT, z: sourceZ } = TILE_META[z], G = 64;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
    const [lon, lat] = tileLonLat(x0 + NT * i / G, y0 + NT * j / G, sourceZ);
    const p = efUnit(lat, lon).sub(dallasEF); pos.push(p.x, p.y, p.z); uv.push(i / G, 1 - j / G);
  }
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = j * (G + 1) + i, b = a + 1, c = a + G + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null }, uSun: earthUniforms.uSun, uCenter: { value: dallasEF.clone() }, uNdlRef: earthUniforms.uNdlRef, uOpacity: { value: 1 }, uFeather: { value: 0.14 }, uHaze: earthUniforms.uHaze },
    vertexShader: `uniform vec3 uCenter; varying vec2 vUv; varying vec3 vN;
      void main() { vUv = uv; vN = normalize(uCenter + position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 uSun; uniform float uNdlRef, uOpacity, uFeather, uHaze; varying vec2 vUv; varying vec3 vN;
      void main() {
        vec3 c = texture2D(map, vUv).rgb * clamp(dot(normalize(vN), uSun) / uNdlRef, 0.0, 1.12);
        c = mix(c, vec3(0.43, 0.58, 0.72), uHaze);
        float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
        gl_FragColor = vec4(c, smoothstep(0.0, uFeather, e) * uOpacity);
      }`,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const m = new THREE.Mesh(g, mat); m.position.copy(dallasEF); m.renderOrder = 2 + patches.length; m.frustumCulled = false;
  const widthM = NT * 40075016 * Math.cos(rad(DALLAS.lat)) / 2 ** sourceZ;
  patches.push({ z, mesh: m, widthM }); earthG.add(m);
}
// Google Photorealistic 3D Tiles opening (lights up when GOOGLE_MAPS_KEY is set; otherwise the mosaic above is used)
const GKEY = (CFG.GOOGLE_MAPS_KEY || '').trim();
const G3D = { tiles: null, ok: false, mats: new Set(), credits: '' };
if (GKEY && !P.has('no3d') && !NIGHT) {
  const tiles = new THREE.TilesRenderer();
  tiles.registerPlugin(new THREE.GoogleCloudAuthPlugin({ apiToken: GKEY, autoRefreshToken: true }));
  tiles.registerPlugin(new THREE.GLTFExtensionsPlugin({ dracoLoader: new THREE.DRACOLoader().setDecoderPath('vendor/draco/') }));
  tiles.registerPlugin(new THREE.TileCompressionPlugin());
  tiles.registerPlugin(new THREE.UnloadTilesPlugin());
  tiles.errorTarget = CAPTURE ? 12 : MOBILE ? 16 : 10;
  tiles.setCamera(camera);
  tiles.addEventListener('load-model', ({ scene: m }) => { frameGate.invalidate(); m.traverse(o => {
    if (!o.material) return; o.renderOrder = 1;
    for (const mt of [].concat(o.material)) { if (mt.map) mt.map.colorSpace = THREE.NoColorSpace; if (mt.color) mt.color.setScalar(1.1); mt.opacity = G3D.fade ?? 1; mt.transparent = mt.opacity < 0.999; mt.needsUpdate = true; G3D.mats.add(mt); }
  }); });
  tiles.addEventListener('dispose-model', ({ scene: m }) => m.traverse(o => { if (o.material) for (const mt of [].concat(o.material)) G3D.mats.delete(mt); }));
  // ECEF (metres, WGS84) → our Earth frame (Earth radii). Align the local east/north/up frame at the start point
  // exactly onto the sphere, so the photoreal city sits under the camera with no seam at the hand-off.
  const la = rad(LOC.lat), lo = rad(LOC.lon), A = 6378137, E2 = 6.69437999014e-3, Nr = A / Math.sqrt(1 - E2 * Math.sin(la) ** 2);
  const ecef = V3(Nr * Math.cos(la) * Math.cos(lo), Nr * Math.cos(la) * Math.sin(lo), Nr * (1 - E2) * Math.sin(la));
  const enuW = new THREE.Matrix4().makeBasis(V3(-Math.sin(lo), Math.cos(lo), 0), V3(-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)), V3(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la))).setPosition(ecef);
  const upE = dallasEF.clone(), eastE = new THREE.Vector3().crossVectors(V3(0, 1, 0), upE).normalize(), northE = new THREE.Vector3().crossVectors(upE, eastE);
  const enuS = new THREE.Matrix4().makeBasis(eastE, northE, upE).scale(V3(1 / R_EARTH, 1 / R_EARTH, 1 / R_EARTH)).setPosition(dallasEF);
  tiles.group.matrixAutoUpdate = false; tiles.group.matrix.copy(enuS.multiply(enuW.invert())); tiles.group.updateMatrixWorld(true);
  earthG.add(tiles.group);
  G3D.tiles = tiles;
  G3D.ready = new Promise((res, rej) => {
    tiles.addEventListener('load-root-tileset', () => { if(G3D.tiles !== tiles)return res(false); G3D.ok = true; frameGate.invalidate(); res(true); });
    tiles.addEventListener('load-error', e => { if (!G3D.ok) rej(e.error || new Error('3D tiles failed')); });
    setTimeout(() => rej(new Error('3D tiles timeout')), 12000);
    const kick = setInterval(() => { if (G3D.ok || !G3D.tiles) return clearInterval(kick); try { tiles.update(); } catch (e) { clearInterval(kick); rej(e); } }, 100); // root tileset only loads inside update()
  }).catch(e => { console.warn('Google 3D tiles unavailable, using mosaic:', e && e.message); G3D.ok = false; earthG.remove(tiles.group); G3D.tiles = null; return false; });
}
// atmosphere shell
const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.018, MOBILE ? 96 : 128, MOBILE ? 48 : 64), new THREE.ShaderMaterial({
  uniforms: { uSun: earthUniforms.uSun, uCamObj: earthUniforms.uCamObj, uOpacity: { value: 0 } },
  vertexShader: `${LOGV} uniform vec3 uCamObj; varying vec3 vN; varying vec3 vV;
    void main() { vN = normalize(position); vV = normalize(uCamObj - position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `${LOGF} uniform vec3 uSun; uniform float uOpacity; varying vec3 vN; varying vec3 vV;
    void main() {
      #include <logdepthbuf_fragment>
      float f = 1.0 + dot(normalize(vN), normalize(vV));
      float a = clamp((1.0 - f) / 0.188, 0.0, 1.0);
      float glow = pow(a, 2.7);
      float s = dot(normalize(vN), uSun);
      vec3 col = mix(vec3(0.88, 0.57, 0.39), vec3(0.40, 0.68, 1.0), smoothstep(-0.05, 0.35, s));
      gl_FragColor = vec4(col * glow * smoothstep(-0.32, 0.4, s) * uOpacity * 0.68, 1.0);
    }`,
  side: THREE.BackSide, transparent: true, depthWrite: false, ...ADD,
}));
atmo.renderOrder = 8; earthG.add(atmo);

// --- Moon ---
const moonUniforms = { map: { value: solidTexture(80,80,80) }, uSun: { value: sunDir.clone() } };
const moon = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48), new THREE.ShaderMaterial({
  uniforms: moonUniforms,
  vertexShader: `${LOGV} varying vec2 vUv; varying vec3 vN; void main() { vUv = uv; vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
    }`,
  fragmentShader: `${LOGF} uniform sampler2D map; uniform vec3 uSun; varying vec2 vUv; varying vec3 vN;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 c = texture2D(map, vUv).rgb; float l = max(dot(normalize(vN), uSun), 0.0);
      gl_FragColor = vec4(c * (pow(l, 0.8) * 1.15 + 0.012), 1.0);
    }`,
}));
moon.renderOrder = 1;
const LMoon = layer(moon, MOON_W, R_MOON);
const moonDot = makePoints(new Float32Array([0, 0, 0]), new Float32Array([0.92, 0.9, 0.86]), new Float32Array([2.0]), new Float32Array([1.0]), pm({ minPx: 5, maxPx: 900, fall: 0, profile: 3.5 }), 12);
moon.add(moonDot);

// --- line helper ---
function lineMat(color, op = 1) {
  return new THREE.ShaderMaterial({ uniforms: { uOpacity: { value: op }, uCol: { value: new THREE.Color(...color) } },
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uCol; uniform float uOpacity; void main() { gl_FragColor = vec4(uCol * uOpacity, 1.0); }`,
    transparent: true, depthTest: false, depthWrite: false, ...ADD });
}
function circle(r, a, b, seg = 720) { const pts = []; for (let i = 0; i < seg; i++) { const t = i / seg * Math.PI * 2; pts.push(a.clone().multiplyScalar(r * Math.cos(t)).addScaledVector(b, r * Math.sin(t))); } return new THREE.BufferGeometry().setFromPoints(pts); }

// moon orbit (around Earth)
const mN = V3(0, 1, 0).sub(moonDir.clone().multiplyScalar(moonDir.y)).normalize();
const moonOrbit = new THREE.LineLoop(circle(1, moonDir, new THREE.Vector3().crossVectors(mN, moonDir)), lineMat([0.62, 0.68, 0.8], 0));
moonOrbit.renderOrder = 9; moonOrbit.frustumCulled = false;
const LMoonOrbit = layer(moonOrbit, V3(0, 0, 0), D_MOON);

// --- Sun & solar system (local unit: AU, origin = Sun) ---
const solar = new THREE.Group();
const LSolar = layer(solar, SUN_W, AU);
const PLANETS = [[0.387, [0.75, 0.7, 0.66], 1.6], [0.723, [0.95, 0.86, 0.7], 2.0], [1.0, [0.62, 0.8, 1.0], 2.4], [1.524, [0.95, 0.6, 0.45], 1.8], [5.2, [0.95, 0.82, 0.66], 2.8], [9.58, [0.94, 0.86, 0.68], 2.6], [19.2, [0.68, 0.88, 0.92], 2.2], [30.1, [0.5, 0.65, 1.0], 2.2]];
const orbitMat = lineMat([0.55, 0.6, 0.72], 0);
const sunToEarth = sunDir.clone().negate();
const earthPhase = Math.atan2(sunToEarth.z, sunToEarth.x);
{
  const pos = new Float32Array(PLANETS.length * 3), col = new Float32Array(PLANETS.length * 3), size = new Float32Array(PLANETS.length), al = new Float32Array(PLANETS.length);
  PLANETS.forEach(([a, c, s], i) => {
    const ph = a === 1.0 ? earthPhase : rnd() * Math.PI * 2;
    pos.set([a * Math.cos(ph), 0, a * Math.sin(ph)], i * 3); col.set(c, i * 3); size[i] = s; al[i] = a === 1.0 ? 1.0 : 0.85;
    const o = new THREE.LineLoop(circle(a, V3(1, 0, 0), V3(0, 0, 1), a > 4 ? 1440 : 720), orbitMat); o.frustumCulled = false; o.renderOrder = 9; solar.add(o);
  });
  const pl = makePoints(pos, col, size, al, pm({ pxMode: true, minPx: 0.5, profile: 2.5 }), 12); solar.add(pl);
  // asteroid + Kuiper belts
  const NB = Math.round(5000 * Q), NK = Math.round(7000 * Q), NT = NB + NK;
  const bp = new Float32Array(NT * 3), bc = new Float32Array(NT * 3), bs = new Float32Array(NT), ba = new Float32Array(NT);
  for (let i = 0; i < NT; i++) {
    const k = i >= NB, r = k ? 30 + Math.pow(rnd(), 1.5) * 20 : 2.2 + rnd() * 1.1, th = rnd() * Math.PI * 2;
    bp.set([r * Math.cos(th), gauss() * (k ? 2.5 : 0.08), r * Math.sin(th)], i * 3);
    bc.set(k ? [0.62, 0.7, 0.85] : [0.85, 0.78, 0.68], i * 3); bs[i] = 1.1; ba[i] = k ? 0.10 : 0.14;
  }
  solar.add(makePoints(bp, bc, bs, ba, pm({ pxMode: true, minPx: 0.5 }), 11));
}
const sunGlow = (() => { // core + soft corona, screen-size clamped
  const mk = (sizeAU, alpha, col, minPx, prof) => makePoints(new Float32Array([0, 0, 0]), new Float32Array(col), new Float32Array([sizeAU]), new Float32Array([alpha]), pm({ minPx, maxPx: 900, fall: 0, profile: prof }), 13);
  const g = new THREE.Group();
  g.add(mk(R_SUN / AU * 2.2, 1.0, [1.0, 0.93, 0.8], 7, 6.0));
  g.add(mk(R_SUN / AU * 14, 0.42, [1.0, 0.72, 0.42], 46, 7.0));
  g.add(mk(R_SUN / AU * 60, 0.10, [1.0, 0.62, 0.36], 150, 5.0));
  solar.add(g); return g;
})();

// --- Oort cloud (local unit AU, around Sun) ---
const oort = (() => {
  const N = Math.round(9000 * Q);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), al = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = 2000 * Math.pow(50, rnd()); const d = V3(gauss(), gauss(), gauss()).normalize().multiplyScalar(r);
    d.toArray(pos, i * 3); col.set([0.62, 0.72, 0.9], i * 3); size[i] = r * 0.004; al[i] = 0.32;
  }
  return makePoints(pos, col, size, al, pm({ minPx: 1.2, maxPx: 4, fall: 0.3 }), 10);
})();
const LOort = layer(oort, SUN_W, AU);

// --- local stars (unit: light-year, around Sun, flattened to galactic plane) ---
const local = (() => {
  const N = Math.round(46000 * Q);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), al = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = 4 + 2600 * Math.pow(rnd(), 0.55);
    const d = V3(gauss(), gauss() * 0.45, gauss()).normalize().multiplyScalar(r);
    d.toArray(pos, i * 3);
    const t = rnd(); col.set(t < 0.12 ? [0.7, 0.8, 1.0] : t < 0.45 ? [1.0, 0.95, 0.86] : t < 0.8 ? [1.0, 0.84, 0.64] : [1.0, 0.7, 0.5], i * 3);
    const m = Math.pow(rnd(), 4); size[i] = 0.05 + m * 0.2; al[i] = 2.0 + m * 3.0;
  }
  const g = new THREE.Group();
  g.add(makePoints(pos, col, size, al, pm({ minPx: 1.7, maxPx: 5, fall: 0.32, profile: 3.5 }), 10));
  // a few hundred bright stars (bloom gives them soft halos)
  const NB = Math.round(420 * Math.max(Q, 0.6)), bp = new Float32Array(NB * 3), bc = new Float32Array(NB * 3), bs = new Float32Array(NB), ba = new Float32Array(NB);
  for (let i = 0; i < NB; i++) {
    V3(gauss(), gauss() * 0.5, gauss()).normalize().multiplyScalar(8 + 1800 * Math.pow(rnd(), 0.7)).toArray(bp, i * 3);
    const t = rnd(); bc.set(t < 0.3 ? [0.72, 0.82, 1.0] : t < 0.75 ? [1.0, 0.95, 0.88] : [1.0, 0.78, 0.55], i * 3); bs[i] = 1.2 + rnd() * 1.6; ba[i] = 2.6 + rnd() * 2.2;
  }
  g.add(makePoints(bp, bc, bs, ba, pm({ minPx: 2.8, maxPx: 9, fall: 0.2, profile: 5.0 }), 10));
  // faint emission/reflection nebulae a few hundred light-years out
  const NN = 34, np = new Float32Array(NN * 3), nc = new Float32Array(NN * 3), ns = new Float32Array(NN), na = new Float32Array(NN);
  for (let i = 0; i < NN; i++) {
    V3(gauss(), gauss() * 0.3, gauss()).normalize().multiplyScalar(300 + 1500 * rnd()).toArray(np, i * 3);
    nc.set(rnd() < 0.5 ? [0.85, 0.42, 0.52] : [0.36, 0.55, 0.78], i * 3); ns[i] = 90 + rnd() * 220; na[i] = 0.12 + rnd() * 0.1;
  }
  g.add(makePoints(np, nc, ns, na, pm({ minPx: 2, maxPx: 420, fall: 1.0, profile: 2.2 }), 9));
  return g;
})();
const LLocal = layer(local, SUN_W, LY, galQ);

await new Promise(resolve => setTimeout(resolve, 0));
// --- Milky Way (unit: kly; origin galactic centre; Sun at (-26,0,0)) ---
const galaxy = new THREE.Group();
(() => {
  const N = Math.round(150000 * Q);
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), al = new Float32Array(N);
  const arms = 4, k = 1 / Math.tan(rad(20)), r0 = 5.5;
  const th0 = Math.PI - k * Math.log(26 / r0) + 0.18;
  const armAt = (r, j) => th0 + j * Math.PI * 2 / arms + k * Math.log(r / r0);
  const bar = rad(28);
  // Continuous arm light under the resolved stars. The same spiral equation
  // places the dust and stars, so the silhouette survives on small screens.
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(120,120), new THREE.ShaderMaterial({
    uniforms: { uOpacity:{value:0} },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float uOpacity; varying vec2 vUv;
      void main(){
        vec2 p=(vUv-0.5)*120.0; p.y=-p.y;
        float r=max(length(p),0.2);
        float phase=atan(p.y,p.x)-(${th0.toFixed(8)})-${k.toFixed(8)}*log(r/5.5);
        float arm=0.7*pow(0.5+0.5*cos(phase*2.0),4.0)+0.3*pow(0.5+0.5*cos(phase*2.0),9.0)+0.22*pow(0.5+0.5*cos(phase*4.0),12.0);
        float dust=pow(0.5+0.5*cos((phase+0.17)*4.0),22.0);
        float grain=0.72+0.28*sin(p.x*0.76+sin(p.y*0.3))*sin(p.y*0.6+sin(p.x*0.45));
        float fall=exp(-r/22.0)*(1.0-smoothstep(42.0,58.0,r));
        vec3 arms=(vec3(0.56,0.70,0.88)*arm*0.64+vec3(0.84,0.77,0.63)*0.08)*fall*grain;
        vec2 bar=mat2(0.883,-0.469,0.469,0.883)*p;
        float core=exp(-length(bar*vec2(0.19,0.43)));
        vec3 col=arms*(1.0-0.72*dust)+vec3(1.0,0.80,0.56)*core*0.48;
        gl_FragColor=vec4(col*uOpacity,1.0);
      }`,
    transparent:true, depthWrite:false, depthTest:false, side:THREE.DoubleSide, ...ADD,
  }));
  disc.rotation.x=-Math.PI/2; disc.renderOrder=13; disc.frustumCulled=false; galaxy.add(disc);
  for (let i = 0; i < N; i++) {
    const u = rnd(); let x, y, z, c, s, a;
    if (u < 0.17) { // bulge + bar
      const bx = gauss() * 5.2, bz = gauss() * 1.7, br = Math.hypot(bx, bz);
      x = bx * Math.cos(bar) - bz * Math.sin(bar); z = bx * Math.sin(bar) + bz * Math.cos(bar); y = gauss() * 1.3 * Math.exp(-br / 9);
      c = [1.0, 0.80 + rnd() * 0.08, 0.56 + rnd() * 0.1]; s = 0.23; a = 0.045;
    } else if (u < 0.80) { // spiral arms
      const j = i % arms, major = j % 2 === 0;
      let r = r0 * 0.8 + -Math.log(1 - rnd() * 0.985) * 11; if (r > 55) r = 55 * rnd() + 5;
      const spread = (major ? 0.15 : 0.20) + 0.10 * rnd() * rnd();
      const th = armAt(r, j) + gauss() * spread;
      const rr = r + gauss() * 0.7;
      x = rr * Math.cos(th); z = rr * Math.sin(th); y = gauss() * 0.22;
      const t = rnd(); c = t < 0.55 ? [0.72, 0.82, 1.0] : t < 0.88 ? [0.96, 0.95, 0.98] : [1.0, 0.85, 0.66];
      s = 0.21; a = major ? 0.16 : 0.055;
      if (rnd() < 0.018) { c = [0.90, 0.54, 0.61]; s = 0.32; a = 0.24; } // HII knots
    } else { // smooth disc
      const r = -Math.log(1 - rnd() * 0.99) * 12, th = rnd() * Math.PI * 2;
      x = r * Math.cos(th); z = r * Math.sin(th); y = gauss() * 0.5;
      c = [0.95, 0.9, 0.82]; s = 0.2; a = 0.045;
    }
    pos.set([x, y, z], i * 3); col.set(c, i * 3); size[i] = s; al[i] = a;
  }
  galaxy.add(makePoints(pos, col, size, al, pm({ minPx: 0.8, maxPx: 5, fall: 1.0, profile: 3.0 }), 14));
  // dust lanes (subtractive), hugging the inner edge of each arm
  const ND = Math.round(28000 * Q);
  const dp = new Float32Array(ND * 3), dc = new Float32Array(ND * 3), ds = new Float32Array(ND), da = new Float32Array(ND);
  for (let i = 0; i < ND; i++) {
    const j = i % arms; const r = 3 + rnd() * 38; const th = armAt(r, j) - 0.2 + gauss() * 0.07;
    dp.set([r * Math.cos(th), gauss() * 0.12, r * Math.sin(th)], i * 3); dc.set([0.55, 0.6, 0.62], i * 3); ds[i] = 0.65; da[i] = 0.16;
  }
  galaxy.add(makePoints(dp, dc, ds, da, pm({ minPx: 1.4, maxPx: 12, fall: 1.0, profile: 2.0, blend: SUB }), 15));
  // core glow
  galaxy.add(makePoints(new Float32Array([0, 0, 0]), new Float32Array([1.0, 0.78, 0.52]), new Float32Array([20]), new Float32Array([0.10]), pm({ minPx: 2, maxPx: 700, fall: 1.5, profile: 6.0 }), 16));
})();
const LGalaxy = layer(galaxy, GC_W, KLY, galQ);

// --- neighboring galaxies: an illustrative field bridging the disc and web ---
// Light-year distances are real units; these positions are an art-directed
// distribution, not a catalogue of named galaxies.
const neighbors = (() => {
  const N=Math.round(420*Math.max(Q,0.6));
  const pos=new Float32Array(N*3),col=new Float32Array(N*3),size=new Float32Array(N),al=new Float32Array(N),shape=new Float32Array(N*2);
  const random=mulberry32(90107), normal=()=>Math.sqrt(-2*Math.log(Math.max(random(),1e-8)))*Math.cos(random()*Math.PI*2);
  for(let i=0;i<N;i++){
    const radius=i<12 ? 0.6+random()*3.8 : 4*Math.pow(24,random());
    V3(normal(),normal()*0.7,normal()).normalize().multiplyScalar(radius).toArray(pos,i*3);
    const cool=random()<0.44; col.set(cool?[0.65,0.79,1.0]:[1.0,0.82,0.60],i*3);
    size[i]=0.07+random()*0.15; al[i]=2.0+random()*1.0;
    shape.set([0.28+random()*0.64,random()*Math.PI*2],i*2);
  }
  const mat=pm({minPx:2.8,maxPx:100,fall:0.25});
  mat.vertexShader=mat.vertexShader.replace('attribute float size;','attribute vec2 shape; varying vec2 vShape; attribute float size;').replace('vCol = acol;','vShape=shape; vCol = acol;');
  mat.fragmentShader=`uniform float uOpacity; varying vec3 vCol; varying float vA; varying vec2 vShape;
    void main(){
      vec2 p=gl_PointCoord*2.0-1.0;
      float c=cos(vShape.y),s=sin(vShape.y); p=mat2(c,s,-s,c)*p; p.y/=vShape.x;
      float r=length(p); if(r>1.0)discard;
      float spiral=0.5+0.5*cos(atan(p.y,p.x)*2.0-5.0*log(max(r,0.035)));
      float light=exp(-r*5.0)*(0.45+0.55*spiral)+exp(-r*r*90.0)*0.7;
      gl_FragColor=vec4(vCol*light*(1.0-smoothstep(0.7,1.0,r))*vA*uOpacity,1.0);
    }`;
  const points=makePoints(pos,col,size,al,mat,16);
  points.geometry.setAttribute('shape',new THREE.BufferAttribute(shape,2));
  return points;
})();
const LNeighbors=layer(neighbors,GC_W,LY*1e6,galQ);

await new Promise(resolve => setTimeout(resolve, 0));
// --- cosmic web (unit 1e24 m ≈ 106 million ly; origin = us) ---
const web = new THREE.Group();
(() => {
  const nodes = [], spacing = r => Math.max(3.2, 0.24 * r);
  const NC = Math.round(340 * Math.max(Q, 0.6)), NO = Math.round(1200 * Math.max(Q, 0.6));
  nodes.push(V3(0.25, 0.05, -0.15));
  for (let i = 0; i < NC; i++) nodes.push(V3(gauss(), gauss(), gauss()).normalize().multiplyScalar(26 * Math.cbrt(rnd())));
  for (let i = 0; i < NO; i++) nodes.push(V3(gauss(), gauss(), gauss()).normalize().multiplyScalar(26 * Math.pow(440 / 26, rnd())));
  const NN = nodes.length, edges = [];
  const seen = new Set();
  for (let i = 0; i < NN; i++) {
    const best = [];
    for (let j = 0; j < NN; j++) if (j !== i) { const d = nodes[i].distanceToSquared(nodes[j]); if (best.length < 4) { best.push([d, j]); best.sort((a, b) => a[0] - b[0]); } else if (d < best[3][0]) { best[3] = [d, j]; best.sort((a, b) => a[0] - b[0]); } }
    const lim = 2.4 * spacing(nodes[i].length());
    for (const [d, j] of best.slice(0, 3 + (rnd() < 0.3 ? 1 : 0))) { const key = i < j ? i + ':' + j : j + ':' + i; if (!seen.has(key) && Math.sqrt(d) < lim) { seen.add(key); edges.push([i, j]); } }
  }
  const pal = [[0.88, 0.78, 0.61], [0.56, 0.72, 0.94], [0.83, 0.88, 0.94], [0.60, 0.70, 0.82]];
  const P = [], C = [], S = [], A = [];
  const mistP=[],mistC=[],mistS=[],mistA=[];
  const push = (v, s, a) => { P.push(v.x, v.y, v.z); C.push(...pal[Math.floor(rnd() * rnd() * 4)]); S.push(s); A.push(a); };
  const dens = 18 * Q;
  for (const [i, j] of edges) {
    const a = nodes[i], b = nodes[j], len = a.distanceTo(b), sp = spacing((a.length() + b.length()) / 2);
    const cnt = Math.max(4, Math.round(len / sp * dens));
    const dir = b.clone().sub(a).normalize(), p1 = new THREE.Vector3().crossVectors(dir, V3(0.3, 1, 0.1)).normalize(), p2 = new THREE.Vector3().crossVectors(dir, p1);
    for (let k = 0; k < cnt; k++) {
      const u = rnd(), w = 0.045 * len * (0.55 + 0.9 * Math.abs(u - 0.5));
      const v = a.clone().lerp(b, u).addScaledVector(p1, gauss() * w).addScaledVector(p2, gauss() * w);
      push(v, sp * 0.033, 0.16);
      if(k%3===0){ mistP.push(v.x,v.y,v.z); mistC.push(0.29,0.43,0.62); mistS.push(sp*0.7); mistA.push(0.022); }
    }
  }
  for (const nd of nodes) { // clusters at the knots
    const sp = spacing(nd.length()), cnt = Math.round((7 + rnd() * 15) * Q);
    for (let k = 0; k < cnt; k++) push(nd.clone().add(V3(gauss(), gauss(), gauss()).multiplyScalar(sp * 0.065)), sp * 0.045, 0.25);
  }
  web.add(makePoints(new Float32Array(mistP),new Float32Array(mistC),new Float32Array(mistS),new Float32Array(mistA),pm({minPx:1,maxPx:90,fall:1,profile:4}),16));
  web.add(makePoints(new Float32Array(P), new Float32Array(C), new Float32Array(S), new Float32Array(A), pm({ minPx: 0.8, maxPx: 5, fall: 1.0, profile: 3.0 }), 17));
})();
const LWeb = layer(web, V3(0, 0, 0), WEB_U);

// --- softly bounded cosmic domains: an illustration of a speculative multiverse ---
const NOISE = `
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }`;
function universeMat(instanced) {
  return new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: `${NOISE}
      ${instanced ? 'attribute float hue; attribute float seed; attribute float ialpha;' : 'const float hue = 0.7; const float seed = 3.0; const float ialpha = 1.0;'}
      varying float vIA;
      varying vec3 vN, vV, vObj; varying float vHue, vSeed;
      void main() {
        mat4 m = modelViewMatrix ${instanced ? '* instanceMatrix' : ''};
        // Uneven, slightly elongated volumes; no hard circular shell.
        vec3 p = position ${instanced ? '* (0.83 + 0.30 * vnoise(position * 2.7 + seed)) * vec3(1.0, 0.86 + hue * 0.22, 1.0)' : ''};
        vec4 mv = m * vec4(p, 1.0);
        vN = normalize(mat3(m) * normal); vV = normalize(-mv.xyz);
        vObj = position; vHue = hue; vSeed = seed; vIA = ialpha;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `${NOISE}
      uniform float uOpacity, uTime; varying vec3 vN, vV, vObj; varying float vHue, vSeed, vIA;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        vec3 p = vObj * 3.8 + vSeed * 7.1;
        float cloud = fbm(p + uTime * 0.009);
        float structure = fbm(p * 2.8 + cloud * 1.7);
        float fine = vnoise(p * 19.0);
        // Light comes from within: filaments and small knots in a diffuse volume.
        float filaments = pow(max(0.0, 1.0 - abs(structure - 0.48) * 5.0), 7.0);
        float density = smoothstep(0.28, 0.68, cloud);
        float knots = pow(smoothstep(0.62, 0.92, fine), 3.0) * filaments;
        float veil = smoothstep(0.05, 0.68, facing) * smoothstep(0.23, 0.52, cloud);
        vec3 dust = mix(vec3(0.27, 0.40, 0.54), vec3(0.55, 0.44, 0.32), vHue);
        vec3 light = dust * (0.07 + density * 0.22 + filaments * 0.48)
                   + vec3(0.88, 0.87, 0.81) * knots * 1.2;
        gl_FragColor = vec4(light * veil * uOpacity * vIA, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, ...ADD,
  });
}
const ourUniverse = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), universeMat(false));
ourUniverse.renderOrder = 18; ourUniverse.frustumCulled = false;
const LOurs = layer(ourUniverse, V3(0, 0, 0), R_UNI);
const NUNIVERSES = MOBILE ? 30 : 50;
const domains = new THREE.InstancedMesh(new THREE.SphereGeometry(1, MOBILE ? 32 : 48, MOBILE ? 24 : 32), universeMat(true), NUNIVERSES);
domains.renderOrder = 19; domains.frustumCulled = false;
const universeData = [];
{
  const hue = new Float32Array(NUNIVERSES), seed = new Float32Array(NUNIVERSES);
  const e1 = right0, e2 = up0;
  for (let i = 0; i < NUNIVERSES; i++) {
    let p, r, ok = false, tries = 0;
    while (!ok && tries++ < 200) {
      r = 0.9 * Math.pow(10, Math.pow(rnd(), 1.6) * 1.15);
      const rad2 = 14 + 185 * Math.pow(rnd(), 0.75), th = rnd() * Math.PI * 2;
      p = e1.clone().multiplyScalar(Math.cos(th) * rad2).addScaledVector(e2, Math.sin(th) * rad2 * 0.8).addScaledVector(n, -8 - rnd() * 70);
      ok = p.clone().addScaledVector(n, -p.dot(n)).length() > r * 1.3 + 9 && universeData.every(b => b.p.distanceTo(p) > (b.r + r) * 1.05);
    }
    universeData.push({ p, r, ph: rnd() * 6.28 }); hue[i] = rnd(); seed[i] = rnd() * 10;
  }
  domains.geometry.setAttribute('hue', new THREE.InstancedBufferAttribute(hue, 1));
  domains.geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 1));
  domains.geometry.setAttribute('ialpha', new THREE.InstancedBufferAttribute(new Float32Array(NUNIVERSES), 1));
  universeData.forEach(b => b.stagger = rnd());
}
const LDomains = layer(domains, V3(0, 0, 0), BUB_U);

// ---------- frame ----------
const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), ONE = V3(1, 1, 1);
const FOCUS = n.clone().multiplyScalar(R_EARTH);
function place(l, C, D) {
  l.obj.position.set((l.origin.x - C.x) / D, (l.origin.y - C.y) / D, (l.origin.z - C.z) / D);
  l.obj.scale.setScalar(l.unit / D);
}
function setVis(obj, op, matsOrUniform) {
  obj.visible = op > 0.002;
  for (const m of matsOrUniform) if (m.uniforms && m.uniforms.uOpacity) m.uniforms.uOpacity.value = op;
}
const matsOf = o => { const out = []; o.traverse(c => { if (c.material) out.push(c.material); }); return out; };
const M = { sky: matsOf(sky), oort: matsOf(oort), local: matsOf(local), galaxy: matsOf(galaxy), neighbors:matsOf(neighbors), web: matsOf(web), solar: matsOf(solar) };

function render3D(t, L, draw = true) {
  const nightOpacity=nightCity?.update(L,{...VIS,pixelRatio:renderer.getPixelRatio()});
  const D = Math.pow(10, L);
  // gentle orbit as we leave the solar system, to reveal depth (camera stays aimed at us)
  const yaw = 0.55 * sstep(15, 29, L) + 0.07 * sstep(25, 28, L);
  // A small arc reveals the sphere while the visitor's location stays fixed.
  const earthArc = rad(13) * win(L, nightCity?.endAltitude || 5.85, 7.12, 8.1, 9.0);
  const pitch = earthArc - 0.18 * sstep(18, 24, L);
  const tilt = G3D.ok ? rad(50) * (1 - sstep(3.45, 4.55, L)) : 0; // photoreal city: oblique view that settles to straight down
  tmpQ.setFromAxisAngle(V3(0, 1, 0), yaw).multiply(new THREE.Quaternion().setFromAxisAngle(right0, pitch - tilt));
  const dir = n.clone().applyQuaternion(tmpQ), up = up0.clone().applyQuaternion(tmpQ);
  const C = FOCUS.clone().addScaledVector(dir, D);
  camera.up.copy(up); camera.lookAt(dir.clone().negate());
  for (const m of allPointMats) { m.uniforms.uPPU.value = PPU; m.uniforms.uPR.value = renderer.getPixelRatio(); }

  // Earth
  place(LEarth, C, D); earthG.visible = L < 11.2;
  earthUniforms.uSun.value.copy(sunDir).applyQuaternion(earthQinv);
  // Keep the city handoff dark, then reveal the original sunlit Earth.
  // Altitude also reverses the transition naturally on the return.
  earthUniforms.uNightPreview.value = nightCity ? 1 - sstep(nightCity.endAltitude, 7.15, L) : 0;
  earthUniforms.uCamObj.value.copy(C).divideScalar(R_EARTH).applyQuaternion(earthQinv);
  earthUniforms.uCloud.value = sstep(6.05, 6.85, L) * 0.9;
  earthUniforms.uHaze.value = win(L, 5.25, 6.25, 6.6, 7.15) * 0.10;
  earthUniforms.uRim.value = sstep(5.6, 6.8, L);
  atmo.material.uniforms.uOpacity.value = sstep(5.5, 6.5, L); atmo.visible = L > 5.45;
  const visMax = 2 * D * Math.tan(rad(VIS.fov / 2)) * Math.max(VIS.aspect, 1);
  const mos = G3D.ok ? sstep(4.25, 4.62, L) : 1;
  if (G3D.tiles) {
    G3D.tiles.group.visible = G3D.ok && mos < 0.999;
    const fade = 1 - mos, tr = fade < 0.999;
    if (G3D.fade !== fade) { G3D.fade = fade; for (const mt of G3D.mats) { mt.opacity = fade; if (mt.transparent !== tr) { mt.transparent = tr; mt.needsUpdate = true; } } }
    if (G3D.tiles.group.visible) {
      scene.updateMatrixWorld(); camera.updateMatrixWorld();
      G3D.tiles.setResolutionFromRenderer(camera, renderer); G3D.tiles.update();
    }
  }
  for (const p of patches) {
    const r = p.widthM / visMax, op = sstep(1.18, 1.75, r); // mosaic stays underneath the photoreal tiles (they sit above it in depth), so gaps while streaming show imagery, not void
    p.mesh.material.uniforms.uOpacity.value = op; p.mesh.visible = !nightCity && op > 0.002 && !!p.mesh.material.uniforms.map.value;
  }
  // Moon + orbit
  place(LMoon, C, D); moon.visible = L > 7.3 && L < 12; moonDot.material.uniforms.uOpacity.value = win(L, 8.3, 8.9, 10.6, 11.4) * 0.9;
  place(LMoonOrbit, C, D); setVis(moonOrbit, win(L, 8.1, 8.8, 9.9, 10.7) * 0.5, [moonOrbit.material]);
  // Solar system
  place(LSolar, C, D); solar.visible = L > 10.0 && L < 18.5;
  const solarOp = win(L, 10.3, 11.2, 14.0, 15.2);
  orbitMat.uniforms.uOpacity.value = solarOp * 0.42;
  for (const m of M.solar) if (m !== orbitMat && m.uniforms.uOpacity && !sunGlow.children.some(c => c.material === m)) m.uniforms.uOpacity.value = solarOp;
  for (const c of sunGlow.children) c.material.uniforms.uOpacity.value = win(L, 10.4, 11.2, 16.4, 17.8);
  place(LOort, C, D); setVis(oort, win(L, 13.6, 14.6, 16.6, 17.6) * 0.9, M.oort);
  // Sky stars give way to real 3-D stars as we leave
  sky.visible = L < 17.5; for (const m of M.sky) m.uniforms.uOpacity.value = sstep(6.6, 8.8, L) * (1 - sstep(15.2, 17.4, L));
  place(LLocal, C, D); setVis(local, win(L, 14.4, 15.6, 19.2, 20.4), M.local);
  const cosmic=Core.cosmicVisibility(L);
  place(LGalaxy, C, D); setVis(galaxy, cosmic.galaxy, M.galaxy);
  place(LNeighbors,C,D); setVis(neighbors,cosmic.neighbors,M.neighbors);
  place(LWeb, C, D); setVis(web, cosmic.web, M.web);
  place(LOurs, C, D);
  const oursOp = sstep(26.4, 27.3, L);
  ourUniverse.visible = oursOp > 0.002; ourUniverse.material.uniforms.uOpacity.value = oursOp * (0.75 + 0.25 * sstep(27.4, 28.2, L));
  ourUniverse.material.uniforms.uTime.value = t;
  // Speculative domains drift slowly; the final hold freezes this scene time.
  place(LDomains, C, D);
  const bOp = sstep(27.6, 28.7, L); domains.visible = bOp > 0.002;
  domains.material.uniforms.uOpacity.value = bOp; domains.material.uniforms.uTime.value = t;
  const ia = domains.geometry.getAttribute('ialpha');
  if (domains.visible) universeData.forEach((b, i) => {
    tmpV.copy(b.p).addScaledVector(up0, Math.sin(t * 0.07 + b.ph) * 1.2).addScaledVector(right0, Math.cos(t * 0.05 + b.ph) * 1.2);
    const s = b.r;
    tmpM.compose(tmpV, tmpQ.identity(), tmpV.clone().set(s, s, s)); domains.setMatrixAt(i, tmpM);
    // angular size as seen from the camera: big/near domains stay faint so the frame never crowds
    const dist = tmpV.clone().multiplyScalar(BUB_U).sub(C).length() / BUB_U, ang = s / Math.max(dist, 1e-6);
    ia.array[i] = (1 - sstep(0.09, 0.26, ang)) * sstep(27.7 + b.stagger * 0.9, 28.3 + b.stagger * 0.9, L);
  }); domains.instanceMatrix.needsUpdate = true; ia.needsUpdate = true;
  bloom.strength = lerp(0.1, 0.62, sstep(6.8, 11, L)) * (1 - 0.35 * win(L, 19.5, 20.5, 21.8, 22.5)) * (1 - 0.3 * sstep(23, 25, L));
  if (draw && (!nightCity || nightOpacity < 1)) composer.render();
}

await new Promise(resolve => setTimeout(resolve, 0));
// ---------- overlays ----------
const $ = s => document.querySelector(s);
const el = { copy: $('#copy'), problem: $('#problem'), pin: $('#pin'), pinB: $('#pin b'), pinlabel: $('#pinlabel'), intro: $('#intro'), field: $('#field'), go: $('#go'), back: $('#back'), again: $('#again'), stay: $('#stay'), restart: $('#restart'), ending: $('#ending'), endingLine: $('#ending-line'),
  pow: $('#scale .pow'), across: $('#scale .across'), place: $('#scale .place'), tl: $('#tl'), fill: $('#tl .fill'), head: $('#tl .head'), lab: $('#tl .lab'), note: $('#tl .note'), ticks: $('#tl .ticks'), loading: $('#loading'), scrim: $('#scrim'), crisis: $('#crisis'),
  brand: $('#brand'), skip: $('#skip'), pause: $('#pause'), sound: $('#sound'), stageStatus: $('#stage-status'), endSummary: $('#end-summary'), locSearch: $('#locsearch'), locStatus: $('#locstatus'), prep: $('#prep'), vignette: $('#vignette'), lift: $('#lift'), scaleBox: $('#scale'), stepLoc: $('#steploc'), locSummary: $('#location-summary'), locEdit: $('#locedit'), locCancel: $('#loccancel'), locInput: $('#locinput'), locGeo: $('#locgeo'), attrib: $('#attrib'), attribText: $('#attrib .txt') };
function buildTicks() { el.ticks.innerHTML = ''; TICKS.forEach(tk => { const d = document.createElement('div'); d.className = 'tick'; d.style.left = (tickFrac(tk[0]) * 100) + '%'; el.ticks.appendChild(d); }); }
buildTicks();
el.locSummary.textContent = LOC.src === 'default' ? '' : LOC.src === 'ip' ? 'Looks like you’re near' : LOC.short === 'Right here' ? 'Starting from' : 'Starting near';
el.locSummary.hidden = LOC.src === 'default';
el.locEdit.textContent = LOC.src === 'default' ? 'Choose a starting place' : LOC.short === 'Right here' ? 'your chosen location' : LOC.short;
el.locEdit.setAttribute('aria-label', LOC.src === 'default' ? 'Choose a starting place' : `Change location, currently ${LOC.short === 'Right here' ? 'your chosen location' : `near ${LOC.short}`}`);
el.locEdit.disabled = false;
let lines = [...COPY_DEFAULT], homeLines = [...HOME_DEFAULT], gentle = false, problemText = DEFAULT_PROBLEM, provider = 'static';
let copySpans = [];
const typo = s => String(s).replace(/(^|[\s(\[])'/g, '$1\u2018').replace(/'/g, '\u2019').replace(/(^|[\s(\[])"/g, '$1\u201C').replace(/"/g, '\u201D').replace(/\.\.\./g, '\u2026').replace(/ -- | - /g, ' \u2014 ');
const esc = s => typo(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const homeHTML = () => { const [a, b] = homeLines; return esc(a).replace(/\n/g, '<br>') + `<small>${esc(b)}</small>`; };
function buildCopy() {
  el.copy.innerHTML = '';
  el.endingLine.innerHTML = homeHTML();
  copySpans = lines.map(esc).map(h => { const s = document.createElement('span'); s.innerHTML = `<span class="card">${h}</span>`; el.copy.appendChild(s); return s; });
}
function show(node, visible, display = 'block') {
  node.hidden = !visible;
  node.inert = !visible;
  node.style.display = visible ? display : 'none';
}
let announcement = '';
const supportAnnouncement = 'Support is available below the experience controls. You don’t have to carry this alone.';
function announce(text) {
  if (text && text !== announcement) { announcement = text; el.stageStatus.textContent = text; }
}
function updateSupport() {
  const wasHidden = el.crisis.hidden;
  show(el.crisis, gentle);
  document.body.classList.toggle('support', gentle);
  if (gentle && wasHidden && !CAPTURE && FIXED_T == null) announce(supportAnnouncement);
}
function applyLines(res = {}) {
  const resolved = Core.resolveCopy(problemText, CTX, res, gentle);
  gentle = resolved.crisis; SEVERITY = resolved.severity;
  SLOW = SEVERITY === 'heavy' ? 0.8 : 0;
  lines = resolved.lines; homeLines = resolved.home;
  const ts = !gentle && CTX.when ? CTX.when : null;
  TICKS[0] = ts ? [Math.log10(ts.seconds), CTX.thing || 'Today', ts.label] : [Math.log10(86400), 'Today', ''];
  TMIN = Math.min(5.0, TICKS[0][0] - 0.3); buildTicks(); lastLabelIdx = -1;
  provider = resolved.provider; buildCopy(); SCHED = buildSchedule(lines, homeLines);
  updateSupport();
}
function setProblem(txt) {
  problemText = (txt || '').trim().slice(0, 120);
  el.problem.textContent = ''; el.lift.textContent = typo(problemText);
  applyLines();
}
const fade = (t, a, b, f = 0.9) => Math.min(sstep(a, a + f, t), 1 - sstep(b - f, b, t));
let lastLabelIdx = -1, preparing = false, PREP_AT = null;
// ---------- entry → breathe; location picker is optional unless detection failed ----------
const INTAKE_T = 10.0;          // seconds of scripted intake before the zoom in recordings
let uiStep = 'ask', lingering = false; // ask | loc | prep | run | home
let startAfterLocation = false;
function setStep(next) {
  uiStep = next;
  if (next !== 'home') lingering = false;
  show(el.intro, next === 'ask');
  show(el.stepLoc, next === 'loc');
  el.stepLoc.classList.toggle('on', next === 'loc');
  if (next === 'ask') { announcement = ''; el.stageStatus.textContent = ''; el.field.focus({ preventScroll: true }); if (gentle) announce(supportAnnouncement); }
  if (next === 'loc') el.locInput.focus({ preventScroll: true });
  if (next === 'prep') { show(el.back, true); el.back.focus({ preventScroll: true }); announce(`${gentle ? supportAnnouncement + ' ' : ''}Preparing the view. Return is available at any time.`); }
  if (next === 'run') { show(el.pause, true); el.pause.focus({ preventScroll: true }); }
  if (next === 'home') {
    announcement = ''; el.stageStatus.textContent = '';
    el.endSummary.textContent = `Back near ${LOC.short}. ${homeLines.join(' ')} Stay here or begin again.`;
    el.endSummary.focus({ preventScroll: true });
  }
}
let SCRIPT = { problem: '', needsWhen: false, chip: 'month' };
const win4 = (t, a, b, c, d) => Math.min(sstep(a, b, t), 1 - sstep(c, d, t));
function intakeView(t) {
  if (CAPTURE || FIXED_T != null) { // deterministic recording script (times in seconds before the zoom starts)
    if (t >= 0) return { ask: 0, loc: 0, when: 0, prep: 1 - sstep(0, 0.6, t), typed: null, pt: 99 };
    const T = t + INTAKE_T, n = SCRIPT.problem.length;
    const typed = T < 1.2 ? '' : SCRIPT.problem.slice(0, Math.round(n * clamp((T - 1.2) / 2.6, 0, 1)));
    const press = T > 7.9 && T < 8.25 ? 'go' : null;
    return { ask: 1 - sstep(8.3, 8.8, T), loc: 0, when: 0,
      prep: sstep(8.8, 9.4, T), typed: T < 8.8 ? typed : null, press, pt: T - 8.8 };
  }
  const on = x => uiStep === x ? 1 : 0;
  return { ask: on('ask'), loc: on('loc'), when: on('when'), prep: uiStep === 'prep' && t < 0 ? 1 : (t >= 0 && t < 0.6 ? 1 - sstep(0, 0.6, t) : 0), typed: null,
    pt: t >= 0 ? 99 : uiStep === 'prep' && PREP_AT != null ? (performance.now() - PREP_AT) / 1000 : -1 };
}
function setStepOp(node, o) { show(node, o > 0.001); node.style.opacity = o; node.classList.toggle('on', o > 0.5); }

function renderUI(t, L, tb) {
  const started = t >= 0;
  const home = tb != null;
  const landing = Core.landingState(t, tb, returnDuration());
  const D = Math.pow(10, L), across = 2 * D * Math.tan(rad(VIS.fov / 2)) * Math.max(VIS.aspect, 1);
  el.pow.innerHTML = `10<sup>${Math.floor(Math.log10(across))}</sup> m`;
  el.across.textContent = fmtAcross(across);
  el.place.textContent = PLACES.find(p => L < p[0])[1];
  el.scrim.style.opacity = 1 - 0.5 * sstep(5, 8, L);
  el.vignette.style.opacity = sstep(5.6, 7.2, L); // no edge shading over the city; a soft frame only once we're in space
  document.body.style.setProperty('--scrim', (1 - 0.55 * sstep(6.2, 7.6, L)).toFixed(3));
  document.body.style.setProperty('--glow', (1 - 0.9 * sstep(6.0, 7.4, L)).toFixed(3)); // panel glow fades out over dark space
  const iv = intakeView(t);
  const earthAt = SCHED.holds[2][0];
  const quietEarth = !gentle && tb == null && started ? win4(t, earthAt - 0.8, earthAt, earthAt + EARTH_QUIET, earthAt + EARTH_QUIET + 0.8) : 0;
  const universeAt=SCHED.holds[6][0];
  const quietUniverse=!gentle && tb == null && started ? win4(t,universeAt-0.8,universeAt,universeAt+STAGES[6].quiet,universeAt+STAGES[6].quiet+0.8) : 0;
  const quietHome = home ? 1 - sstep(4.6, 6.6, L) : 0;
  const quietView=Math.max(quietEarth,quietUniverse,quietHome);
  setStepOp(el.intro, iv.ask); show(el.brand, iv.ask > 0 || iv.loc > 0);
  el.intro.style.pointerEvents = iv.ask > 0.5 && !started ? '' : 'none';
  setStepOp(el.stepLoc, iv.loc);
  show(el.prep, iv.prep > 0.001); el.prep.style.opacity = iv.prep;
  if (iv.typed != null) { el.field.value = iv.typed; el.field.classList.toggle('typing', true); }
  el.go.disabled = !el.field.value.trim(); el.go.classList.toggle('press', iv.press === 'go');
  { // the visitor's own words: rise out of the field, then shrink into the pin as the zoom begins
    const e3o = x => 1 - Math.pow(1 - x, 3), e3io = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    const a = iv.pt < 0 ? 0 : e3o(clamp(iv.pt / LIFT_IN, 0, 1)), sh = started ? e3io(clamp(t / SHRINK, 0, 1)) : 0;
    const op = (!problemText ? 0 : 1) * (iv.pt < 0 ? 0 : sstep(0, 0.35, iv.pt)) * (1 - sstep(0.72, 1, sh)) * (tb != null ? 0 : 1) * (t > SHRINK + 0.1 ? 0 : 1);
    const y = lerp(lerp(MOBILE ? 40 : 44, MOBILE ? -58 : -72, a), 0, sh), sc = lerp(0.62, 1, a) * lerp(1, 0.012, sh); // linear size + eased time: reads as one steady shrink over the full 1.5 s
    el.lift.style.opacity = op.toFixed(3); el.lift.style.display = op > 0.001 ? 'block' : 'none';
    el.lift.style.transform = `translate(-50%, -50%) translateY(${y.toFixed(1)}px) scale(${sc.toFixed(4)})`;
    el.lift.style.setProperty('--backing', (1 - sstep(0.35, 0.8, sh)).toFixed(3));
  }
  // The words leave the screen once they reach the point. The point stays.
  const pulse = landing.arrived || L > 5 ? 0 : (((t * 0.42) % 1) + 1) % 1;
  el.pinB.style.transform = `scale(${0.6 + pulse * 0.9})`;
  el.pinB.style.opacity = landing.arrived || L > 5 ? 0 : (1 - pulse) * 0.45;
  const pl = PINLABELS.find(p => L < p[0])[1];
  const hud = started ? 1 : iv.prep; // intake screens stay clean: no pin, scale or timeline until we breathe
  el.pin.style.opacity = gentle && landing.arrived ? 0 : hud; el.scaleBox.style.opacity = started ? 1 - quietView : 0;
  el.pinlabel.textContent = pl; el.pinlabel.style.opacity = pl && !(gentle && landing.arrived) ? hud : 0;
  // copy, timed to the schedule (each line lands on its stage)
  copySpans.forEach((s, i) => {
    const w = SCHED.lines[i];
    let o = lines[i] ? fade(t, w.start, home ? Math.min(w.end, tb + 0.9) : w.end) : 0;
    if (!started) o = 0;
    s.hidden = o < 0.001; s.style.opacity = o; s.style.transform = `translateY(${(1 - o) * 6}px)`;
  });
  show(el.back, (uiStep === 'prep' || started) && !home);
  show(el.pause, started && uiStep !== 'home' && !landing.complete);
  const endingOpacity = lingering ? 0 : uiStep === 'home' ? 1 : landing.caption;
  show(el.ending, endingOpacity > 0.001);
  el.ending.style.opacity = endingOpacity;
  el.ending.inert = !landing.complete && uiStep !== 'home';
  document.body.classList.toggle('landed', landing.arrived || uiStep === 'home');
  show(el.restart, lingering);
  updateSupport();
  if (started && !home) {
    const active = SCHED.lines.findIndex((w, i) => lines[i] && t >= w.start && t < w.end);
    if (active >= 0) announce(`${gentle && active === 0 ? supportAnnouncement + ' ' : ''}${PLACES.find(p => STAGES[active].a < p[0])[1]}. ${lines[active]}`);
  }
  // Google attribution whenever photoreal tiles are on screen
  const g3dOn = G3D.ok && G3D.tiles && G3D.tiles.group.visible;
  el.attrib.style.display = g3dOn ? '' : 'none';
  if (g3dOn) { const a = G3D.tiles.getAttributions().filter(x => x.type === 'string').map(x => x.value).join('; '); if (a !== G3D.credits) { G3D.credits = a; el.attribText.textContent = a; } }
  // timeline
  const s = stageOf(L), f = fracOf(s);
  el.tl.style.opacity = gentle ? 0 : started ? 1 - quietView : 0.55 * iv.prep;
  el.fill.style.width = (f * 100) + '%'; el.head.style.left = (f * 100) + '%';
  const idx = Math.min(5, Math.round(s));
  const near = 1 - Math.min(1, Math.abs(s - idx) * 2.2);
  const tk = TICKS[idx];
  if (idx !== lastLabelIdx) { el.lab.innerHTML = idx === 0 ? (tk[2] ? `${esc(tk[1])}: <em>${esc(tk[2])}</em>` : esc(tk[1])) : `${tk[1]} <em>· ${esc(tk[2])}</em>`; lastLabelIdx = idx; }
  const lx = clamp(tickFrac(tk[0]), MOBILE ? 0.22 : 0.1, MOBILE ? 0.78 : 0.9);
  { const tw = el.tl.clientWidth, lw = el.lab.offsetWidth, px = clamp(lx * tw, lw / 2 - 4, tw - lw / 2 + 4); el.lab.style.left = px + 'px'; } el.lab.style.opacity = 1;
  const dur = fmtDuration(s);
  el.note.textContent = idx === 1 && near > 0.5 ? `${dur} · men / women · ${LIFE_SRC}` : dur;
  { const tw = el.tl.clientWidth, nw = el.note.offsetWidth; el.note.style.left = clamp(f * tw, nw / 2 - 4, tw - nw / 2 + 4) + 'px'; }
}

// ---------- audio: calm drone + narration, one graph for live playback and offline render ----------
function makeIR(ctx, secs = 5.5) {
  const len = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate), r = mulberry32(7);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
  return b;
}
function buildAudio(ctx, t0) {
  // Keep the entrance envelope independent of journey automation, including early Return.
  const entrance = ctx.createGain(); entrance.gain.value = 0; entrance.gain.setValueAtTime(0, t0); entrance.gain.linearRampToValueAtTime(1, t0 + 4);
  const master = ctx.createGain(); master.gain.value = 0.55;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
  master.connect(entrance).connect(comp).connect(ctx.destination);
  const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(master); // drone bus (ducked under the voice)
  const verb = ctx.createConvolver(); verb.buffer = makeIR(ctx); const wet = ctx.createGain(); wet.gain.value = 0.55; verb.connect(wet).connect(bus);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4; lp.frequency.value = 240; lp.frequency.setValueAtTime(240, t0);
  const dry = ctx.createGain(); dry.gain.value = 0.6; lp.connect(dry).connect(bus); lp.connect(verb);
  const voices = [[55, 0.30, 'sine'], [82.41, 0.16, 'sine'], [110, 0.13, 'triangle'], [164.81, 0.06, 'triangle'], [246.94, 0.028, 'sine'], [329.63, 0.016, 'sine']];
  voices.forEach(([f, g, type], i) => {
    for (const det of [-4, 4]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det + (i % 2 ? 2 : -2);
      const vg = ctx.createGain(); vg.gain.value = g * 0.5;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.03 + i * 0.017 + (det > 0 ? 0.006 : 0); const lg = ctx.createGain(); lg.gain.value = g * 0.22;
      lfo.connect(lg).connect(vg.gain); o.connect(vg).connect(lp); o.start(t0); lfo.start(t0);
    }
  });
  const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), nd = nb.getChannelData(0), r = mulberry32(11); let last = 0;
  for (let i = 0; i < nd.length; i++) { last = (last + 0.02 * (r() * 2 - 1)) / 1.02; nd[i] = last * 3.5; }
  const ns = ctx.createBufferSource(); ns.buffer = nb; ns.loop = true; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.6;
  const ng = ctx.createGain(); ng.gain.value = 0.05; ns.connect(bp).connect(ng).connect(verb); ns.start(t0);
  const sh = ctx.createGain(); sh.gain.value = 0; sh.gain.setValueAtTime(0, t0); sh.connect(verb);
  for (const f of [659.25, 987.77, 1318.5]) { const o = ctx.createOscillator(); o.frequency.value = f; const g = ctx.createGain(); g.gain.value = f > 1000 ? 0.25 : 0.5; const l = ctx.createOscillator(); l.frequency.value = 0.11 + f / 20000; const lg = ctx.createGain(); lg.gain.value = 0.35; l.connect(lg).connect(g.gain); o.connect(g).connect(sh); o.start(t0); l.start(t0); }
  // narration bus: straight to the compressor with a touch of room
  const voice = ctx.createGain(); voice.gain.value = 1.1; voice.connect(comp);
  const vSend = ctx.createGain(); vSend.gain.value = 0.10; voice.connect(vSend).connect(verb);
  return { lp, sh, master, entrance, bus, voice };
}
function scheduleOut(a, t0) {
  const end = SCHED.tEnd + 1.5;
  for (let i = 0; i <= 160; i++) {
    const time = end * i / 160, mix = Core.ambientState(time, SCHED.tEnd);
    a.lp.frequency.setValueAtTime(mix.frequency, Math.max(0, t0 + time));
    a.sh.gain.setValueAtTime(mix.shimmer, Math.max(0, t0 + time));
  }
}
function scheduleHome(a, at, returnAt = SCHED.tEnd + 1.5, duration = RET) {
  const params = [[a.lp.frequency,'frequency'], [a.sh.gain,'shimmer'], [a.master.gain,'gain']];
  params.forEach(([param]) => param.cancelScheduledValues(Math.max(0, at)));
  for (let i = 0; i <= 120; i++) {
    const elapsed = (duration + 2) * i / 120;
    const mix = Core.ambientState(returnAt + elapsed, SCHED.tEnd, returnAt, duration);
    params.forEach(([param,key]) => param.setValueAtTime(mix[key], Math.max(0, at + elapsed)));
  }
}
function playVoice(ctx, a, buf, at) { // duck the drone ~7 dB under each line
  if (!buf) return;
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(a.voice); src.start(at);
  a.bus.gain.setTargetAtTime(0.45, Math.max(0, at - 0.35), 0.18);
  a.bus.gain.setTargetAtTime(1.0, at + buf.duration + 0.25, 0.7);
}
function scheduleVoicesOut(ctx, a, t0) { SCHED.lines.forEach((w, i) => playVoice(ctx, a, voiceBufs[i], t0 + w.voice)); }
function scheduleVoiceHome(ctx, a, tbAbs) { playVoice(ctx, a, voiceBufs[9], tbAbs + RET - 0.4); }

// ---------- lines + narration (pluggable server; static fallback) ----------
let voiceBufs = [];
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
async function requestJSON(url, body, ms = 2000) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', signal: controller.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    const json = await r.json();
    if (!json || typeof json !== 'object') throw new Error('Invalid response');
    return json;
  } finally { clearTimeout(timer); }
}
const AI = !!CFG.AI; // without a server-side AI provider, nothing the visitor types leaves the browser
async function fetchLines(problem) {
  if (!AI || !problem || CTX.crisis || gentle || Core.topicFor(problem)) return Core.resolveCopy(problem, CTX, {}, gentle);
  try { return await requestJSON('api/lines', { problem, place: LOC.name, severity: CTX.severity }); }
  catch (e) { console.warn('Using authored captions:', e.message); return Core.resolveCopy(problem, CTX, {}, gentle); }
}
const NARRATION = false; // v2: no voice. TTS code kept server-side behind NARRATION=1, unused by the client.
async function fetchVoices(texts, ctx) {
  if (!NARRATION) return [];
  return Promise.all(texts.map(async txt => {
    if (!txt || P.has('novoice')) return null;
    try {
      const r = await withTimeout(fetch('api/tts?text=' + encodeURIComponent(txt) + (SEVERITY === 'heavy' ? '&slow=1' : '')), CAPTURE || FIXED_T != null ? 90000 : 20000); if (!r.ok) throw new Error('tts ' + r.status);
      return await ctx.decodeAudioData(await r.arrayBuffer());
    } catch (e) { console.warn('narration unavailable:', e.message); return null; }
  }));
}
// intake: severity, time horizon, whether to ask "when?" (server LLM, with a local fallback)
let CTX = { ...Core.localIntake(), when: null }, generation = 0;
async function fetchIntake(problem) {
  const local = Core.localIntake(problem);
  if (!AI || !problem || local.crisis || Core.topicFor(problem)) return local;
  try { return await requestJSON('api/intake', { problem }); }
  catch (e) { console.warn('Using local intake:', e.message); return local; }
}
function setIntake(ik = {}) {
  const local = Core.localIntake(problemText);
  CTX = { ...CTX, ...ik,
    crisis: !!(gentle || CTX.crisis || local.crisis || ik.crisis),
    severity: [CTX.severity, local.severity, ik.severity].includes('heavy') ? 'heavy' : ik.severity || local.severity,
    thing: ik.thing || 'Today', when: ik.horizon || null };
  applyLines();
}
const homeSpoken = () => homeLines.join(' ');
async function prepare(problem, ctx) {
  const ticket = generation;
  setProblem(problem);
  const response = await fetchLines(problemText);
  if (ticket !== generation) return null;
  applyLines(response);
  voiceBufs = await fetchVoices([...lines, homeSpoken()], ctx);
  SCHED = buildSchedule(lines, homeLines);
  return { t0: -INTAKE_T, tEnd: SCHED.tEnd, tb: SCHED.tEnd + 1.5, total: SCHED.tEnd + 1.5 + RET + 3.2 + SCHED.homeDur + 2.5, provider, voiced: voiceBufs.filter(Boolean).length, lines, home: homeLines,
    timescale: TICKS[0][2], thing: TICKS[0][1], severity: SEVERITY, when: CTX.when, needsWhen: !!CTX.needsWhen, life: `${TICKS[1][2]} (${LIFE_SRC})`, place: LOC.name, g3d: G3D.ok };
}
// offline render for the recording: base64 WAV covering [tStart, tEnd] of the sequence
window.__renderAudio = async (tStart, tEnd, tb) => {
  const sr = 44100, dur = tEnd - tStart, ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  const t0 = -tStart; const a = buildAudio(ctx, Math.max(0, t0 - INTAKE_T + 1.5)); scheduleOut(a, t0); scheduleVoicesOut(ctx, a, t0);
  if (tb != null) {
    const duration = Core.returnKeys(SCHED.out(tb), HOME_KEYS).at(-1)[0];
    scheduleHome(a, t0 + tb, tb, duration); scheduleVoiceHome(ctx, a, t0 + tb);
  }
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), N = L.length, out = new DataView(new ArrayBuffer(44 + N * 4));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + N * 4, true); w(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, N * 4, true);
  for (let i = 0; i < N; i++) { out.setInt16(44 + i * 4, clamp(L[i], -1, 1) * 32767, true); out.setInt16(46 + i * 4, clamp(R[i], -1, 1) * 32767, true); }
  const bytes = new Uint8Array(out.buffer); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// ---------- loading ----------
const hiRes = !MOBILE && maxTex >= 8192;
const small = MOBILE || maxTex < 4096;
// Live locations share one six-request queue. A 3×3 opening is refined in place,
// then 6×6 regional mosaics stream behind the journey, at the same geographic coverage.
async function mosaicTexture(p, coarse) {
  const plan=Perf.tilePlan(LOC.lat,LOC.lon,p.z,coarse), ts=256;
  const cv=document.createElement('canvas'); cv.width=cv.height=plan.n*ts;
  const g=cv.getContext('2d'); g.fillStyle='#1a1e24'; g.fillRect(0,0,cv.width,cv.height);
  const previous=p.mesh.material.uniforms.map.value;
  if(previous?.image)g.drawImage(previous.image,0,0,cv.width,cv.height);
  const texture=new THREE.CanvasTexture(cv);texture.colorSpace=THREE.NoColorSpace;texture.anisotropy=maxAniso;
  const level=coarse?1:2;
  const publish=()=>{
    if((p.level||0)>level)return;
    p.level=level;p.mesh.material.uniforms.map.value=texture;texture.needsUpdate=true;frameGate.invalidate();
  };
  let hits=0;
  await Promise.allSettled(plan.tiles.map(async tile=>{
    const im=await loadImage(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${plan.z}/${tile.y}/${tile.x}`);
    g.drawImage(im,tile.i*ts,tile.j*ts,ts,ts);hits++;publish();
  }));
  if(p.mesh.material.uniforms.map.value===texture)previous?.dispose();else texture.dispose();
  if(!hits)throw new Error('Map imagery unavailable');
  return hits===plan.tiles.length;
}
// The opening paints on a plain dark poster; the map itself is the first image.
const posterEl = document.getElementById('poster');
if (CAPTURE || FIXED_T != null) { document.body.classList.add('live'); posterEl.style.display = 'none'; }
const posterP = Promise.resolve();
const patchJobs=new Map();
function patchTex(p,coarse=false){
  if(!SAT)return Promise.reject(new Error('Satellite imagery is off'));
  const key=p.z+':'+(coarse?'coarse':'full');
  if(!patchJobs.has(key))patchJobs.set(key,mosaicTexture(p,coarse));
  return patchJobs.get(key);
}
const patchZ=z=>patches.find(p=>p.z===z);
const capFont={newsreader:'400 16px Newsreader',instrument:'400 16px "Instrument Serif"',cormorant:'500 16px "Cormorant Garamond"'}[FONT];
const fontsP=document.fonts?Perf.settleWithin(Promise.all([capFont,'400 12px "IBM Plex Mono"','500 12px "IBM Plex Mono"'].map(f=>document.fonts.load(f))),1500):Promise.resolve();
const textureJob=(url,uniform)=>loadTex(url).then(t=>{uniform.value=t;renderer.initTexture(t);frameGate.invalidate();});
let warmP=null,laterP=null;
function warmStart(){
  if(!warmP)warmP=Promise.allSettled([
    textureJob(hiRes?'assets/earth_day_8k.jpg':'assets/earth_day_4k.jpg',earthUniforms.tDay),
    NIGHT ? Promise.all([textureJob('assets/earth_night_4k.jpg',earthUniforms.tNight),nightStartup.then(ok=>ok || patchTex(patchZ(13)))]) : patchTex(patchZ(13)),
  ]);
  return warmP;
}
function loadRest(){
  if(laterP)return laterP;
  laterP=(async()=>{
    const warm=warmStart();
    // Local textures can use the next free slot even if a remote map server stalls.
    const textures=Promise.allSettled([
      textureJob('assets/earth_clouds_4k.jpg',earthUniforms.tCloud),
      ...(!NIGHT ? [textureJob('assets/earth_night_4k.jpg',earthUniforms.tNight)] : []),
      textureJob('assets/moon.jpg',moonUniforms.map),
    ]);
    const q=[
      ()=>patchTex(patchZ(10)),()=>openingP.then(()=>patchTex(patchZ(16))),()=>patchTex(patchZ(7)),()=>patchTex(patchZ(6)),
    ];
    const worker=async()=>{if(NIGHT && await nightStartup)return;while(q.length){try{await q.shift()();}catch(e){console.warn('Image unavailable:',e.message);}}};
    await Promise.all([warm,textures,worker(),worker()]);window.__fullReady=performance.now();
  })();
  return laterP;
}
let ready=false;
const readyHooks=[];
function openingStatus(text,retry=false){
  const status=document.getElementById('startup-status');status.textContent=text;status.hidden=!text;
  document.getElementById('retryload').hidden=!retry;
}
let openingComplete=false;
let nightDecided=false;
const restoreSatellite=()=>{
  if(!nightCity)return;
  nightCity=null;frameGate.invalidate();
  patchTex(patchZ(16),true).catch(()=>{}).then(()=>Promise.allSettled(patches.map(p=>patchTex(p))));
};
const nightAttempt=NIGHT ? import('./night-city.mjs').then(({createNightCity})=>createNightCity({lat:LOC.lat,lon:LOC.lon,mobile:MOBILE,fov:VIS.fov,onFailure:restoreSatellite})).then(city=>{
  if(nightDecided || city?.available===false){city?.dispose();return null;}
  return city;
}).catch(()=>null) : Promise.resolve(null);
const nightStartup=Perf.settleWithin(nightAttempt,6000).then(city=>{
  nightDecided=true;nightCity=city;frameGate.invalidate();return !!city;
});
const openingP=(NIGHT ? nightStartup.then(ok=>ok || patchTex(patchZ(16),true)) : patchTex(patchZ(16),true)).then(complete=>{
  openingComplete=complete;
  openingStatus(complete?'':'Some map detail is unavailable. You can continue, or retry.',!complete);
}).catch(()=>openingStatus('Map imagery is unavailable. You can continue with a simpler view, or retry.',true));
const slowT=setTimeout(()=>{if(!openingComplete)openingStatus('Map detail is still loading. You can continue, or retry.',true);},3000);
openingP.finally(()=>clearTimeout(slowT));
async function checkCoverage() { // Google 3D coverage varies: if the start point only has coarse tiles, use the ESRI mosaic instead
  if (!G3D.ok || !G3D.tiles) return;
  const tl = G3D.tiles, until = performance.now() + 10000;
  for (let k = 0; performance.now() < until; k++) {
    if(G3D.tiles !== tl)return;
    render3D(-1, L0, false); const st = tl.stats;
    if (k > 6 && tl.loadProgress >= 1 && !st.downloading && !st.parsing && !(st.queued > 0)) break;
    await new Promise(r => setTimeout(r, 60));
  }
  if(G3D.tiles !== tl)return;
  let minErr = Infinity; tl.visibleTiles.forEach(x => { if (x.geometricError < minErr) minErr = x.geometricError; });
  const W = renderer.domElement.width, mpp = 2 * Math.pow(10, L0) * Math.tan(rad(VIS.fov / 2)) * Math.max(VIS.aspect, 1) / W; // metres per pixel at the start view
  const ratio = minErr / (tl.errorTarget * mpp); // ~1 where Google has full photoreal detail; coarse-only regions stay far above
  G3D.coverage = { visible: tl.visibleTiles.size, minErr: +minErr.toFixed(2), ratio: +ratio.toFixed(2) };
  if (!tl.visibleTiles.size || ratio > G3D_MAX_RATIO) {
    console.warn('Google 3D tiles too sparse here, using ESRI imagery', G3D.coverage);
    G3D.ok = false; earthG.remove(tl.group); try { tl.dispose(); } catch {} G3D.tiles = null; G3D.coverage.fallback = true;
  }
}
const G3D_MAX_RATIO = P.has('g3dmaxratio') ? +P.get('g3dmaxratio') : 4;
window.__g3d = () => ({ ok: G3D.ok, ...(G3D.coverage || {}) });
// Optional Google coverage is part of the opening budget; a late tileset must not
// replace the camera halfway through a journey. Capture keeps the full deterministic wait.
let coverageDone=!G3D.tiles;
const coverageP=Promise.resolve(G3D.ready).then(checkCoverage).then(()=>{coverageDone=true;});
const openingLoads=Promise.allSettled([openingP,fontsP,coverageP]);
const initialReady=(CAPTURE||FIXED_T!=null)?Promise.all([openingLoads,loadRest()]):Perf.settleWithin(openingLoads,NIGHT?6500:3500);
initialReady.then(()=>{
  if(!coverageDone&&G3D.tiles){const tiles=G3D.tiles;G3D.ok=false;G3D.tiles=null;earthG.remove(tiles.group);try{tiles.dispose();}catch{}}
  ready=true;el.loading.classList.remove('wait');window.__ready=true;frameGate.invalidate();
  readyHooks.splice(0).forEach(f=>f());
});

// ---------- location correction (OpenStreetMap Nominatim geocoding, or device geolocation) ----------
// Changing place reloads the page (the 3D tiles + mosaics are built around the start point); the typed problem
// rides along in sessionStorage. A correction returns to the opening; a required choice continues the pending start.
const placeFromAddr = (a = {}) => ({ city: a.city || a.town || a.village || a.municipality || a.county || a.state_district || '', region: a.state || a.region || a.province || '', country: a.country || '', cc: (a.country_code || '').toUpperCase() });
const goTo = (lat, lon, pl) => {
  try { sessionStorage.setItem('perspective_resume', JSON.stringify({ problem: el.field.value, start: startAfterLocation })); } catch {}
  const q = new URLSearchParams(location.search); ['lat', 'lon', 'place', 'city', 'region', 'country', 'cc'].forEach(k => q.delete(k));
  q.set('lat', lat.toFixed(5)); q.set('lon', lon.toFixed(5)); for (const k of ['city', 'region', 'country', 'cc']) if (pl[k]) q.set(k, pl[k]);
  location.search = q.toString();
};
async function lookupPlace() {
  if (!el.locInput.value.trim() || el.locSearch.disabled) return;
  const ticket = ++generation;
  el.locSearch.disabled = el.locGeo.disabled = true; el.locStatus.textContent = 'Finding that place…';
  try {
    const [hit] = await timeout(fetch('https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&accept-language=en&q=' + encodeURIComponent(el.locInput.value.trim())).then(r => {
      if (!r.ok) throw new Error('Lookup failed');
      return r.json();
    }), 10000);
    if (ticket !== generation || uiStep !== 'loc') return;
    if (!hit) { el.locStatus.textContent = 'Place not found. Try a city, region or country.'; return; }
    const pl = placeFromAddr(hit.address); if (!pl.city && hit.name && hit.addresstype !== 'country') pl.city = hit.name;
    goTo(+hit.lat, +hit.lon, pl);
  } catch { if (ticket === generation && uiStep === 'loc') el.locStatus.textContent = 'Could not find that place. Please try again.'; }
  finally { if (ticket === generation) el.locSearch.disabled = el.locGeo.disabled = false; }
}
el.locSearch.addEventListener('click', lookupPlace);
el.locInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookupPlace(); } });
el.locGeo.addEventListener('click', () => {
  if (el.locGeo.disabled) return;
  if (!navigator.geolocation) { el.locStatus.textContent = 'Device location is unavailable. Enter a place instead.'; return; }
  const ticket = ++generation;
  el.locSearch.disabled = el.locGeo.disabled = true;
  el.locStatus.textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(async pos => {
    if (ticket !== generation || uiStep !== 'loc') return;
    const { latitude: lat, longitude: lon } = pos.coords; let pl = {};
    try { const j = await timeout(fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&accept-language=en&lat=${lat}&lon=${lon}`).then(r => r.json()), 10000); pl = placeFromAddr(j.address); } catch {}
    if (ticket === generation && uiStep === 'loc') { el.locSearch.disabled = el.locGeo.disabled = false; goTo(lat, lon, pl); }
  }, () => { if (ticket !== generation || uiStep !== 'loc') return; el.locSearch.disabled = el.locGeo.disabled = false; el.locStatus.textContent = 'Location unavailable. Enter a place instead.'; el.locInput.focus(); }, { timeout: 10000 });
});
let pendingIntake = null;

// ---------- driving ----------
async function frame(t, tb) {
  const L = Lat(t, tb);
  if ((CAPTURE || FIXED_T != null) && G3D.ok && L < 4.8) { // deterministic capture: wait until the visible photoreal tiles have streamed in
    for (let k = 0; k < 600; k++) { render3D(t, L, false); const tl = G3D.tiles, st = tl.stats; if (k > 4 && tl.loadProgress >= 1 && !st.downloading && !st.parsing && !(st.queued > 0)) break; await new Promise(r => setTimeout(r, 50)); }
  }
  const sceneTime = Core.cosmicTime(t,SCHED.holds[8][0],tb);
  // 3D tile traversal needs updates while streaming; plain imagery and paused scenes do not.
  if (CAPTURE || FIXED_T != null || G3D.ok && L < 4.8 || frameGate.shouldDraw(L,sceneTime)) render3D(sceneTime,L);
  renderUI(t,L,tb);
}
window.__render = (t, tb = null) => frame(t, tb);
window.__L = (t, tb = null) => Lat(t, tb);
window.__prepare = async (problem, opts = {}) => {
  document.body.classList.add('capture');
  const ik = await fetchIntake(problem);
  SCRIPT = { problem, needsWhen: false };
  setIntake(ik);
  el.field.value = '';
  return prepare(problem, new OfflineAudioContext(2, 44100, 44100));
};
// The early entry bridge may already have restored a draft and local support.
const entryDraft = el.field.value;
CTX = { ...Core.localIntake(entryDraft), when: null };
setProblem(entryDraft);

if (CAPTURE || FIXED_T != null) {
  document.body.style.cursor = 'none';
  if (FIXED_T != null) {
    const tb = P.has('tb') ? parseFloat(P.get('tb')) : null;
    const go = async () => { if (!ready) return requestAnimationFrame(go); if (P.has('problem')) await window.__prepare(P.get('problem'), { chip: P.get('chip') || 'month' }); await frame(FIXED_T, tb); window.__done = true; };
    go();
  }
} else {
  const clock = Core.createClock();
  let tb = null, audio = null, actx = window.PerspectiveEntry?.takeAudioContext() || null, intakeP = null;
  let soundEnabled = true, userPaused = false, queued = false, queuedSkip = false, finished = false;
  let lastAudioUpdate = -Infinity;
  const updateAmbient = (t) => {
    if (!audio || !soundEnabled || actx.state !== 'running' || actx.currentTime - lastAudioUpdate < 0.1) return;
    lastAudioUpdate = actx.currentTime;
    const mix = Core.ambientState(t, SCHED.tEnd, tb, returnDuration());
    for (const [param, value] of [[audio.lp.frequency,mix.frequency], [audio.sh.gain,mix.shimmer], [audio.master.gain,mix.gain]]) {
      param.cancelScheduledValues(actx.currentTime);
      param.setTargetAtTime(value, actx.currentTime, 0.4);
    }
  };
  const wantsAudio = () => soundEnabled && !userPaused && !document.hidden && (preparing || clock.running);
  const needsAudioTap = () => !!audio && wantsAudio() && actx.state !== 'running';
  const updateSoundButton = () => {
    const pending = needsAudioTap();
    el.sound.textContent = pending ? 'Enable sound' : soundEnabled ? 'Sound on' : 'Sound off';
    el.sound.setAttribute('aria-pressed', String(soundEnabled && !pending));
  };
  const audioUnavailable = () => {
    soundEnabled = false; updateSoundButton();
    actx?.suspend().catch(() => {});
    announce('Sound is unavailable. You can continue in silence.');
  };
  const syncAudio = () => {
    updateSoundButton();
    if (!actx) return;
    const audible = wantsAudio();
    (audible ? actx.resume() : actx.suspend()).then(updateSoundButton, () => {
      if (audible && wantsAudio()) audioUnavailable();
    });
  };
  const unlockAudio = () => {
    if (!soundEnabled) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      actx.onstatechange = updateSoundButton;
      actx.resume().then(updateSoundButton, () => { if (wantsAudio()) audioUnavailable(); });
    } catch { audioUnavailable(); }
  };
  const ensureAudio = () => {
    if (!soundEnabled) return;
    unlockAudio();
    if (!soundEnabled) return;
    try {
      if (!audio) audio = buildAudio(actx, actx.currentTime + 0.05);
      syncAudio();
    } catch { audioUnavailable(); }
  };
  el.sound.addEventListener('click', () => {
    if (needsAudioTap()) { ensureAudio(); return; }
    soundEnabled = !soundEnabled;
    if (wantsAudio()) ensureAudio();
    syncAudio();
  });
  updateSoundButton();
  function setPaused(paused) {
    userPaused = paused;
    if (paused) clock.pause('user'); else clock.resume('user');
    el.pause.textContent = paused ? 'Resume' : 'Pause';
    el.pause.setAttribute('aria-pressed', String(paused));
    syncAudio();
  }
  el.pause.addEventListener('click', () => setPaused(!userPaused));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clock.pause('hidden'); else clock.resume('hidden');
    syncAudio();
  });
  const openLocation = (startAfter = false) => {
    ++generation; queued = false; startAfterLocation = startAfter;
    el.locSearch.disabled = el.locGeo.disabled = false;
    el.loading.classList.remove('wait'); el.locStatus.textContent = '';
    setStep('loc');
  };
  const closeLocation = () => {
    ++generation; startAfterLocation = false;
    el.locSearch.disabled = el.locGeo.disabled = false;
    setStep('ask'); el.locEdit.focus({ preventScroll: true });
  };
  const submitProblem = (skip = false) => {
    if (uiStep !== 'ask' || (!skip && !el.field.value.trim())) return;
    if (skip) el.field.value = '';
    gentle = false; CTX = { ...Core.localIntake(el.field.value), when: null };
    setProblem(el.field.value); // local support must never wait for imagery or an API
    unlockAudio(); // Resume during the entry gesture, before imagery or AI can await.
    if (LOC.src === 'default') { openLocation(true); return; }
    queuedSkip = skip;
    loadRest();
    if (!ready) {
      if (!queued) {
        const ticket = generation;
        queued = true; el.loading.classList.add('wait');
        readyHooks.push(() => { if (ticket !== generation) return; queued = false; submitProblem(queuedSkip); });
      }
      return;
    }
    const ticket = ++generation;
    pendingIntake = null;
    intakeP = fetchIntake(problemText).then(ik => {
      if (ticket === generation) { pendingIntake = ik; setIntake(ik); }
      return ik;
    });
    start();
  };
  const start = async () => {
    if (!ready || clock.running || preparing || uiStep !== 'ask') return;
    const ticket = generation;
    preparing = true; PREP_AT = performance.now(); setStep('prep');
    ensureAudio();
    const openingWarm = Perf.settleWithin(warmStart(),2500);
    try {
      await intakeP;
      if (ticket !== generation) return;
      await prepare(problemText, null);
      if (ticket !== generation) return;
      await openingWarm;
      const wait = (LIFT_IN + 0.35) * 1000 - (performance.now() - PREP_AT);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      if (ticket !== generation) return;
      preparing = false; finished = false; tb = null; clock.start(); setPaused(false);
      if (document.hidden) clock.pause('hidden');
      setStep('run');
      lastAudioUpdate = -Infinity;
      syncAudio();
    } catch (e) {
      if (ticket !== generation) return;
      preparing = false; setStep('ask'); announce('The view could not start. Please try again.');
      syncAudio();
      console.warn('Could not start the view:', e.message);
    }
  };
  const returnHome = () => {
    if (preparing) { ++generation; preparing = false; PREP_AT = null; setStep('ask'); syncAudio(); return; }
    if (!clock.running || tb != null) return;
    setPaused(false); tb = clock.elapsed();
    Lat(tb, tb); // capture the return path before any viewport resize can reframe Earth
    announce(`Returning near ${LOC.short}.`);
    el.pause.focus({ preventScroll: true });
    lastAudioUpdate = -Infinity;
  };
  el.go.addEventListener('click', () => submitProblem());
  el.skip.addEventListener('click', () => submitProblem(true));
  el.field.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitProblem(); } });
  el.field.addEventListener('input', () => { el.go.disabled = !el.field.value.trim(); });
  for (const ev of ['pointerdown', 'keydown']) el.field.addEventListener(ev, warmStart, { once: true });
  el.locEdit.addEventListener('click', () => openLocation());
  el.locCancel.addEventListener('click', closeLocation);
  el.back.addEventListener('click', returnHome);
  const beginAgain = () => {
    ++generation; clock.reset(); tb = null; finished = false; preparing = false; PREP_AT = null;
    gentle = false; CTX = { ...Core.localIntake(), when: null }; pendingIntake = null;
    el.field.value = ''; setProblem(''); setPaused(false); setStep('ask');
    announcement = ''; el.stageStatus.textContent = ''; el.endSummary.textContent = '';
    lastAudioUpdate = -Infinity;
  };
  el.again.addEventListener('click', beginAgain);
  el.restart.addEventListener('click', beginAgain);
  el.stay.addEventListener('click', () => {
    lingering = true; show(el.ending, false); show(el.restart, true);
    el.endSummary.textContent = `Staying near ${LOC.short}. Begin again is available in the controls.`;
    el.endSummary.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && uiStep === 'loc') { e.preventDefault(); closeLocation(); }
    if (e.key === 'Escape' && (preparing || clock.running && tb == null)) { e.preventDefault(); returnHome(); }
    if (e.code === 'Space' && clock.running && !finished && !e.target.closest('input,button,a,textarea,select')) { e.preventDefault(); setPaused(!userPaused); }
  });
  const earlyIntent = window.PerspectiveEntry?.claim();
  el.go.disabled = !el.field.value.trim();
  if (earlyIntent != null) submitProblem(earlyIntent);
  let lastFrameAt = null;
  try {
    const r = JSON.parse(sessionStorage.getItem('perspective_resume') || 'null'); sessionStorage.removeItem('perspective_resume');
    if (r && typeof r.problem === 'string') {
      el.field.value = r.problem.slice(0, 120);
      CTX = { ...Core.localIntake(el.field.value), when: null }; setProblem(el.field.value);
      setStep('ask');
      if (r.start === true) submitProblem(!el.field.value.trim());
    }
  } catch {}
  const loop = () => {
    requestAnimationFrame(loop);
    if (!ready || document.hidden) { lastFrameAt = null; return; }
    const t = clock.running ? clock.elapsed() : -1;
    if (clock.running && tb == null && t >= SCHED.tEnd + 1.5) returnHome();
    const now = performance.now();
    if (clock.running && !userPaused && !finished && t < SCHED.holds[8][0]) {
      if (lastFrameAt != null) { const before = quality.ratio; quality.sample(now-lastFrameAt); if(quality.ratio !== before)resize(); }
      lastFrameAt = now;
    } else lastFrameAt = null;
    frame(t, tb);
    updateAmbient(t);
    if (!finished && Core.landingState(t, tb, returnDuration()).complete) {
      finished = true; setStep('home');
      // Keep the returned view at rest; ambient sound remains under the visitor's control.
      clock.pause('finished'); syncAudio();
    }
    if (!window.__firstFrame) {
      window.__firstFrame = performance.now(); document.body.classList.add('live');
      setTimeout(() => { posterEl.style.display = 'none'; }, 1200);
    }
  };
  loop();
}
