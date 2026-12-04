const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Core=require('../experience');
function boot(resume=null, AudioContext){
  const nodes={},timers=[],delays=[],cancelled=new Set(),fired=new Set();let reloaded=false,saved;
  const node=id=>nodes[id]??=( {value:'',disabled:false,hidden:true,textContent:'',style:{},classList:{toggle(){},add(){},remove(){}},events:{},
    addEventListener(event,fn){(this.events[event]??=[]).push(fn);},fire(event,e={}){for(const f of this.events[event]||[])f({preventDefault(){},...e});}} );
  node('intro').hidden=false;node('entry-example').textContent='What if I fail my boards?';
  const document={hidden:false,activeElement:null,getElementById:node,body:node('body'),addEventListener:(...args)=>node('document').addEventListener(...args)};
  const window={PerspectiveCore:Core,AudioContext};
  vm.runInNewContext(fs.readFileSync(require.resolve('../startup.js'),'utf8'),{window,document,URLSearchParams,location:{search:'?noip',reload(){reloaded=true;}},
    sessionStorage:{getItem:()=>JSON.stringify(resume),removeItem(){resume=null;},setItem(k,v){saved=JSON.parse(v);}},
    setTimeout:(f,delay)=>{timers.push(f);delays.push(delay);return timers.length;},clearTimeout:id=>cancelled.add(id)});
  return {node,window,document,timers,runTimer(delay){
    const i=delays.findIndex((d,i)=>d===delay&&!cancelled.has(i+1)&&!fired.has(i+1));
    if(i<0)return false;fired.add(i+1);timers[i]();return true;
  },get saved(){return saved;},get reloaded(){return reloaded;}};
}
test('examples rotate independently of rendering readiness and never populate the input',()=>{
  const b=boot(),initialDisabled=b.node('go').disabled;
  assert.equal(b.runTimer(5200),true);assert.equal(b.runTimer(180),true);
  assert.equal(b.node('entry-example').textContent,'What if I bomb the interview?');
  b.window.PerspectiveEntry.claim();
  assert.equal(b.runTimer(5200),true);assert.equal(b.runTimer(180),true);
  assert.equal(b.node('entry-example').textContent,'I’m nervous about my presentation.');
  assert.equal(b.node('field').value,'');assert.equal(b.node('go').disabled,initialDisabled);
});
test('focusing during a pending example fade cancels it and typing stops rotation permanently',()=>{
  const b=boot();b.runTimer(5200);b.node('field').fire('focus');
  assert.equal(b.runTimer(180),false);assert.equal(b.runTimer(5200),false);
  b.node('field').value='My own words';b.node('field').fire('input');b.node('field').fire('blur');
  assert.equal(b.node('field').value,'My own words');
  b.node('field').value='';b.node('field').fire('input');
  b.node('document').fire('visibilitychange');
  assert.equal(b.runTimer(5200),false);
  assert.equal(b.node('entry-example').textContent,'What if I fail my boards?');
});
test('hidden pages pause examples; restored drafts and skipped entries never use an example',()=>{
  const b=boot();b.document.hidden=true;b.node('document').fire('visibilitychange');
  assert.equal(b.runTimer(5200),false);
  b.document.hidden=false;b.node('document').fire('visibilitychange');
  assert.equal(b.runTimer(5200),true);assert.equal(b.runTimer(180),true);
  b.node('skip').fire('click');assert.equal(b.window.PerspectiveEntry.claim(),true);
  assert.equal(b.node('field').value,'');assert.equal(b.runTimer(5200),false);
  const restored=boot({problem:'My saved concern',start:false});
  assert.equal(restored.runTimer(5200),false);assert.equal(restored.node('field').value,'My saved concern');
});
test('input and local support work before the rendering bundle loads; only one intent is handed off',()=>{
  const b=boot();b.node('field').value='I want to die';b.node('field').fire('input');
  assert.equal(b.node('go').disabled,false);b.node('go').fire('click');
  assert.equal(b.node('crisis').hidden,false);assert.match(b.node('stage-status').textContent,/Support/);
  assert.equal(b.window.PerspectiveEntry.claim(),false);assert.equal(b.window.PerspectiveEntry.claim(),null);
  b.node('skip').fire('click');assert.equal(b.window.PerspectiveEntry.claim(),null);
});
test('Escape cancels an early queued start, and retry preserves a draft without auto-starting',()=>{
  const b=boot();b.node('field').value='Board exams';b.node('go').fire('click');
  b.node('document').fire('keydown',{key:'Escape'});assert.equal(b.window.PerspectiveEntry.claim(),null);
  b.node('retryload').fire('click');assert.deepEqual(b.saved,{problem:'Board exams',start:false});assert.equal(b.reloaded,true);
});
test('slow bundle exposes a visible message and retry; claim restores controls',()=>{
  const b=boot();b.timers[0]();assert.equal(b.node('retryload').hidden,false);
  assert.match(b.node('startup-status').textContent,/longer/);
  assert.equal(b.node('sound').disabled,true);b.window.PerspectiveEntry.claim();assert.equal(b.node('sound').disabled,false);
});
test('resume restores before typing; fresh edits and skipping win over the saved draft',()=>{
  for(const start of [false,true]){
    const b=boot({problem:'Old saved draft',start});assert.equal(b.node('field').value,'Old saved draft');
    b.node('field').value='Fresh draft';b.node('field').fire('input');b.node('go').fire('click');
    assert.equal(b.window.PerspectiveEntry.claim(),false);assert.equal(b.node('field').value,'Fresh draft');
    const skip=boot({problem:'Old saved draft',start});skip.node('skip').fire('click');
    assert.equal(skip.window.PerspectiveEntry.claim(),true);assert.equal(skip.node('field').value,'');
  }
  const b=boot({problem:'I want to die',start:true});assert.equal(b.node('crisis').hidden,false);
  assert.equal(b.window.PerspectiveEntry.claim(),false);
});
test('local support survives rendering handoff for a restored draft without auto-start',()=>{
  const b=boot({problem:'I want to die',start:false});
  const source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const init=source.slice(source.indexOf('const entryDraft ='),source.indexOf('\nif (CAPTURE || FIXED_T != null) {',source.indexOf('const entryDraft =')));
  const context={Core,CTX:{},el:{field:b.node('field')},setProblem(text){b.node('crisis').hidden=!Core.localIntake(text).crisis;}};
  vm.runInNewContext(init,context);assert.equal(context.CTX.crisis,true);
  assert.equal(b.node('crisis').hidden,false);assert.equal(b.window.PerspectiveEntry.claim(),null);
});

test('early entry unlocks one silent context and hands it to the renderer',()=>{
  let created=0,resumed=0;
  class AudioContext { constructor(){created++;} resume(){resumed++;return Promise.resolve();} }
  const b=boot(null,AudioContext);
  assert.equal(created,0,'No audio context on page load');
  b.node('skip').fire('click');b.node('skip').fire('click');
  assert.equal(created,1);assert.equal(resumed,2);
  assert.ok(b.window.PerspectiveEntry.takeAudioContext() instanceof AudioContext);
  assert.equal(b.window.PerspectiveEntry.takeAudioContext(),null,'Ownership transfers only once');
  b.window.PerspectiveEntry.claim();b.node('skip').fire('click');assert.equal(resumed,2);
  boot({problem:'Board exams',start:true},AudioContext);
  assert.equal(created,1,'Restored navigation is not a fresh user gesture');
});
