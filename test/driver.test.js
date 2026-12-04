const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Core = require('../experience');
const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');

// Exercise the real entry handler without WebGL, so imagery can stay unavailable.
function entryHarness() {
  const handler = source.slice(source.indexOf('  const submitProblem ='), source.indexOf('  const start = async'));
  const calls = [];
  const context = { Core, audioUnlocks: 0, unlockAudio() { context.audioUnlocks++; }, uiStep: 'ask', ready: false, queued: false, queuedSkip: false, generation: 0,
    gentle: false, CTX: {}, pendingIntake: null, intakeP: null, readyHooks: [],
    problemText: '', LOC: { src: 'ip' }, loadRest() {},
    start() { calls.push('start'); },
    openLocation(startAfter) { calls.push(['picker', startAfter]); context.uiStep = 'loc'; },
    el: { field: { value: 'I want to die' }, loading: { classList: { add() {} } } },
    setProblem(text) { calls.push(text); context.problemText = text; },
    fetchIntake() { calls.push('intake'); return Promise.resolve({}); }, setIntake() {},
    setStep(step) { context.uiStep = step; },
  };
  const submit = vm.runInNewContext(`(() => { ${handler}; return submitProblem; })()`, context);
  return { submit, context, calls };
}
test('local crisis support is initialized even while imagery cannot become ready', () => {
  const { submit, context, calls } = entryHarness();
  submit();
  assert.equal(context.CTX.crisis, true);
  assert.deepEqual(calls, ['I want to die']);
  assert.equal(context.readyHooks.length, 1);
  assert.equal(context.audioUnlocks, 1, 'Unlock audio during the entry tap, before imagery is ready');
});

test('known locations go straight from entry to the journey', () => {
  for (const src of ['ip', 'url', 'preview']) {
    const { submit, context, calls } = entryHarness();
    context.ready = true; context.LOC.src = src; context.el.field.value = 'Board exams';
    submit();
    assert.deepEqual(calls, ['Board exams', 'intake', 'start']);
    assert.equal(context.uiStep, 'ask', 'No intermediate location screen');
  }
});

test('a failed lookup asks for a place before sending text to an API, with support already available', () => {
  const { submit, context, calls } = entryHarness();
  context.LOC.src = 'default';
  submit();
  assert.equal(context.CTX.crisis, true);
  assert.deepEqual(calls, ['I want to die', ['picker', true]]);
  assert.equal(context.readyHooks.length, 0);
});

test('skipping clears the draft and starts directly at a known place', () => {
  const { submit, context, calls } = entryHarness();
  context.ready = true;
  submit(true);
  assert.equal(context.el.field.value, '');
  assert.equal(context.CTX.crisis, false);
  assert.equal(calls.at(-1), 'start');
});

test('opening the location picker cancels an entry waiting for imagery', () => {
  const { submit, context, calls } = entryHarness();
  submit();
  ++context.generation; // The picker invalidates the pending entry, even after Back.
  context.queued = false;
  context.ready = true;
  context.readyHooks[0]();
  assert.deepEqual(calls, ['I want to die']);
});

test('location correction restores the draft; only a pending start resumes automatically', () => {
  const resume = source.slice(source.indexOf('  try {\n    const r = JSON.parse(sessionStorage'), source.indexOf('  const loop = () =>'));
  for (const start of [false, true]) {
    const calls = [];
    const context = { Core, CTX: {}, el: {field:{value:''}},
      sessionStorage: {getItem:()=>JSON.stringify({problem:'I want to die',start}),removeItem:()=>calls.push('removed')},
      setProblem(text){calls.push(text);},setStep(step){calls.push(step);},submitProblem(skip){calls.push(['start',skip]);},
    };
    vm.runInNewContext(resume, context);
    assert.equal(context.CTX.crisis,true,'Support must survive a location correction');
    assert.equal(context.el.field.value,'I want to die');
    assert.deepEqual(calls,start ? ['removed','I want to die','ask',['start',false]] : ['removed','I want to die','ask']);
  }
});

test('cancelling a pending place search allows a new search and ignores stale cleanup', async () => {
  const lookup = source.slice(source.indexOf('async function lookupPlace()'), source.indexOf("el.locSearch.addEventListener('click'"));
  const picker = source.slice(source.indexOf('  const openLocation ='), source.indexOf('  const submitProblem ='));
  const responses = [], navigations = [];
  const context = {generation:0,uiStep:'loc',queued:false,startAfterLocation:false,
    el:{locInput:{value:'Dallas'},locSearch:{disabled:false},locGeo:{disabled:false},locStatus:{textContent:''},
      locEdit:{focus(){}},loading:{classList:{remove(){}}}},
    fetch:()=>new Promise(resolve=>responses.push(resolve)),timeout:p=>p,
    placeFromAddr:a=>a,goTo:(...args)=>navigations.push(args),setStep:step=>{context.uiStep=step;},
  };
  const handlers = vm.runInNewContext(`(()=>{${lookup}${picker};return {lookupPlace,openLocation,closeLocation};})()`,context);
  const first = handlers.lookupPlace();
  handlers.closeLocation(); handlers.openLocation();
  assert.equal(context.el.locSearch.disabled,false);
  const second = handlers.lookupPlace();
  responses[0]({ok:true,json:async()=>[{lat:'1',lon:'2',address:{city:'Old'}}]});
  await first;
  assert.equal(context.el.locSearch.disabled,true,'Old cleanup must not enable a pending new request');
  assert.equal(navigations.length,0);
  responses[1]({ok:true,json:async()=>[{lat:'3',lon:'4',address:{city:'New'}}]});
  await second;
  assert.equal(context.el.locSearch.disabled,false);
  assert.equal(navigations.length,1);
  assert.equal(navigations[0][2].city,'New');
});

