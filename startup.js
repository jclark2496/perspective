// Keep entry and local support usable while the rendering module downloads.
(function(){
  const query=new URLSearchParams(location.search);
  if(query.has('capture')||query.has('t'))return;
  const $=id=>document.getElementById(id),field=$('field'),status=$('startup-status'),retry=$('retryload');
  let claimed=false,intent=null,unlockedAudio=null;
  const topics=[...($('entry-topics')?.children||[])];
  const message=text=>{status.textContent=text;status.hidden=!text;};
  $('sound').disabled=true;
  const support=()=>{
    const crisis=window.PerspectiveCore.localIntake(field.value).crisis;
    $('crisis').hidden=!crisis;$('crisis').style.display=crisis?'block':'none';
    document.body.classList.toggle('support',crisis);
    if(crisis)$('stage-status').textContent='Support is available below the experience controls. You don’t have to carry this alone.';
  };
  const submit=(skip,gesture=false)=>{
    if(claimed||(!skip&&!field.value.trim()))return;
    // Keep a real entry tap's audio permission while the larger module downloads.
    // No sources are connected here, so the opening remains silent.
    if(gesture)try{
      unlockedAudio=unlockedAudio||new (window.AudioContext||window.webkitAudioContext)();
      unlockedAudio.resume().catch(()=>{});
    }catch{}
    if(skip)field.value='';
    intent=skip;support();
    message('Getting your view ready…');
  };
  // Restore before the visitor can edit, so a slow module never replaces a newer draft.
  try{
    const saved=JSON.parse(sessionStorage.getItem('perspective_resume')||'null');sessionStorage.removeItem('perspective_resume');
    if(saved&&typeof saved.problem==='string'){
      field.value=saved.problem.slice(0,120);$('go').disabled=!field.value.trim();support();
      if(saved.start===true)submit(!field.value.trim());
    }
  }catch{}
  field.addEventListener('input',()=>{if(!claimed){intent=null;$('go').disabled=!field.value.trim();}});
  field.addEventListener('keydown',e=>{if(!claimed&&e.key==='Enter'){e.preventDefault();submit(false,true);}});
  $('go').addEventListener('click',()=>submit(false,true));
  $('skip').addEventListener('click',()=>submit(true,true));
  // A topic fills the field with its exact label and starts, so it follows the same path as a typed entry.
  for(const topic of topics)topic.addEventListener('click',()=>{
    if(claimed&&$('intro').hidden)return;
    field.value=topic.textContent.trim();$('go').disabled=false;$('go').click();
  });
  if((window.PERSPECTIVE_CONFIG||{}).AI)$('privacy-note').textContent='Words you type are sent to an AI provider to write the first caption. The three choices above never are. You can also continue without typing.';
  document.addEventListener('keydown',e=>{if(!claimed&&e.key==='Escape'){intent=null;message('');}});
  retry.addEventListener('click',()=>{
    try{sessionStorage.setItem('perspective_resume',JSON.stringify({problem:field.value,start:false}));}catch{}
    location.reload();
  });
  const timer=setTimeout(()=>{
    if(claimed)return;
    message('The view is taking longer to load. You can keep writing, or retry.');retry.hidden=false;
  },5000);
  // Visual examples never enter field.value, saved drafts, or submitted data.
  const example=$('entry-example'),intro=$('intro');
  const examples=['What if I fail my boards?','What if I bomb the interview?','I’m nervous about my presentation.',
    'I keep replaying what I said.','I feel like I’m falling behind.'];
  let exampleIndex=0,exampleTimer,swapTimer,examplesStopped=!!field.value||intent!==null;
  const clearExamples=()=>{clearTimeout(exampleTimer);clearTimeout(swapTimer);example.classList.remove('changing');};
  const stopExamples=()=>{examplesStopped=true;clearExamples();};
  const canRotate=()=>!examplesStopped&&!document.hidden&&!intro.hidden&&!intro.inert&&!field.value&&document.activeElement!==field;
  const queueExample=()=>{
    clearExamples();
    if(!canRotate())return;
    exampleTimer=setTimeout(()=>{
      if(!canRotate())return;
      example.classList.add('changing');
      swapTimer=setTimeout(()=>{
        example.classList.remove('changing');
        if(!canRotate())return;
        exampleIndex=(exampleIndex+1)%examples.length;example.textContent=examples[exampleIndex];queueExample();
      },180);
    },5200);
  };
  for(const event of ['focus','pointerdown','input'])field.addEventListener(event,stopExamples);
  for(const id of ['go','skip','locedit'])$(id).addEventListener('click',stopExamples);
  for(const topic of topics)topic.addEventListener('click',stopExamples);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearExamples();else queueExample();});
  queueExample();
  window.PerspectiveEntry={takeAudioContext(){const context=unlockedAudio;unlockedAudio=null;return context;},claim(){
    if(claimed)return null;
    claimed=true;clearTimeout(timer);message('');retry.hidden=true;
    $('sound').disabled=false;
    const pending=intent;intent=null;return pending;
  }};
})();
