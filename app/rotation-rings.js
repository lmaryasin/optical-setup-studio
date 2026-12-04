import {MathUtils,Plane,Quaternion,Raycaster,Vector2,Vector3} from './vendor/three/build/three.module.js';
import {axes,worldDelta} from './rotation.js';

const STEP=5, DIVISIONS=96;
const ns='http://www.w3.org/2000/svg';
function svgNode(tag,attrs,parent){
  const node=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  parent.append(node);return node;
}
const roundPx=n=>n.toFixed(1);
const signed=n=>(n>0?'+':'')+n+'°';
const circleAxes={X:[axes.Y,axes.Z],Y:[axes.Z,axes.X],Z:[axes.X,axes.Y]};
// Ensure increasing path parameter follows a right-handed turn about each displayed axis.
for(const [k,[a,b]] of Object.entries(circleAxes)){
  if(new Vector3().crossVectors(a,b).dot(axes[k])<0)circleAxes[k]=[a,b.clone().negate()];
}

export function makeRotationRings({stage,camera,target,partBasis,preview,save,highlight,readout}){
  const svg=svgNode('svg',{class:'rotation-rings',role:'group','aria-label':'Three-axis rotation handles'},stage);
  svg.style.display='none';
  let enabled=true,axis='Z',space='board',gesture=null,key='',displayed=false;
  const rings={},pivot=new Vector3(),view=new Vector3(),screenCenter=new Vector2();
  const rectSize=new Vector2(),work=new Vector3(),projected=new Vector2();
  const projectionCache=new Array(16),positionCache=new Vector3(Infinity,0,0),basis=new Quaternion();
  const ray=new Raycaster();
  let radius=1,radiusPx=70;
  const project=(p,out)=>{
    work.copy(p).project(camera);
    return out.set((work.x+1)*rectSize.x/2,(1-work.y)*rectSize.y/2);
  };
  for(const name of Object.keys(axes)){
    const group=svgNode('g',{'data-ring':name,tabindex:0,role:'button','aria-label':'Rotate about '+name+' axis in five-degree steps'},svg);
    const back=svgNode('path',{class:'ring-back'},group),front=svgNode('path',{class:'ring-front'},group);
    const ticks=svgNode('path',{class:'ring-ticks'},group),hit=svgNode('path',{class:'ring-hit','data-grip':name},group);
    const handle=svgNode('g',{class:'ring-handle','data-grip':name},group);
    svgNode('circle',{r:11,class:'ring-handle-hit'},handle);svgNode('circle',{r:7.5,class:'ring-disc'},handle);
    svgNode('text',{y:3.2,'text-anchor':'middle'},handle).textContent=name;
    rings[name]={group,back,front,ticks,hit,handle};
    group.addEventListener('pointerenter',()=>{if(!gesture)highlight();});
    group.addEventListener('focus',()=>activate(name));
    group.addEventListener('keydown',e=>{
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
        e.preventDefault();e.stopPropagation();nudge(name,(e.key==='ArrowLeft'?-1:1)*STEP);
      }
    });
  }
  const hub=svgNode('circle',{class:'ring-hub',r:2.6},svg);
  function activate(name){
    axis=name;
    for(const [n,r] of Object.entries(rings))r.group.classList.toggle('is-axis',n===axis);
    for(const b of document.querySelectorAll('[data-spin-axis]'))b.setAttribute('aria-pressed',String(b.dataset.spinAxis===axis));
  }
  function sync(){
    const obj=target();
    if(gesture && obj!==gesture.obj)cancel();
    const show=Boolean(enabled && obj);
    if(show!==displayed){
      svg.style.display=show?'block':'none';readout.hidden=!show;displayed=show;key='';
    }
    if(!show)return;
    obj.getWorldPosition(pivot);camera.updateMatrixWorld();
    const w=stage.clientWidth,h=stage.clientHeight;
    if(space==='part')partBasis(obj,basis);else basis.identity();
    const stamp=obj.uuid+'|'+basis.toArray().join(',')+'|'+w+'|'+h+'|'+camera.projectionMatrix.elements[5]+'|'+camera.aspect;
    const cameraMatrix=camera.matrixWorld.elements;
    if(stamp===key && pivot.equals(positionCache) && cameraMatrix.every((v,i)=>v===projectionCache[i]))return;
    key=stamp;positionCache.copy(pivot);for(let i=0;i<16;i++)projectionCache[i]=cameraMatrix[i];
    rectSize.set(w,h);
    const depth=-work.copy(pivot).applyMatrix4(camera.matrixWorldInverse).z;
    if(depth<=camera.near){svg.style.visibility='hidden';return;}
    svg.style.visibility='visible';
    const mmPerPx=2*depth/(camera.projectionMatrix.elements[5]*Math.max(h,1));
    const bounds=obj.userData.bounds;
    const extent=Math.max(bounds.min.length(),bounds.max.length());
    radiusPx=MathUtils.clamp(extent/mmPerPx+12,Math.min(56,w*.28),Math.max(56,Math.min(148,w*.43,h*.34)));
    radius=mmPerPx*radiusPx;
    view.copy(camera.position).sub(pivot).normalize();
    project(pivot,screenCenter);
    hub.setAttribute('cx',screenCenter.x);hub.setAttribute('cy',screenCenter.y);
    const handles=[];
    for(const [name,r] of Object.entries(rings)){
      const [u,v]=circleAxes[name].map(a=>a.clone().applyQuaternion(basis));
      const at=(t,scale,out)=>{const p=pivot.clone().addScaledVector(u,Math.cos(t)*radius*scale).addScaledVector(v,Math.sin(t)*radius*scale);return project(p,out);};
      const points=[];
      for(let i=0;i<=DIVISIONS;i++)points.push(at(i*2*Math.PI/DIVISIONS,1,new Vector2()));
      let front='',back='',hit='',ticks='';
      const line=(a,b)=>'M'+roundPx(a.x)+' '+roundPx(a.y)+'L'+roundPx(b.x)+' '+roundPx(b.y);
      for(let i=0;i<DIVISIONS;i++){
        const t=(i+.5)*2*Math.PI/DIVISIONS;
        const a=points[i],b=points[i+1],seg=line(a,b);
        if(Math.cos(t)*u.dot(view)+Math.sin(t)*v.dot(view)>=0)front+=seg;else back+=seg;
        // Leave the center available for normal part selection and translation in edge-on views.
        if(a.distanceTo(screenCenter)>radiusPx*.35 && b.distanceTo(screenCenter)>radiusPx*.35)hit+=seg;
      }
      for(let i=0;i<72;i++){
        const t=i*Math.PI/36;
        const outer=at(t,1+(i%6===0?.065:.032),new Vector2());
        ticks+=line(at(t,1,projected),outer);
      }
      r.front.setAttribute('d',front);r.back.setAttribute('d',back);r.hit.setAttribute('d',hit);r.ticks.setAttribute('d',ticks);
      // Choose a rim point away from other rings and keep the letter inside the viewport.
      let label=points[0],score=-Infinity;
      for(let i=0;i<DIVISIONS;i+=3){
        const p=points[i],t=i*2*Math.PI/DIVISIONS;
        const offset=u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t));
        const separation=Math.min(...Object.entries(axes).filter(([k])=>k!==name).map(([,n])=>Math.abs(offset.dot(n.clone().applyQuaternion(basis)))));
        const clearance=Math.min(p.x-12,w-12-p.x,p.y-16,h-34-p.y,...handles.map(h=>p.distanceTo(h)-28));
        const value=Math.min(0,clearance)*3+separation*26+p.distanceTo(screenCenter)/radiusPx*12+offset.dot(view)*4;
        if(value>score){label=p;score=value;}
      }
      handles.push(label);r.handle.setAttribute('transform','translate('+label.x+' '+label.y+')');
    }
    activate(axis);if(!gesture)readout.textContent='Drag a ring · 5° snap';
  }
  function info(obj,name){
    const normal=axes[name].clone();
    if(space==='part')normal.applyQuaternion(partBasis(obj,new Quaternion()));
    return {obj,name,normal,initial:obj.quaternion.clone(),world:obj.getWorldQuaternion(new Quaternion()),parent:obj.parent.getWorldQuaternion(new Quaternion())};
  }
  function nudge(name,deg){
    const obj=target();if(!obj||gesture)return;
    activate(name);const pose=info(obj,name);
    obj.quaternion.copy(worldDelta(pose.world,pose.normal,deg,pose.parent));preview(obj);
    save(obj);readout.textContent=name+' '+signed(deg)+' · 5° snap';
  }
  function radial(e,g){
    const rect=svg.getBoundingClientRect();
    ray.setFromCamera(new Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera);
    const point=ray.ray.intersectPlane(g.plane,new Vector3());
    if(!point || point.sub(g.pivot).lengthSq()<g.radius*g.radius*.014)return null;
    return point.normalize();
  }
  function release(){
    const g=gesture;gesture=null;
    svg.classList.remove('is-dragging');rings[g.name].group.classList.remove('is-dragging');
    if(svg.hasPointerCapture(g.pointer))svg.releasePointerCapture(g.pointer);
    return g;
  }
  function cancel(){
    if(!gesture)return false;
    const g=release();g.obj.quaternion.copy(g.initial);preview(g.obj);
    readout.textContent='Drag a ring · 5° snap';return true;
  }
  svg.addEventListener('pointerdown',e=>{
    const name=e.target.closest('[data-ring]')?.dataset.ring;
    if(!name || e.button!==0 || !e.isPrimary || gesture)return;
    sync();const obj=target();if(!obj)return;
    e.preventDefault();e.stopPropagation();highlight();activate(name);
    const g=info(obj,name),n=g.normal;
    Object.assign(g,{pointer:e.pointerId,pivot:pivot.clone(),plane:new Plane().setFromNormalAndCoplanarPoint(n,pivot),
      radius,scale:radiusPx,last:new Vector2(e.clientX,e.clientY),raw:0,step:0});
    const facing=Math.abs(view.dot(n));
    g.radial=facing>.25?radial(e,g):null;
    g.flat=!g.radial;
    if(g.flat){
      const tangent=new Vector3().crossVectors(n,view).normalize();
      g.tangent=project(pivot.clone().addScaledVector(tangent,radius),new Vector2()).sub(screenCenter).normalize();
    }
    gesture=g;svg.setPointerCapture(e.pointerId);svg.classList.add('is-dragging');rings[name].group.classList.add('is-dragging');
    readout.textContent=name+' 0° · 5° snap';
  });
  function move(e){
    const g=gesture;if(!g || g.pointer!==e.pointerId)return;
    if(target()!==g.obj){cancel();return;}
    e.preventDefault();
    if(g.flat){
      const current=new Vector2(e.clientX,e.clientY);
      g.raw+=MathUtils.radToDeg(current.clone().sub(g.last).dot(g.tangent)/g.scale);g.last.copy(current);
    }else{
      const next=radial(e,g);
      if(!next){g.radial=null;return;}
      if(g.radial)g.raw+=MathUtils.radToDeg(Math.atan2(g.normal.dot(new Vector3().crossVectors(g.radial,next)),g.radial.dot(next)));
      g.radial=next;
    }
    if(Math.abs(g.raw-g.step)<STEP*.54)return;
    const snapped=Math.round(g.raw/STEP)*STEP;
    if(snapped===g.step)return;
    g.step=snapped;g.obj.quaternion.copy(worldDelta(g.world,g.normal,snapped,g.parent));preview(g.obj);
    readout.textContent=g.name+' '+signed(snapped)+' · 5° snap';
  }
  svg.addEventListener('pointermove',move);
  svg.addEventListener('pointerup',e=>{
    if(gesture?.pointer!==e.pointerId)return;
    move(e);if(!gesture)return;
    const g=release();
    if(g.step%360!==0)save(g.obj);else{g.obj.quaternion.copy(g.initial);preview(g.obj);}
  });
  for(const type of ['pointercancel','lostpointercapture'])svg.addEventListener(type,e=>{if(e.pointerId===gesture?.pointer)cancel();});
  // Keep a second finger or mouse wheel from starting a camera/part drag mid-rotation.
  stage.addEventListener('pointerdown',e=>{
    if(gesture && e.pointerId!==gesture.pointer){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  stage.addEventListener('wheel',e=>{if(gesture){e.preventDefault();e.stopImmediatePropagation();}},{capture:true,passive:false});
  window.addEventListener('blur',cancel);
  return {sync,nudge,cancel,activate,get space(){return space;},
    setSpace(value){cancel();space=value==='part'?'part':'board';key='';sync();},
    envelope(){
      if(!displayed || svg.style.visibility==='hidden')return null;
      const rect=stage.getBoundingClientRect(),r=radiusPx*1.13+10;
      const x=rect.left+screenCenter.x,y=rect.top+screenCenter.y;
      return {left:x-r,right:x+r,top:y-r,bottom:y+r};
    },
    get axis(){return axis;},get dragging(){return Boolean(gesture);},
    get enabled(){return enabled;},setEnabled(value){cancel();enabled=value;key='';sync();}};
}
