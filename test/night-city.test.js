const {test} = require('node:test');
const assert = require('node:assert/strict');
const model = import('../night-model.mjs');

test('normal visits select the night renderer and matching first paint; satellite opts out only where enabled',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const flag=app.match(/^const NIGHT = (.+?);/m)[1];
  const bootstrap=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for(const [search,expected] of [['',true],['?noip',true],['?night',true],['?satellite',false],['?night&satellite',false]]){
    assert.equal(vm.runInNewContext(flag,{P:new URLSearchParams(search),SAT:true}),expected,search);
    // Satellite imagery is off unless the server enables it; then ?satellite is ignored.
    assert.equal(vm.runInNewContext(flag,{P:new URLSearchParams(search),SAT:false}),true,search+' without satellite');
    const classes=[];
    vm.runInNewContext(bootstrap,{
      URLSearchParams,location:{search},window:{},innerWidth:390,innerHeight:844,Image:class{},
      document:{documentElement:{classList:{add:c=>classes.push(c)}},getElementById:()=>null},
      PerspectivePerf:{guessLocation:()=>Promise.resolve(null)},
    });
    await Promise.resolve();
    assert.equal(classes.includes('night-city-mode'),expected,search);
  }
});

test('night camera recedes continuously and meets the globe north-up and flat', async()=>{
  const {nightCamera}=await model;
  const start=nightCamera(3.3,32.7767,720,45);
  assert.ok(start.pitch>=45 && start.pitch<=60);
  assert.ok(start.zoom>14 && start.zoom<16);
  let previous=start.zoom;
  for(let L=3.31;L<6.2;L+=.01){
    const c=nightCamera(L,32.7767,720,45);
    assert.ok(c.zoom<=previous);
    assert.ok(c.opacity>=0 && c.opacity<=1);
    previous=c.zoom;
  }
  const handoff=nightCamera(6.5,32.7767,720,45);
  assert.equal(handoff.opacity,0);
  assert.equal(handoff.pitch,0);
  assert.equal(handoff.bearing,0);
  assert.deepEqual(nightCamera(3.3,32.7767,720,45),start,'Return uses the same geographic camera');
});
test('night camera stays finite worldwide and matches viewport scale on resize',async()=>{
  const {nightCamera}=await model;
  for(const lat of [-84.9,-45,0,45,84.9]) for(const L of [3.3,5,7,29]){
    assert.ok(Object.values(nightCamera(L,lat,844,56)).every(Number.isFinite));
  }
  const a=nightCamera(4,0,400,45),b=nightCamera(4,0,800,45);
  assert.ok(Math.abs(b.zoom-a.zoom-1)<1e-10,'Twice the pixel height requires one extra map zoom');
});
test('night style uses real vector geometry with no labels or private inputs',async()=>{
  const {nightStyle}=await model;
  const style=nightStyle();
  assert.equal(style.sources.world.url,'https://tiles.openfreemap.org/planet');
  assert.ok(style.layers.some(l=>l.type==='fill-extrusion' && l['source-layer']==='building'));
  assert.ok(style.layers.some(l=>l['source-layer']==='transportation'));
  assert.ok(style.layers.every(l=>l.type!=='symbol'));
  assert.ok(!style.glyphs && !style.sprite,'No text or icon downloads');
});

test('a late night renderer is disposed instead of replacing the journey after startup',async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),perf=require('../performance');
  const source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const section=source.slice(source.indexOf('let nightDecided=false;'),source.indexOf('const openingP='))
    .replace("import('./night-city.mjs')",'modulePromise');
  let finish,disposed=0;
  const controller=new Promise(resolve=>finish=resolve);
  const context={NIGHT:true,nightCity:null,modulePromise:Promise.resolve({createNightCity:()=>controller}),
    LOC:{lat:33,lon:179.9},MOBILE:true,VIS:{fov:45},frameGate:{invalidate(){}},
    Perf:{settleWithin:p=>perf.settleWithin(p,5)},
  };
  const result=vm.runInNewContext(`${section};({nightStartup,nightAttempt})`,context);
  assert.equal(await result.nightStartup,false);
  finish({dispose(){disposed++;}});await result.nightAttempt;
  assert.equal(context.nightCity,null);
  assert.equal(disposed,1);
});

async function rendererFixture(initialError=false,partialData=false){
  const fs=require('node:fs'),vm=require('node:vm');
  const source=fs.readFileSync(require.resolve('../night-city.mjs'),'utf8')
    .replace(/^import .*;\n/,'').replace('export async function','async function')
    .replace("await import('./vendor/maplibre/maplibre-gl.mjs')",'glMock');
  let instance,failures=0;
  const element=()=>({style:{},setAttribute(){},removeAttribute(){},append(){},remove(){},before(){},classList:{add(){}}});
  class FakeMap{
    constructor(){instance=this;this.handlers={};this.jumps=0;this.removed=0;queueMicrotask(()=>{if(initialError)this.emit('error');this.emit('load');});}
    on(name,fn){(this.handlers[name]||=[]).push(fn);}
    once(name,fn){this.on(name,fn);}
    emit(name){for(const fn of this.handlers[name]||[])fn({});}
    setVerticalFieldOfView(){} getCanvas(){return element();}
    queryRenderedFeatures(){return !initialError || partialData ? [{type:'Feature'}] : [];}
    remove(){this.removed++;} resize(){} setPixelRatio(){} jumpTo(){this.jumps++;}
  }
  const document={hidden:false,head:element(),body:element(),createElement:element,getElementById:element};
  const context={...await model,glMock:{Map:FakeMap,setWorkerCount(){}},document,devicePixelRatio:3,
    innerWidth:390,innerHeight:844,URL,setTimeout,clearTimeout,console};
  const create=vm.runInNewContext(`${source};createNightCity`,context);
  const controller=await create({lat:33,lon:-97,mobile:true,fov:45,onFailure:()=>failures++});
  return {controller,instance,document,get failures(){return failures;}};
}
test('failed map data cannot select an empty renderer even when load fires',async()=>{
  const f=await rendererFixture(true);
  assert.equal(f.controller,null);
  assert.equal(f.instance.removed,1);
});
test('partial map errors still allow usable geographic data',async()=>{
  const f=await rendererFixture(true,true);
  assert.ok(f.controller);f.controller.dispose();
});
test('the map stops camera work in space and while hidden, and recovers from context loss',async()=>{
  const f=await rendererFixture();
  const view={fov:45,pixelRatio:1};
  f.controller.update(3.3,view);const count=f.instance.jumps;
  f.controller.update(29,view);f.controller.update(28,view);
  f.document.hidden=true;f.controller.update(4,view);
  assert.equal(f.instance.jumps,count);
  f.document.hidden=false;f.controller.update(4,view);assert.equal(f.instance.jumps,count+1);
  f.instance.emit('webglcontextlost');f.instance.emit('error');
  assert.equal(f.failures,1);
  assert.equal(f.instance.removed,1);
});
