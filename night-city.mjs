import {nightCamera,nightStyle,NIGHT_HANDOFF_END} from './night-model.mjs';

// Default geographic renderer. No concern text or location name enters the map service.
export async function createNightCity({lat,lon,mobile,fov,onFailure=()=>{}}){
  const gl=await import('./vendor/maplibre/maplibre-gl.mjs');
  const sheet=document.createElement('link');
  sheet.rel='stylesheet';sheet.href='vendor/maplibre/maplibre-gl.css';document.head.append(sheet);
  const host=document.createElement('div');host.id='night-city';host.setAttribute('aria-hidden','true');
  document.getElementById('vignette').before(host);
  const credit=document.createElement('div');credit.id='night-credit';credit.hidden=true;
  for(const [label,href] of [['© OpenMapTiles','https://openmaptiles.org/'],['© OpenStreetMap','https://www.openstreetmap.org/copyright']]){
    const a=document.createElement('a');a.textContent=label;a.href=href;a.target='_blank';a.rel='noopener noreferrer';credit.append(a);
  }
  document.body.append(credit);
  let map,disposed=false,lastL=null,lastSize='',visible=false,lastRatio=0;
  const ratio=Math.min(devicePixelRatio,mobile?1.35:1.75,Math.sqrt(1600000/(innerWidth*innerHeight)));
  const initial=nightCamera(3.3,lat,innerHeight,fov);
  const dispose=()=>{if(disposed)return;disposed=true;map?.remove();host.remove();credit.remove();sheet.remove();};
  try{
    gl.setWorkerCount(mobile?1:2);
    map=new gl.Map({container:host,style:nightStyle(),center:[((lon+180)%360+360)%360-180,lat],
      zoom:initial.zoom,pitch:initial.pitch,bearing:initial.bearing,
      interactive:false,attributionControl:false,logoControl:false,
      pixelRatio:ratio,fadeDuration:0,refreshExpiredTiles:false,maxTileCacheSize:80,
      canvasContextAttributes:{antialias:!mobile},
      transformRequest:url=>({url,credentials:'omit'}),
    });
    map.setVerticalFieldOfView(fov);
    map.getCanvas().removeAttribute('tabindex');
    const loaded=await new Promise(resolve=>{
      let finished=false;
      const finish=ok=>{if(finished)return;finished=true;clearTimeout(timer);resolve(ok);};
      const timer=setTimeout(()=>finish(false),5500);
      // MapLibre also fires load when every visible tile has failed. Require
      // actual geographic features, while permitting some missing tiles.
      map.once('load',()=>finish(map.queryRenderedFeatures().length>0));
      map.once('webglcontextlost',()=>{
        if(disposed)return;
        if(!finished)finish(false);
        else {dispose();onFailure();}
      });
      map.on('error',()=>{});
    });
    if(!loaded){dispose();return null;}
    host.classList.add('ready');
    return {
      get available(){return !disposed;},
      endAltitude:NIGHT_HANDOFF_END,
      update(L,view){
        if(disposed || document.hidden)return;
        const c=nightCamera(L,lat,innerHeight,view.fov),size=`${innerWidth}:${innerHeight}:${view.fov}`;
        const show=c.opacity>.001;
        if(show!==visible){visible=show;host.style.visibility=show?'visible':'hidden';credit.hidden=!show;}
        if(!show)return c.opacity;
        host.style.opacity=String(c.opacity);
        const nextRatio=Math.min(ratio,view.pixelRatio||ratio,Math.sqrt(1600000/(innerWidth*innerHeight)));
        if(nextRatio!==lastRatio){map.setPixelRatio(nextRatio);lastRatio=nextRatio;}
        if(size!==lastSize){map.resize();map.setVerticalFieldOfView(view.fov);lastSize=size;lastL=null;}
        if(lastL!==L){map.jumpTo({zoom:c.zoom,pitch:c.pitch,bearing:c.bearing});lastL=L;}
        return c.opacity;
      },
      dispose,
    };
  }catch(error){dispose();console.warn('Night map unavailable:',error.message);return null;}
}
