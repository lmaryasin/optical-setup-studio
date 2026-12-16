import * as THREE from './vendor/three/build/three.module.js';
import {opticalElement,traceRay,sampleBeam,findFocus} from './optics.js';

const $=id=>document.getElementById(id);
const standardNames=['Laser','Lens 1','Prism 1','Prism 2','Lens 2','Mirror','Camera'];
const endings={'target':'Reached target','target back':'Hit target back',escaped:'Escaped the modeled optics',detected:'Reached the active sensor',board:'Hit the breadboard','outside sensor':'Reached the camera outside its active area','camera back':'Hit the back of the camera','mirror back':'Hit the back of the mirror','prism edge':'Stopped at an ambiguous prism edge','interaction limit':'Stopped at the interaction limit'};

function setOptions(select,items,chosen){
  const key=JSON.stringify(items);
  if(select.dataset.items!==key){
    select.replaceChildren(...items.map(([value,label])=>new Option(label,String(value))));
    select.dataset.items=key;
  }
  select.disabled=items.length===0;
  if(chosen!=null)select.value=String(chosen);
}

// Suppress negative zero when a centered hit has only round-off error.
const mm3 = value => (Math.abs(value)<0.0005 ? 0 : value).toFixed(3);
function plotSensor(sensor,hits,chief){
  const canvas=$('raySpot'),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  ctx.fillStyle='#14232b';ctx.fillRect(0,0,w,h);
  if(!sensor)return;
  const scale=Math.min((w-24)/sensor.activeWidth,(h-16)/sensor.activeHeight);
  const px=x=>w/2+x*scale,py=y=>h/2-y*scale;
  ctx.fillStyle='#223842';ctx.fillRect(px(-sensor.activeWidth/2),py(sensor.activeHeight/2),sensor.activeWidth*scale,sensor.activeHeight*scale);
  ctx.strokeStyle='#4f707b';ctx.beginPath();ctx.moveTo(px(-sensor.activeWidth/2),h/2);ctx.lineTo(px(sensor.activeWidth/2),h/2);
  ctx.moveTo(w/2,py(sensor.activeHeight/2));ctx.lineTo(w/2,py(-sensor.activeHeight/2));ctx.stroke();
  for(const spot of hits){ctx.fillStyle=spot===chief?'#fff6d7':'#ffa86b';ctx.beginPath();ctx.arc(px(spot.x),py(spot.y),spot===chief?3:2,0,Math.PI*2);ctx.fill();}
}
function line(color,opacity,dashed=false){
  const options={color,transparent:opacity<1,opacity,depthWrite:false,toneMapped:false};
  const material=dashed?new THREE.LineDashedMaterial({...options,dashSize:5,gapSize:4}):new THREE.LineBasicMaterial(options);
  const result=new THREE.LineSegments(new THREE.BufferGeometry(),material);result.frustumCulled=false;return result;
}
function segments(line,positions){
  const geom=line.geometry;let attr=geom.getAttribute('position');
  if(!attr || attr.count!==positions.length/3){geom.dispose();line.geometry=new THREE.BufferGeometry();
    attr=new THREE.Float32BufferAttribute(positions,3);line.geometry.setAttribute('position',attr);
  }else{attr.array.set(positions);attr.needsUpdate=true;}
  line.visible=positions.length>0;if(line.visible && line.material.isLineDashedMaterial)line.computeLineDistances();
}
function addPath(array,points){for(let i=1;i<points.length;i++)array.push(...points[i-1].toArray(),...points[i].toArray());}

