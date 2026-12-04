const {test} = require('node:test');
const assert = require('node:assert/strict');
const perf = require('../performance');

test('worldwide opening uses nine tiles; full journey stays within 189', () => {
  for (const [lat,lon] of [[48.8566,2.3522],[-33.87,151.21],[0,179.999],[84,-179.999]]) {
    let total=9;
    for (const z of [6,7,10,13,16]) {
      const coarse=perf.tilePlan(lat,lon,z,true),full=perf.tilePlan(lat,lon,z,false);
      assert.equal(coarse.tiles.length,9); assert.equal(full.tiles.length,36);
      assert.equal(coarse.x0*2,full.x0); assert.equal(coarse.y0*2,full.y0);
      assert.equal(coarse.n/2**coarse.z,12/2**z,'Preserve geographic coverage');
      assert.ok(full.tiles.every(t=>t.x>=0 && t.x<2**full.z && t.y>=0 && t.y<2**full.z));
      total+=full.tiles.length;
    }
    assert.equal(total,189);
  }
});

function fakeImages(){
  const requests=[];
  class Image {set src(value){if(value){this.url=value;requests.push(this);}}}
  return {requests,Image};
}
test('image queue bounds concurrency, shares requests and retries failures', async()=>{
  const {requests,Image}=fakeImages(),load=perf.createImageLoader({limit:2,timeoutMs:1000,ImageClass:Image});
  const a=load('a'),same=load('a'),b=load('b'),c=load('c');
  assert.equal(a,same); assert.equal(requests.length,2);
  requests[0].onload(); await a; assert.equal(requests.length,3);
  requests[1].onerror(); await assert.rejects(b);
  const retry=load('b'); assert.equal(requests.length,4);
  requests[2].onload(); requests[3].onload(); await Promise.all([c,retry]);
  await load('a'); assert.equal(requests.length,4,'Reuse successful images');
});
test('stalled images time out and release their slot', async()=>{
  const {requests,Image}=fakeImages(),load=perf.createImageLoader({limit:1,timeoutMs:10,ImageClass:Image});
  const stuck=load('stuck'),next=load('next');
  await assert.rejects(stuck,/timed out/);
  assert.equal(requests.length,2); requests[1].onload(); await next;
});
test('local journey textures use the next free slot ahead of queued remote tiles',async()=>{
  const {requests,Image}=fakeImages(),load=perf.createImageLoader({limit:1,timeoutMs:1000,ImageClass:Image});
  const active=load('tile1'),queued=load('tile2'),moon=load('moon',10);
  requests[0].onload();await active;assert.equal(requests[1].url,'moon');
  requests[1].onload();await moon;assert.equal(requests[2].url,'tile2');requests[2].onload();await queued;
});
test('journey textures start without waiting for remote mosaic completion',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const section=source.slice(source.indexOf('let warmP=null'),source.indexOf('let ready=false;'));
  const calls=[];
  const load=vm.runInNewContext(`(()=>{${section};return loadRest;})()`,{
    NIGHT:false,hiRes:false,earthUniforms:{tDay:{},tCloud:{},tNight:{}},moonUniforms:{map:{}},
    textureJob(url){calls.push(url);return Promise.resolve();},patchZ:z=>z,patchTex:()=>new Promise(()=>{}),
    openingP:new Promise(()=>{}),window:{},performance:{now:()=>0},console,
  });
  load();await Promise.resolve();
  assert.ok(calls.includes('assets/moon.jpg'));assert.ok(calls.includes('assets/earth_clouds_4k.jpg'));
});
test('opening refinement waits for the coarse map even when other assets finish first',async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const section=source.slice(source.indexOf('let warmP=null'),source.indexOf('let ready=false;'));
  let finish;const openingP=new Promise(resolve=>finish=resolve),calls=[];
  const load=vm.runInNewContext(`(()=>{${section};return loadRest;})()`,{
    NIGHT:false,hiRes:false,earthUniforms:{tDay:{},tCloud:{},tNight:{}},moonUniforms:{map:{}},openingP,
    textureJob:()=>Promise.resolve(),patchZ:z=>z,patchTex:z=>{calls.push(z);return Promise.resolve();},
    window:{},performance:{now:()=>0},console,
  });
  const done=load();await Promise.resolve();await Promise.resolve();assert.ok(!calls.includes(16));
  finish();await done;assert.ok(calls.includes(16));
});
for(const available of [true,false])test(`night preview ${available?'avoids satellite requests':'falls back to the full satellite pyramid'}`,async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const section=source.slice(source.indexOf('let warmP=null'),source.indexOf('let ready=false;'));
  const maps=[],textures=[];
  const load=vm.runInNewContext(`(()=>{${section};return loadRest;})()`,{
    NIGHT:true,nightStartup:Promise.resolve(available),hiRes:false,earthUniforms:{tDay:{},tCloud:{},tNight:{}},moonUniforms:{map:{}},openingP:Promise.resolve(),
    textureJob:url=>{textures.push(url);return Promise.resolve();},patchZ:z=>z,patchTex:z=>{maps.push(z);return Promise.resolve();},
    window:{},performance:{now:()=>0},console,
  });
  await load();
  assert.ok(textures.includes('assets/earth_night_4k.jpg'));
  assert.deepEqual(maps.sort((a,b)=>a-b),available?[]:[6,7,10,13,16]);
});
test('partial full-resolution imagery keeps the successful coarse map beneath it',async()=>{
  const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../app.js'),'utf8');
  const section=source.slice(source.indexOf('async function mosaicTexture('),source.indexOf('// The opening paints on a plain dark poster'));
  const calls=[];let fine=0;
  const mosaic=vm.runInNewContext(`(()=>{${section};return mosaicTexture;})()`,{
    Perf:perf,LOC:{lat:48.85,lon:2.35},maxAniso:1,frameGate:{invalidate(){}},
    document:{createElement(){const draws=[];return {draws,getContext:()=>({fillRect(){},drawImage(im){draws.push(im);}})};}},
    THREE:{CanvasTexture:class {constructor(image){this.image=image;}dispose(){}}},
    loadImage:async url=>{if(url.includes('/15/')&&++fine>1)throw Error('unavailable');return {url};},
  });
  const p={z:16,mesh:{material:{uniforms:{map:{value:null}}}}};
  assert.equal(await mosaic(p,true),true);const coarse=p.mesh.material.uniforms.map.value.image;
  assert.equal(coarse.draws.length,9);assert.equal(await mosaic(p,false),false);
  const refined=p.mesh.material.uniforms.map.value.image;
  assert.equal(refined.draws[0],coarse);assert.equal(refined.draws.length,2);
});
test('a bounded wait preserves later background completion',async()=>{
  let finish; const pending=new Promise(r=>finish=r);
  assert.equal(await perf.settleWithin(pending,5,'fallback'),'fallback');
  finish('ready'); assert.equal(await pending,'ready');
});
test('IP detection rejects invalid coordinates and aborts stalled providers',async()=>{
  const signals=[];
  const geo=await perf.guessLocation({storage:null,timeoutMs:5,fetcher:(_,options)=>{
    signals.push(options.signal); return new Promise(()=>{});
  }});
  assert.equal(geo,null); assert.equal(signals.length,1); assert.ok(signals.every(s=>s.aborted));
  const invalid=await perf.guessLocation({storage:null,fetcher:async()=>({ok:true,json:async()=>({latitude:null,longitude:null})})});
  assert.equal(invalid,null);
  const valid=await perf.guessLocation({storage:null,fetcher:async()=>({ok:true,json:async()=>({success:true,latitude:48.85,longitude:2.35,city:'Paris',country_code:'FR'})})});
  assert.equal(valid.city,'Paris'); assert.equal(valid.cc,'FR');
});
test('pixel budget caps retina phones without changing CSS framing',()=>{
  for(const [w,h,mobile] of [[390,1046,true],[844,484,true],[1920,1080,false],[4000,3000,false]]){
    const ratio=perf.pixelRatio({width:w,height:h,dpr:3,mobile});
    assert.ok(ratio<= (mobile?1.5:2));
    assert.ok(w*h*ratio*ratio <= (mobile?1500000:3500000)+1);
  }
});
test('quality adapts to sustained slow frames, not pauses or a single stall',()=>{
  const quality=perf.createQualityGovernor(1.5);
  for(let i=0;i<120;i++)quality.sample(16.7);
  quality.sample(2000); assert.equal(quality.ratio,1.5);
  for(let i=0;i<120;i++)quality.sample(35);
  assert.ok(quality.ratio<1.5);
  for(let i=0;i<2000;i++)quality.sample(35);
  assert.ok(quality.ratio>=1); assert.ok(quality.ratio<1.5);
});
test('stationary scenes only redraw after assets, motion or layout change',()=>{
  const gate=perf.createFrameGate();
  assert.equal(gate.shouldDraw(3.3,-1),true);
  for(let i=0;i<120;i++)assert.equal(gate.shouldDraw(3.3,-1),false);
  gate.invalidate(); assert.equal(gate.shouldDraw(3.3,-1),true);
  assert.equal(gate.shouldDraw(3.3,0),true);
  assert.equal(gate.shouldDraw(28.6,64),true);
  assert.equal(gate.shouldDraw(29.05,66),true);
  assert.equal(gate.shouldDraw(29.05,66),false);
});