test('immediate preparation and returning to entry preserve the support announcement', () => {
  const announcements = source.slice(source.indexOf("let announcement = ''"),source.indexOf('function applyLines('));
  const step = source.slice(source.indexOf('function setStep('),source.indexOf('let SCRIPT ='));
  const node = ()=>({focus(){},classList:{toggle(){}}});
  const context = {gentle:true,show(){},uiStep:'ask',lingering:false,
    el:{intro:node(),stepLoc:node(),field:node(),back:node(),stageStatus:{textContent:''}}};
  const setStep = vm.runInNewContext(`${announcements}${step};setStep`,context);
  for (const next of ['prep','ask']) {
    setStep(next);
    assert.match(context.el.stageStatus.textContent,/Support is available/);
  }
});

test('a completed view stays at home after the return has finished', () => {
  const lat = source.slice(source.indexOf('function Lat(t, tb)'), source.indexOf('// ---------- authored copy'));
  const context = { Core, uiStep: 'home', L0: 3.3,
    SCHED: { out: () => 28.6, home: () => 28.5, homeFrom: 60 } };
  const altitude = vm.runInNewContext(`${lat}; Lat(60.9, 60)`, context);
  assert.equal(altitude, 3.3);
});

test('ambient audio starts from silence even if its future fade is canceled immediately', () => {
  // Model only the Web Audio construction boundary: AudioParams start at their platform defaults.
  const functionCode = source.slice(source.indexOf('function buildAudio('),source.indexOf('function scheduleOut('));
  const param = (value = 0) => ({ value, events:[],
    setValueAtTime(value,time){this.events.push(['set',value,time]);},
    linearRampToValueAtTime(value,time){this.events.push(['ramp',value,time]);},
    cancelScheduledValues(time){this.events=this.events.filter(event=>event[2]<time);} });
  const node = () => ({ gain:param(1), frequency:param(440), detune:param(), Q:param(1), threshold:param(-24), ratio:param(12),
    connect(){ return this; }, start(){} });
  const ctx = { destination:{}, sampleRate:10, createGain:node, createDynamicsCompressor:node,
    createConvolver:node, createBiquadFilter:node, createOscillator:node, createBufferSource:node,
    createBuffer:(_,length)=>({getChannelData:()=>new Float32Array(length)}) };
  const graph = vm.runInNewContext(`${functionCode}; buildAudio(ctx,0.05)`,{ctx,makeIR:()=>({}),mulberry32:()=>()=>0.5});
  // Canceling future automation leaves the intrinsic value. It must already be silent.
  assert.ok(graph.entrance, 'Keep the startup fade separate from the journey mix');
  assert.equal(graph.master.gain.value * graph.entrance.gain.value,0);
  assert.equal(graph.sh.gain.value,0);
  assert.equal(graph.lp.frequency.value,240);
  const entranceEvents = JSON.stringify(graph.entrance.gain.events);
  const scheduler = source.slice(source.indexOf('function scheduleOut('),source.indexOf('function playVoice('));
  vm.runInNewContext(`${scheduler}; scheduleHome(graph,2,2,2.4)`,{Core,graph,RET:13,SCHED:{tEnd:68}});
  assert.equal(JSON.stringify(graph.entrance.gain.events),entranceEvents,'An early return must preserve the startup fade');
  assert.deepEqual(graph.entrance.gain.events.at(-1),['ramp',1,4.05]);
});


test('recorded sound uses the same settled mix as live playback', () => {
  const code = source.slice(source.indexOf('function scheduleOut('),source.indexOf('function playVoice('));
  const values = {};
  const param = name => ({value:1,cancelScheduledValues(){},setValueAtTime(value){values[name]=value;},
    linearRampToValueAtTime(value){values[name]=value;},exponentialRampToValueAtTime(value){values[name]=value;}});
  const graph = {lp:{frequency:param('frequency')},sh:{gain:param('shimmer')},master:{gain:param('gain')}};
  vm.runInNewContext(`${code}; scheduleHome(graph,30,30,13)`,{Core,graph,RET:13,SCHED:{tEnd:68}});
  assert.ok(Math.abs(values.gain-0.24) < 1e-9);
  assert.equal(values.shimmer,0);
  assert.ok(Math.abs(values.frequency-240) < 1e-9);
});