export function createRayPanel({scene,stage,context,change,inspect}){
  const chiefLine=line(0xff994d,1),marginal=line(0xfaa46b,.35),guide=line(0x39dbce,.94,true);
  const focusDot=new THREE.Mesh(new THREE.SphereGeometry(2,12,8),new THREE.MeshBasicMaterial({color:0xffe8a3,toneMapped:false}));
  focusDot.visible=false;scene.add(chiefLine,marginal,guide,focusDot);
  const irLines=[line(0x00bcd9,1),line(0xff781c,1),line(0x9950fa,1),line(0x9950fa,.9,true)];
  scene.add(...irLines);
  const shaft=new THREE.CylinderGeometry(1.45,1.45,1,12),beamPool=[];
  const beamMaterials=irLines.map(l=>new THREE.MeshBasicMaterial({color:l.material.color,toneMapped:false}));
  function drawBeam(pair,color,i){
    const mesh=beamPool[i]??=new THREE.Mesh(shaft,beamMaterials[color]);
    if(!mesh.parent)scene.add(mesh);
    mesh.visible=true;mesh.material=beamMaterials[color];
    mesh.position.lerpVectors(pair[0],pair[1],.5);
    mesh.scale.y=pair[0].distanceTo(pair[1]);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),pair[1].clone().sub(pair[0]).normalize());
  }
  function traceIR(sources,items,byId){
    const paths=[[],[],[],[]],report=[],seen=new Map();
    for(const source of sources){
      const cube=items.find(e=>e.type==='splitter');
      const modes=cube?[false,true]:[false];
      for(const transmit of modes){
        const ray=traceRay(source.center,source.normal,items.map(e=>e===cube?{...e,transmit}:e),1500);
        const split=ray.events.findIndex(e=>e.type==='splitter');
        if(split<0&&transmit)continue;
        const last=ray.events.at(-1);
        const end=ray.end==='target'?byId.get(last.uid).label+' ('+mm3(Math.hypot(last.x,last.y))+' mm off center)':ray.end;
        report.push(source.label+' · '+(split<0?'':transmit?'T → ':'R → ')+end);
        for(let j=1;j<ray.vertices.length;j++){
          if(transmit&&j<=split+1)continue;
          const pair=ray.vertices.slice(j-1,j+1);
          const key=pair.flatMap(v=>v.toArray().map(k=>Math.round(k*1e5))).join(',');
          const prior=seen.get(key);
          seen.set(key,{pair,color:prior?(byId.get(last?.uid)?.label==='Spare port'?3:2):source.wave===1550?0:1});
        }
      }
    }
    let i=0;
    for(const {pair,color} of seen.values()){
      if(color===3)addPath(paths[color],pair);else drawBeam(pair,color,i++);
    }
    irLines.forEach((l,i)=>segments(l,paths[i]));
    $('rayResult').replaceChildren(...report.map(t=>{const div=document.createElement('div');div.textContent=t;return div;}));
  }
  let pending=false,annotations=[];
  const projected=new THREE.Vector3();
  function labels(camera){
    for(const a of annotations){
      projected.copy(a.point);projected.y+=a.offset||19;projected.project(camera);
      a.span.hidden=projected.z < -1 || projected.z>1 || Math.abs(projected.x)>.98 || Math.abs(projected.y)>.94;
      a.span.style.transform='translate('+((projected.x+1)*stage.clientWidth/2)+'px,'+((1-projected.y)*stage.clientHeight/2)+'px) translate(-50%,-100%)';
    }
  }
  function update(){
    pending=false;
    const {state,groups,catalog,board,camera}=context(),settings=state.rays||{};
    const items=[],byId=new Map(),stations=new Map();
    const enabled=Boolean(board && settings.enabled);
    const showGuide=Boolean(state.example && settings.guide),showLabels=Boolean(state.example && settings.labels);
    $('rayOn').checked=enabled;$('rayOn').disabled=!board;$('rayGuide').checked=showGuide;$('rayLabels').checked=showLabels;
    $('rayGuideControls').hidden=!state.example;
    $('raySensorBlock').hidden=true;$('rayTraceDetails').hidden=true;$('rayFocus').textContent='';
    for(const part of state.parts){
      const spec=catalog.get(part.comp),g=groups.get(part.uid);
      if(!spec?.optics || !g)continue;
      const f=g.userData.referenceFrame;f.updateWorldMatrix(true,false);
      const e=opticalElement(part.uid,spec.optics,f.matrixWorld,part.opticalSettings);
      e.label=part.station||spec.part_number+' #'+part.uid;byId.set(e.uid,e);items.push(e);
      if(part.station)stations.set(part.station,e);
    }
    const sources=items.filter(e=>e.type==='source'),cameras=items.filter(e=>e.type==='camera');
    const source=sources.find(e=>e.uid===settings.source)||sources[0],sensor=cameras.find(e=>e.uid===settings.camera)||cameras[0];
    for(const [select,opts,item] of [[ $('raySource'),sources,source ],[ $('rayCamera'),cameras,sensor ]])setOptions(select,opts.map(e=>[e.uid,e.label]),item?.uid);
    const d=Number.isFinite(settings.diameter) && settings.diameter>0?settings.diameter:source?.diameter||.59;
    if(document.activeElement!==$('rayDiameter'))$('rayDiameter').value=d;
    $('rayConfig').hidden=!enabled;
    const stationSelect=$('rayStation');
    const dual=state.example==='dual-ir'||sources.some(e=>e.wave)||items.some(e=>e.type==='splitter');
    const names=dual?Array.from(stations.keys()):standardNames;
    $('irNote').hidden=!dual;
    $('irName').hidden=$('irSize').hidden=state.example!=='dual-ir';
    $('rayGuide').parentElement.hidden=dual;
    $('rayConfig').hidden=dual||!enabled;
    if(state.example)setOptions(stationSelect,[['','Choose a station…'],...names.filter(name=>stations.has(name)).map(name=>[stations.get(name).uid,name])],'');
    const intended=[];
    if(showGuide&&!dual){for(let i=1;i<names.length;i++){const a=stations.get(names[i-1]),b=stations.get(names[i]);if(a&&b)addPath(intended,[a.center,b.center]);}}
    segments(guide,intended);
    for(const a of annotations)a.span.remove();annotations=[];
    if(showLabels){for(const [name,e] of stations){const span=document.createElement('span');span.className='ray-tag';span.textContent=name;stage.append(span);annotations.push({span,point:e.center,offset:dual?55:19});}labels(camera);}
    const primary=[],others=[];focusDot.visible=false;
    for(const l of [...beamPool,...irLines])l.visible=false;
    if(dual&&enabled){
      traceIR(sources,items,byId);
      if(!source)$('rayResult').textContent='No laser source.';
    }else if(!enabled || !source){
      $('rayResult').textContent=!board?'Choose a breadboard or open an example.':enabled?'Add an N-LHP-111 laser to trace a beam.':'Simulation off.';
    }else{
      const boardFace={uid:0,type:'board',center:new THREE.Vector3(),normal:new THREE.Vector3(0,1,0),right:new THREE.Vector3(1,0,0),up:new THREE.Vector3(0,0,1),width:board.W,height:board.L,radius:board.meta.circular?board.W/2:undefined};
      const rays=sampleBeam(source,[...items,boardFace],d/2,4*Math.hypot(board.W,board.L));
      const chief=rays[0];addPath(primary,chief.vertices);for(const r of rays.slice(1))addPath(others,r.vertices);
      const last=chief.events.at(-1),cameraHit=last?.type==='camera';
      $('rayResult').textContent=endings[chief.end]+(cameraHit?' · x '+mm3(last.x)+' / y '+mm3(last.y)+' mm':'')+'.';
      $('rayTraceDetails').hidden=!chief.events.length;
      $('rayEvents').replaceChildren(...chief.events.map(e=>{const li=document.createElement('li');li.textContent=(byId.get(e.uid)?.label||'Breadboard')+' · '+({TIR:'total internal reflection',enter:'refraction in',exit:'refraction out',mirror:'reflection',lens:'thin lens',detected:'sensor hit'}[e.kind]||e.kind);return li;}));
      const focus=findFocus(rays);
      if(focus){focusDot.visible=true;focusDot.position.copy(focus.point);$('rayFocus').textContent='Geometric waist '+focus.distance.toFixed(2)+' mm after '+byId.get(focus.uid).label+' · RMS radius '+focus.rms.toFixed(3)+' mm.';}
      if(sensor){
        const hits=rays.map(r=>r.events.at(-1)).filter(e=>e?.uid===sensor.uid&&e.kind==='detected');
        let text=hits.length+' / '+rays.length+' rays on sensor';
        if(hits.length){const x=hits.reduce((s,e)=>s+e.x,0)/hits.length,y=hits.reduce((s,e)=>s+e.y,0)/hits.length;
          const rms=Math.sqrt(hits.reduce((s,e)=>s+(e.x-x)**2+(e.y-y)**2,0)/hits.length);
          text+=' · centroid ('+mm3(x)+', '+mm3(y)+') mm · RMS radius '+rms.toFixed(3)+' mm';}
        $('raySensorBlock').hidden=false;$('rayHits').textContent=text;
        $('rayPlane').textContent=sensor.activeWidth+' × '+sensor.activeHeight+' mm · assumed sensor plane';
        plotSensor(sensor,hits,chief.events.at(-1));
      }
    }
    segments(chiefLine,primary);segments(marginal,others);
  }
  function schedule(){if(!pending){pending=true;requestAnimationFrame(update);}}
  for(const [id,key] of [['rayOn','enabled'],['rayGuide','guide'],['rayLabels','labels']])$(id).onchange=e=>change(key,e.target.checked);
  $('rayStation').onchange=e=>{if(e.target.value)inspect(Number(e.target.value));};
  $('rayDiameter').onchange=e=>{if(e.target.reportValidity())change('diameter',e.target.valueAsNumber);else schedule();};
  $('raySource').onchange=e=>change('source',Number(e.target.value));
  $('rayCamera').onchange=e=>change('camera',Number(e.target.value));
  return {schedule,labels};
}
