const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../experience');

for (const [width, height] of [[1280,720], [390,844], [320,568], [844,390]]) {
  test(`Earth reveal fits the usable frame at ${width}×${height}`, () => {
    assert.equal(typeof core.earthRevealAltitude, 'function');
    const altitude = core.earthRevealAltitude(width, height);
    const D = 10 ** altitude, R = 6.371e6;
    const tilt = 13 * Math.PI / 180;
    const centerDistance = Math.sqrt(D*D + R*R + 2*D*R*Math.cos(tilt));
    const radiusOnPlane = R / Math.sqrt(centerDistance*centerDistance - R*R);
    const diameter = height * radiusOnPlane / Math.tan(core.visibleFov(width,height) * Math.PI / 360);
    assert.ok(Number.isFinite(altitude) && altitude > 7 && altitude < 8);
    assert.ok(diameter <= width * 0.701);
    assert.ok(diameter <= height * (height < 640 ? 0.321 : 0.401));
    assert.ok(diameter > Math.min(width,height) * 0.3);
  });
}

const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const scheduleCode = source.slice(source.indexOf('// ---------- the move:'), source.indexOf('// ---------- authored copy'));
test('the generated galaxy phase handles negative spiral offsets',()=>{
  const template=source.match(/float phase=(.*);/)[1];
  const k=1/Math.tan(20*Math.PI/180),th0=Math.PI-k*Math.log(26/5.5)+.18;
  const expression=vm.runInNewContext('`'+template+'`',{k,th0});
  // GLSL and JS both tokenize adjacent minus signs as decrement, which cannot
  // apply to atan's temporary result. Evaluate the emitted arithmetic as well.
  const result=vm.runInNewContext(expression,{atan:Math.atan2,log:Math.log,p:{x:2,y:3},r:Math.hypot(2,3)});
  assert.ok(Number.isFinite(result));
});
function actualSchedule(width, height, copy = core.QUIET) {
  return vm.runInNewContext(`${scheduleCode}\nSCHED = buildSchedule(Core.QUIET.lines, Core.QUIET.home); ({get schedule(){return SCHED}, stages:STAGES, quiet:EARTH_QUIET, Lat, reframeEarth, returnDuration})`, {
    Core: { ...core, QUIET: copy }, innerWidth:width, innerHeight:height,
    L0:3.3, uiStep:'run', clamp:(x,a,b)=>Math.min(b,Math.max(a,x)),
  });
}

test('the real opening approaches Earth without reversing or overshooting', () => {
  for (const [w,h] of [[1280,720],[390,844],[320,568],[844,390]]) {
    const {schedule:s,stages,quiet} = actualSchedule(w,h);
    let previous = 3.3;
    for (let t = 0; t < s.holds[2][1]; t += 1/60) {
      const altitude = s.out(t);
      assert.ok(Number.isFinite(altitude) && altitude >= previous - 1e-8);
      assert.ok(altitude <= stages[2].b + 1e-8);
      previous = altitude;
    }
    const arrival = s.holds[2][0];
    assert.equal(s.out(arrival), s.out(arrival + quiet / 2));
    assert.equal(s.lines[2].start, arrival + quiet);
    assert.ok(stages[2].b - stages[2].a < 0.04);
  }
});

test('early and Earth-stage returns still reach the original city exactly', () => {
  const {Lat,schedule:s} = actualSchedule(390,844);
  for (const tb of [0,2,s.holds[2][0],s.holds[2][1]]) assert.equal(Lat(tb+10,tb),3.3);
});

test('rotating during Return preserves the active camera path and caption timing', () => {
  const journey = actualSchedule(390,844);
  const original = journey.schedule;
  const tb = original.holds[2][0] + 1;
  const before = Array.from({length:61}, (_,i) => journey.Lat(tb + i / 6,tb));
  journey.reframeEarth(844,390);
  const after = Array.from({length:61}, (_,i) => journey.Lat(tb + i / 6,tb));
  assert.deepEqual(after,before);
  assert.equal(journey.schedule.tEnd,original.tEnd);
  assert.equal(journey.schedule.lines[2].start,original.lines[2].start);
  assert.deepEqual(journey.schedule.texts,original.texts);
  assert.deepEqual(journey.schedule.homeTexts,original.homeTexts);
});

