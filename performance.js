(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports)module.exports=api;
  else root.PerspectivePerf=api;
})(typeof window==='object'?window:globalThis,function(){
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  function tilePlan(lat,lon,requestedZoom,coarse=false){
    const baseZoom=requestedZoom-2,baseN=2**baseZoom;
    const fx=(lon+180)/360*baseN;
    const fy=(1-Math.asinh(Math.tan(clamp(lat,-85.051128,85.051128)*Math.PI/180))/Math.PI)/2*baseN;
    const scale=coarse?1:2,z=baseZoom+(coarse?0:1),n=3*scale,nz=2**z;
    const x0=Math.round(fx-1.5)*scale,y0=clamp(Math.round(fy-1.5),0,baseN-3)*scale;
    const tiles=[];
    for(let j=0;j<n;j++)for(let i=0;i<n;i++)tiles.push({i,j,x:((x0+i)%nz+nz)%nz,y:y0+j,
      distance:(x0+i+0.5-fx*scale)**2+(y0+j+0.5-fy*scale)**2});
    tiles.sort((a,b)=>a.distance-b.distance);
    return {x0,y0,z,n,tiles};
  }
  function settleWithin(promise,ms,fallback=null){
    return new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(fallback),ms);
      Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value);},()=>{clearTimeout(timer);resolve(fallback);});
    });
  }
  function createImageLoader({limit=6,timeoutMs=4000,ImageClass=Image,cacheSize=48}={}){
    const waiting=[],pending=new Map(),cache=new Map();let active=0;
    function pump(){
      while(active<limit && waiting.length){
        const job=waiting.shift(),im=new ImageClass();active++;
        let done=false;
        const finish=(error)=>{
          if(done)return;done=true;clearTimeout(timer);im.onload=im.onerror=null;
          pending.delete(job.url);active--;
          if(error){im.src='';job.reject(error);}
          else {cache.set(job.url,im);while(cache.size>cacheSize)cache.delete(cache.keys().next().value);job.resolve(im);}
          pump();
        };
        const timer=setTimeout(()=>finish(new Error('Image timed out')),timeoutMs);
        im.crossOrigin='anonymous';im.decoding='async';
        im.onload=()=>finish();im.onerror=()=>finish(new Error('Image unavailable'));
        im.src=job.url;
      }
    }
    return function load(url,priority=0){
      if(cache.has(url))return Promise.resolve(cache.get(url));
      if(pending.has(url))return pending.get(url);
      let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});
      pending.set(url,promise);waiting.push({url,resolve,reject,priority});
      waiting.sort((a,b)=>b.priority-a.priority);pump();return promise;
    };
  }
  const validLocation=g=>g && typeof g.lat==='number' && typeof g.lon==='number' && Number.isFinite(g.lat) && Number.isFinite(g.lon) && Math.abs(g.lat)<=85 && Math.abs(g.lon)<=180;
  async function guessLocation({fetcher=fetch,storage,timeoutMs=1200}={}){
    if(storage===undefined){try{storage=sessionStorage;}catch{storage=null;}}
    try{const cached=JSON.parse(storage?.getItem('perspective_ipgeo')||'null');if(validLocation(cached))return cached;}catch{}
    for(const url of ['https://ipwho.is/']){ // free for non-commercial use, no key; failure asks for a starting place
      const controller=new AbortController();
      try{
        const raw=await settleWithin(Promise.resolve().then(()=>fetcher(url,{signal:controller.signal})).then(r=>r.ok?r.json():null),timeoutMs);
        if(!raw || raw.error || raw.success===false || raw.latitude==null || raw.longitude==null || raw.latitude==='' || raw.longitude==='')continue;
        const g={lat:Number(raw.latitude),lon:Number(raw.longitude),city:raw.city,region:raw.region,country:raw.country_name||raw.country,cc:raw.country_code};
        if(validLocation(g)){try{storage?.setItem('perspective_ipgeo',JSON.stringify(g));}catch{}return g;}
      }finally{controller.abort();}
    }
    return null;
  }
  function pixelRatio({width,height,dpr=1,mobile=false}){
    return Math.min(dpr,mobile?1.5:2,Math.sqrt((mobile?1500000:3500000)/Math.max(1,width*height)));
  }
  function createQualityGovernor(initial){
    let ratio=initial,count=0,sum=0,cooldown=0;
    return {get ratio(){return ratio;},sample(ms){
      if(!Number.isFinite(ms)||ms<=0||ms>150){count=0;sum=0;return ratio;}
      cooldown=Math.max(0,cooldown-ms);sum+=ms;count++;
      if(count>=120){
        if(cooldown===0 && sum/count>26 && ratio>1){ratio=Math.max(1,ratio-0.25);cooldown=8000;}
        count=0;sum=0;
      }
      return ratio;
    }};
  }
  function createFrameGate(){
    let dirty=true,lastL,lastT;
    return {invalidate(){dirty=true;},shouldDraw(L,t){
      if(!dirty && L===lastL && t===lastT)return false;
      dirty=false;lastL=L;lastT=t;return true;
    }};
  }
  return {tilePlan,settleWithin,createImageLoader,guessLocation,pixelRatio,createQualityGovernor,createFrameGate};
});
