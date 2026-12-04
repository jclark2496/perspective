// Geographic camera and art direction for the optional night preview.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
export const NIGHT_HANDOFF_END=6.5;
export function nightCamera(L,lat,height,fov){
  // Same ground scale and vertical field of view as the Three.js camera.
  const metresPerPixel=2*10**L*Math.tan(fov*Math.PI/360)/Math.max(1,height);
  const zoom=Math.log2(40075016.686*Math.cos(clamp(lat,-85,85)*Math.PI/180)/(512*metresPerPixel));
  const level=1-smooth(3.5,5.1,L);
  return {zoom:clamp(zoom,0,18),pitch:54*level,bearing:level?-18*level:0,opacity:1-smooth(5.85,NIGHT_HANDOFF_END,L)};
}

export function nightStyle(){
  const road=(id,color,width,opacity,blur=0,filter)=>({id,type:'line',source:'world','source-layer':'transportation',
    minzoom:5,filter:filter||['match',['get','class'],['motorway','trunk','primary','secondary','tertiary'],true,false],
    layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-width':width,'line-opacity':opacity,'line-blur':blur}});
  const z=(...stops)=>['interpolate',['exponential',1.5],['zoom'],...stops];
  return {
    version:8,
    sources:{world:{type:'vector',url:'https://tiles.openfreemap.org/planet'}},
    light:{anchor:'viewport',color:'#c4d5e7',intensity:.48,position:[1.3,210,38]},
    layers:[
      {id:'midnight',type:'background',paint:{'background-color':'#07131f'}},
      {id:'land',type:'fill',source:'world','source-layer':'landcover',paint:{'fill-color':'#0b1a26','fill-opacity':.55}},
      {id:'neighborhoods',type:'fill',source:'world','source-layer':'landuse',paint:{'fill-color':'#112333','fill-opacity':.48}},
      {id:'water',type:'fill',source:'world','source-layer':'water',paint:{'fill-color':'#030b15'}},
      {id:'rivers',type:'line',source:'world','source-layer':'waterway',paint:{'line-color':'#030b15','line-width':z(6,.2,12,1.8,16,5)}},
      road('avenue-halo','#d9a365',z(5,2,10,4,14,10,17,20),.15,4),
      road('neighborhood-glow','#a38c70',z(11,.15,14,.65,17,2.8),z(10,0,12,.38,16,.6),0,
        ['match',['get','class'],['minor','service'],true,false]),
      road('avenues','#ba9b70',z(5,.2,9,.55,13,1.1,16,2.8,18,7),.8,.1),
      road('highways','#e0ba7d',z(5,.28,9,.7,13,1.6,16,3.4,18,9),.85,.15,
        ['match',['get','class'],['motorway','trunk'],true,false]),
      {id:'buildings',type:'fill-extrusion',source:'world','source-layer':'building',minzoom:13,
        filter:['!=',['get','hide_3d'],true],paint:{
          'fill-extrusion-color':['interpolate',['linear'],['coalesce',['get','render_height'],6],0,'#223545',50,'#30485c',180,'#4a6275',350,'#617789'],
          'fill-extrusion-height':['coalesce',['get','render_height'],6],
          'fill-extrusion-base':['coalesce',['get','render_min_height'],0],
          'fill-extrusion-opacity':.95,'fill-extrusion-vertical-gradient':true,
        }},
    ],
  };
}