test('galaxy and universe captions follow a still visual arrival', () => {
  for (const copy of [core.QUIET,core.HEAVY,core.GENTLE]) {
    const {schedule:s,stages} = actualSchedule(390,844,copy);
    for (const i of [5,6]) {
      const arrival = s.holds[i][0];
      assert.ok(s.lines[i].start >= arrival + 1.4);
      assert.equal(s.out(arrival),s.out(arrival + 1));
      assert.ok(stages[i].b - stages[i].a <= 0.061);
    }
    let last = 3.3;
    for (let t = 0; t <= s.tEnd; t += 1/30) {
      const altitude = s.out(t);
      assert.ok(Number.isFinite(altitude) && altitude >= last - 1e-8);
      last = altitude;
    }
    assert.equal(s.out(s.holds[8][0]),s.out(s.tEnd+1.5));
  }
});

test('cosmic layers overlap throughout the galaxy-to-web handoff', () => {
  assert.equal(typeof core.cosmicVisibility,'function');
  for (let altitude = 20; altitude <= 27; altitude += 0.01) {
    const layers = core.cosmicVisibility(altitude);
    assert.ok(Object.values(layers).every(op => Number.isFinite(op) && op >= 0 && op <= 1));
    assert.ok(Math.max(layers.galaxy,layers.neighbors,layers.web) >= 0.45,`Empty transition at ${altitude}`);
  }
});

test('the final cosmic scene freezes and resumes continuously when Return begins', () => {
  assert.equal(typeof core.cosmicTime,'function');
  assert.equal(core.cosmicTime(62,64,null),62);
  assert.equal(core.cosmicTime(64,64,null),64);
  assert.equal(core.cosmicTime(68,64,null),64);
  assert.equal(core.cosmicTime(68,64,68),64);
  assert.equal(core.cosmicTime(69,64,68),65);
  assert.equal(core.cosmicTime(40,64,38),40);
});

test('the final pause follows the complete collection-of-universes reveal', () => {
  for (const copy of [core.QUIET,core.HEAVY,core.GENTLE]) {
    const {schedule:s,stages} = actualSchedule(390,844,copy);
    const [arrival,end] = s.holds[8];
    // The original scene spans to 10^29.05 m. Freezing at 10^28.6 m
    // cropped most neighboring universes before the collection was revealed.
    assert.ok(s.out(arrival) >= 29.05, 'Finish the full zoom before freezing the camera');
    assert.ok(end-arrival >= 3.5, 'Leave time to see the collection');
    assert.equal(s.out(arrival),s.out(end+1.5));
  }
});

// Regressions: fast final approach, lingering early returns, or captions before arrival.
test('the return slows into the city and an early return omits the unused cosmic travel', () => {
  const journey = actualSchedule(390,844);
  const tb = journey.schedule.tEnd + 1.5;
  journey.Lat(tb,tb);
  const duration = journey.returnDuration();
  let previous = journey.Lat(tb,tb);
  for (let t = 0; t <= duration + 1; t += 1/60) {
    const altitude = journey.Lat(tb+t,tb);
    assert.ok(Number.isFinite(altitude) && altitude <= previous + 1e-8 && altitude >= 3.3);
    previous = altitude;
  }
  assert.equal(journey.Lat(tb+duration,tb),3.3);
  assert.ok(journey.Lat(tb+duration-4,tb) < 6, 'Reserve at least four seconds for the local approach');
  assert.ok(journey.Lat(tb+duration-0.1,tb)-3.3 < 0.02, 'Ease into the final view');
  journey.Lat(2,2);
  assert.ok(journey.returnDuration() < 5, 'An early return should not wait through unused travel');
  assert.equal(journey.Lat(2+journey.returnDuration(),2),3.3);
});

test('the closing line waits for a quiet city arrival', () => {
  assert.equal(typeof core.landingState,'function');
  assert.equal(core.landingState(30,null,13).caption,0);
  assert.equal(core.landingState(22.9,10,13).arrived,false);
  assert.equal(core.landingState(23,10,13).arrived,true);
  assert.equal(core.landingState(24.9,10,13).caption,0);
  assert.ok(core.landingState(25.6,10,13).caption > 0);
  assert.equal(core.landingState(27,10,13).complete,true);
});

test('ambient sound settles from the actual return point and resets for replay', () => {
  assert.equal(typeof core.ambientState,'function');
  const before = core.ambientState(30,68,null,13);
  assert.deepEqual(core.ambientState(30,68,30,13),before);
  const home = core.ambientState(46,68,30,13);
  assert.ok(home.gain < before.gain && home.frequency <= before.frequency);
  assert.equal(home.shimmer,0);
  assert.deepEqual(core.ambientState(100,68,30,13),home);
  const replay = core.ambientState(0,68,null,13);
  assert.equal(replay.frequency,240);
  assert.equal(replay.shimmer,0);
  assert.ok(Object.values(core.ambientState(10,68,10,0)).every(Number.isFinite));
});
