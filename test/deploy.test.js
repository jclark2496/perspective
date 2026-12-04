const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('../server');
const {smoke}=require('../deploy/smoke');
const revision='b'.repeat(40);

async function setup(t) {
  const server=createServer({revision});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>{server.closeAllConnections(); return new Promise(resolve=>server.close(resolve));});
  return {origin:`http://127.0.0.1:${server.address().port}`};
}
test('release smoke verifies the open opening, the topics and runtime assets',async t=>{
  const {origin}=await setup(t);
  await smoke(origin,revision);
  const response=await fetch(origin+'/healthz');
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{ok:true,revision});
});
test('release smoke rejects a stale deployment',async t=>{
  const {origin}=await setup(t);
  await assert.rejects(smoke(origin,'c'.repeat(40)));
});
test('release smoke fails if a Google Maps key would be exposed',async t=>{
  const saved={...process.env};
  Object.assign(process.env,{SATELLITE:'on',GOOGLE_3D:'on',GOOGLE_MAPS_KEY:'test-key'});
  t.after(()=>{for(const k of ['SATELLITE','GOOGLE_3D','GOOGLE_MAPS_KEY'])if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});
  const {origin}=await setup(t);
  await assert.rejects(smoke(origin,revision),/Google Maps key is exposed/);
});
