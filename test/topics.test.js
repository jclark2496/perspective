const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Core=require('../experience');

const withEnv=async(env,fn)=>{
  const keys=['LINES_PROVIDER','ANTHROPIC_API_KEY','XAI_API_KEY','SATELLITE','GOOGLE_3D','GOOGLE_MAPS_KEY'],saved={};
  for(const k of keys){saved[k]=process.env[k];delete process.env[k];}
  Object.assign(process.env,env);
  try{return await fn();}finally{for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
};

test('the three buttons on the opening match the authored topics exactly',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const labels=[...html.matchAll(/class="topic" type="button">([^<]+)</g)].map(m=>m[1]);
  assert.deepEqual(labels,Core.TOPICS.map(t=>t.label));
});

test('each topic has its own first three captions and the shared ending',()=>{
  const seen=new Set();
  for(const t of Core.TOPICS){
    const copy=Core.resolveCopy(t.label);
    assert.equal(copy.provider,'topic');
    assert.deepEqual(copy.lines,t.lines);
    assert.ok(copy.lines.slice(0,3).every(Boolean));
    assert.ok(!seen.has(copy.lines[0]));seen.add(copy.lines[0]);
    assert.deepEqual(copy.home,Core.STATIC.home);
    assert.equal(Core.localIntake(t.label).thing,t.thing);
  }
});

test('an AI response can never replace a topic caption',()=>{
  const t=Core.TOPICS[0];
  const copy=Core.resolveCopy(t.label,{},{lines:['Something else entirely'],severity:'medium',provider:'anthropic'});
  assert.equal(copy.lines[0],t.lines[0]);
});

test('crisis wording still wins over everything',()=>{
  assert.equal(Core.resolveCopy('I want to die',{},{},false).crisis,true);
});

test('AI is off unless a provider is named and its key is set',async()=>{
  const lines=()=>{delete require.cache[require.resolve('../api/lines')];return require('../api/lines');};
  await withEnv({ANTHROPIC_API_KEY:'k'},()=>assert.equal(lines().pickProvider(),'static'));
  await withEnv({LINES_PROVIDER:'anthropic'},()=>assert.equal(lines().pickProvider(),'static'));
  await withEnv({LINES_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'k'},()=>assert.equal(lines().pickProvider(),'anthropic'));
  await withEnv({LINES_PROVIDER:'xai',XAI_API_KEY:'k'},()=>assert.equal(lines().pickProvider(),'xai'));
});

test('a topic never calls an AI provider, even when one is configured',async()=>{
  const realFetch=global.fetch;let called=false;
  global.fetch=async()=>{called=true;throw new Error('no network in tests');};
  try{
    await withEnv({LINES_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'k'},async()=>{
      const {getLines,getIntake}=require('../api/lines');
      const t=Core.TOPICS[1];
      const res=await getLines({problem:t.label,place:'Dallas, Texas'});
      assert.equal(res.provider,'topic');assert.deepEqual(res.lines,t.lines);
      assert.equal((await getIntake({problem:t.label})).thing,t.thing);
    });
  }finally{global.fetch=realFetch;}
  assert.equal(called,false);
});

test('the browser config exposes no Maps key unless satellite and Google 3D are both on',async()=>{
  const {clientConfig}=require('../server');
  await withEnv({GOOGLE_MAPS_KEY:'k'},()=>assert.deepEqual(clientConfig(),{AI:false,SATELLITE:false,GOOGLE_MAPS_KEY:''}));
  await withEnv({GOOGLE_MAPS_KEY:'k',GOOGLE_3D:'on'},()=>assert.equal(clientConfig().GOOGLE_MAPS_KEY,''));
  await withEnv({GOOGLE_MAPS_KEY:'k',SATELLITE:'on'},()=>assert.equal(clientConfig().GOOGLE_MAPS_KEY,''));
  await withEnv({GOOGLE_MAPS_KEY:'k',SATELLITE:'on',GOOGLE_3D:'on'},()=>assert.equal(clientConfig().GOOGLE_MAPS_KEY,'k'));
});
