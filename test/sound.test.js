const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Core = require('../experience');
const source = fs.readFileSync(require.resolve('../app.js'),'utf8');

function harness(mode = 'running') {
  let created = 0, built = 0, click;
  const context = {Core, preparing:false, document:{hidden:false},
    el:{sound:{textContent:'',setAttribute(key,value){this[key]=value;},addEventListener(_,fn){click=fn;}}},
    buildAudio(){built++;return {};}, announce(){},
  };
  class AudioContext {
    constructor(){created++;this.state='suspended';this.currentTime=0;}
    resume(){
      if(mode==='blocked')return new Promise(()=>{});
      if(mode==='rejected')return Promise.reject(Error('Unavailable'));
      this.state='running';this.onstatechange?.();return Promise.resolve();
    }
    suspend(){this.state='suspended';this.onstatechange?.();return Promise.resolve();}
  }
  context.window = {AudioContext};
  const code = source.slice(source.indexOf('  const clock = Core.createClock();'),source.indexOf('  function setPaused('));
  const control = vm.runInNewContext(`(()=>{${code};return {unlockAudio,ensureAudio,syncAudio,
    pause(value){userPaused=value;syncAudio();},get enabled(){return soundEnabled;},get state(){return actx?.state;}};})()`,context);
  return {context,control,click:()=>click(),setMode:value=>{mode=value;},
    get created(){return created;},get built(){return built;}};
}

test('sound is selected by default but creates no audio until entry, and respects pre-entry mute',()=>{
  const b=harness();assert.equal(b.control.enabled,true);assert.equal(b.created,0);
  assert.equal(b.context.el.sound.textContent,'Sound on');
  b.click();b.context.preparing=true;b.control.unlockAudio();b.control.ensureAudio();
  assert.equal(b.created,0);assert.equal(b.context.el.sound.textContent,'Sound off');
});

test('entry unlocks a silent context before preparation builds the graph; pause and hiding suspend it',()=>{
  const b=harness();b.control.unlockAudio();
  assert.equal(b.created,1);assert.equal(b.built,0);
  b.context.preparing=true;b.control.ensureAudio();
  assert.equal(b.created,1);assert.equal(b.built,1);assert.equal(b.control.state,'running');
  b.control.pause(true);assert.equal(b.control.state,'suspended');
  b.control.pause(false);assert.equal(b.control.state,'running');
  b.context.document.hidden=true;b.control.syncAudio();assert.equal(b.control.state,'suspended');
  b.context.document.hidden=false;b.control.syncAudio();assert.equal(b.control.state,'running');
  b.context.preparing=false;b.control.syncAudio();assert.equal(b.control.state,'suspended');
});

test('blocked playback offers Enable sound and retries instead of toggling the intention off',()=>{
  const b=harness('blocked');b.context.preparing=true;b.control.ensureAudio();
  assert.equal(b.context.el.sound.textContent,'Enable sound');
  assert.equal(b.context.el.sound['aria-pressed'],'false');
  b.setMode('running');b.click();
  assert.equal(b.control.enabled,true);assert.equal(b.control.state,'running');
  assert.equal(b.context.el.sound.textContent,'Sound on');assert.equal(b.built,1);
  b.click();assert.equal(b.control.state,'suspended');assert.equal(b.context.el.sound.textContent,'Sound off');
});

test('a rejected audio request degrades to silence without breaking the journey',async()=>{
  const b=harness('rejected');b.context.preparing=true;b.control.ensureAudio();
  await Promise.resolve();await Promise.resolve();
  assert.equal(b.control.enabled,false);assert.equal(b.context.el.sound.textContent,'Sound off');
  assert.equal(b.context.preparing,true);
});
