const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Core = require('../experience');
const source = fs.readFileSync(require.resolve('../app.js'),'utf8');
const params = source.slice(source.indexOf('// ---------- params'),source.indexOf('// ---------- constants'));
const schedule = source.slice(source.indexOf('// ---------- the move:'),source.indexOf('// ---------- authored copy'));

for (const settings of [
  {name:'a device requesting reduced motion',system:true,saved:null},
  {name:'an old saved Motion off preference',system:false,saved:'off'},
  {name:'unavailable browser storage',system:true,blocked:true},
]) {
  test(`the full camera journey plays with ${settings.name}`,()=>{
    const journey = vm.runInNewContext(`${params}\n${schedule}\nSCHED = buildSchedule(Core.QUIET.lines,Core.QUIET.home); ({Lat,SCHED,returnDuration})`,{
      window:{PerspectiveCore:Core,PerspectivePerf:{},localStorage:{getItem(){
        if(settings.blocked)throw Error('Storage unavailable');
        return settings.saved;
      }}},
      matchMedia:query=>({matches:query.includes('reduced-motion') ? settings.system : false}),
      document:{body:{classList:{toggle(){}}}},location:{search:''},URLSearchParams,
      innerWidth:390,innerHeight:844,L0:3.3,uiStep:'run',clamp:(x,a,b)=>Math.min(b,Math.max(a,x)),
    });
    const {Lat,SCHED,returnDuration} = journey;
    const travelTime = (SCHED.holds[0][1] + SCHED.holds[1][0]) / 2;
    assert.equal(Lat(travelTime,null),SCHED.out(travelTime),'Travel interpolates rather than switching to still frames');
    assert.ok(Lat(travelTime,null)>Lat(SCHED.holds[0][1],null));
    const returnAt = SCHED.tEnd + 1.5;
    const start = Lat(returnAt,returnAt);
    assert.equal(returnDuration(),13,'The full return remains animated');
    assert.ok(Lat(returnAt+3,returnAt)<start);
    assert.equal(Lat(returnAt+returnDuration(),returnAt),3.3);
  });
}
