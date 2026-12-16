// Geometrical optics, in mm. Only components with declared optical surfaces participate.
import {Vector3, Matrix4} from './vendor/three/build/three.module.js';

const EPS = 1e-6;
const vec = a => new Vector3().fromArray(a);

// Build orthonormal optical frames from the same catalog frame used by the ruler.
export function opticalElement(uid, spec, matrix, settings = {}) {
  const center = vec(spec.center).applyMatrix4(matrix);
  const normal = vec(spec.normal).transformDirection(matrix);
  const up = vec(spec.up).transformDirection(matrix);
  const right = new Vector3().crossVectors(up, normal).normalize();
  up.crossVectors(normal, right).normalize();
  if (spec.type === 'camera' && Number.isFinite(settings.sensorDepth))
    center.addScaledVector(normal, -Math.max(0, settings.sensorDepth));
  const basis = new Matrix4().makeBasis(right, up, normal).setPosition(center);
  return {...spec, uid, center, normal, up, right, inverse:basis.clone().invert(),
    focalLength: Number.isFinite(settings.focalLength) && settings.focalLength !== 0 ? settings.focalLength : spec.focalLength};
}

export function refract(direction, outward, entering, index) {
  const n = outward.clone().multiplyScalar(entering ? 1 : -1);
  const eta = entering ? 1/index : index;
  const cosine = -direction.dot(n);
  const k = 1 - eta*eta*(1-cosine*cosine);
  if (k < -1e-12) return {kind:'TIR', direction:direction.clone().reflect(n).normalize()};
  return {kind:entering?'enter':'exit',direction:direction.clone().multiplyScalar(eta)
    .addScaledVector(n,eta*cosine-Math.sqrt(Math.max(0,k))).normalize()};
}

// Right-angle prism: x≤a, y≤a, x+y≥0, |z|≤a in the local optical frame.
// This defines finite faces including both end caps; bevels are omitted.
const prismNormals = [[1,0,0],[0,1,0],[-Math.SQRT1_2,-Math.SQRT1_2,0],[0,0,1],[0,0,-1]].map(vec);
function prismHit(element, origin, direction) {
  const o=origin.clone().applyMatrix4(element.inverse);
  const d=direction.clone().transformDirection(element.inverse);
  const a=element.side/2;
  let best=null;
  for (const [i,n] of prismNormals.entries()) {
    const den=d.dot(n);
    if (Math.abs(den)<EPS) continue;
    const t=((i===2?0:a)-o.dot(n))/den;
    if (t<=EPS || (best && t>best.t+EPS)) continue;
    const p=o.clone().addScaledVector(d,t);
    if (prismNormals.some((v,j)=>p.dot(v)>(j===2?0:a)+EPS)) continue;
    if (best && Math.abs(best.t-t)<EPS) {best.edge=true;continue;}
    const normal=element.right.clone().multiplyScalar(n.x).addScaledVector(element.up,n.y).addScaledVector(element.normal,n.z);
    const edge=prismNormals.some((v,j)=>j!==i && Math.abs(p.dot(v)-(j===2?0:a))<EPS);
    best={element,t,normal,entering:den<0,edge};
  }
  return best;
}

function intersect(element, origin, direction) {
  if (element.type==='prism') return prismHit(element,origin,direction);
  const den=direction.dot(element.normal);
  if (Math.abs(den)<EPS) return null;
  const t=element.center.clone().sub(origin).dot(element.normal)/den;
  if (t<=EPS) return null;
  const delta=origin.clone().addScaledVector(direction,t).sub(element.center);
  const x=delta.dot(element.right), y=delta.dot(element.up);
  if (element.radius!=null && x*x+y*y>element.radius**2) return null;
  if (element.width!=null && (Math.abs(x)>element.width/2 || Math.abs(y)>element.height/2)) return null;
  return {element,t,x,y,den};
}

export function traceRay(start, initial, elements, maxLength=3000, limit=48) {
  let origin=start.clone(), direction=initial.clone().normalize(), remaining=maxLength;
  const vertices=[origin.clone()], events=[];
  for(let step=0;step<limit;step++){
    let hit=null;
    for(const element of elements){
      if(element.type==='source') continue;
      const h=intersect(element,origin,direction);
      if(h && h.t<=remaining && (!hit || h.t<hit.t)) hit=h;
    }
    if(!hit){vertices.push(origin.clone().addScaledVector(direction,remaining));return {vertices,events,end:'escaped'};}
    const point=origin.clone().addScaledVector(direction,hit.t);
    vertices.push(point);
    const {element:e}=hit;
    const event={uid:e.uid,type:e.type,kind:e.type};
    events.push(event);
    if(e.type==='target'){
      event.x=hit.x;event.y=hit.y;
      return {vertices,events,end:hit.den<0?'target':'target back'};
    }
    if(e.type==='splitter'){
      event.kind=e.transmit?'transmission':'reflection';
      if(!e.transmit)direction=direction.clone().reflect(e.normal);
    }
    if(e.type==='camera'){
      event.x=hit.x;event.y=hit.y;
      event.kind=hit.den>=0?'camera back':Math.abs(hit.x)<=e.activeWidth/2 && Math.abs(hit.y)<=e.activeHeight/2?'detected':'outside sensor';
      return {vertices,events,end:event.kind};
    }
    if(e.type==='board') return {vertices,events,end:'board'};
    if(e.type==='mirror'){
      if(hit.den>=0){event.kind='mirror back';return {vertices,events,end:event.kind};}
      direction=direction.clone().reflect(e.normal);
    } else if(e.type==='lens'){
      // Paraxial slope change in the forward optical frame. Reciprocal for back illumination.
      const forward=e.normal.clone().multiplyScalar(Math.sign(hit.den));
      const slope=direction.clone().multiplyScalar(1/Math.abs(hit.den)).sub(forward);
      direction=forward.add(slope).addScaledVector(e.right,-hit.x/e.focalLength).addScaledVector(e.up,-hit.y/e.focalLength).normalize();
    } else if(e.type==='prism'){
      if(hit.edge){event.kind='prism edge';return {vertices,events,end:event.kind};}
      const r=refract(direction,hit.normal,hit.entering,e.index);event.kind=r.kind;direction=r.direction;
    }
    remaining-=hit.t;
    origin=point;
  }
  return {vertices,events,end:'interaction limit'};
}

export function sampleBeam(source,elements,radius,maxLength){
  const rays=[traceRay(source.center,source.normal,elements,maxLength)];
  for (const [fraction,count] of [[0.5,8],[1,8]]){
    for (let i=0;i<count;i++){
      const angle=(i+(fraction===1?0.5:0))*2*Math.PI/count;
      const p=source.center.clone().addScaledVector(source.right,radius*fraction*Math.cos(angle))
        .addScaledVector(source.up,radius*fraction*Math.sin(angle));
      rays.push(traceRay(p,source.normal,elements,maxLength));
    }
  }
  return rays;
}

// Least-squares geometric waist on an actual common segment of all sampled rays.
export function findFocus(rays) {
  if(rays.length<2)return null;
  let best=null;
  const chief=rays[0];
  for(let i=0;i<chief.events.length;i++){
    const event=chief.events[i];
    if(rays.some(r=>r.events[i]?.uid!==event.uid || r.events[i]?.kind!==event.kind))break;
    if(!chief.events.slice(0,i+1).some(e=>e.type==='lens'))continue;
    const start=chief.vertices[i+1],finish=chief.vertices[i+2];
    if(!finish || rays.some(r=>!r.vertices[i+2]))continue;
    const axis=finish.clone().sub(start).normalize();
    let near=0,far=Infinity;
    const samples=[];
    for(const r of rays){
      const a=r.vertices[i+1],b=r.vertices[i+2],delta=b.clone().sub(a);
      const span=delta.dot(axis);
      if(span<=EPS){far=-1;break;}
      const offset=a.clone().sub(start),z=offset.dot(axis);
      near=Math.max(near,z);far=Math.min(far,z+span);
      const slope=delta.multiplyScalar(1/span).sub(axis);
      samples.push([offset.addScaledVector(axis,-z).addScaledVector(slope,-z),slope]);
    }
    if(far<=near)continue;
    const meanA=new Vector3(),meanB=new Vector3();
    for(const [a,b] of samples){meanA.add(a);meanB.add(b);}
    meanA.divideScalar(samples.length);meanB.divideScalar(samples.length);
    let ab=0,bb=0;
    for(const [a,b] of samples){a.sub(meanA);b.sub(meanB);ab+=a.dot(b);bb+=b.lengthSq();}
    if(bb<1e-16)continue;
    const z=-ab/bb;
    if(z<near-EPS || z>far+EPS)continue;
    const rms=Math.sqrt(samples.reduce((sum,[a,b])=>sum+a.addScaledVector(b,z).lengthSq(),0)/samples.length);
    if(!best || rms<best.rms)best={uid:event.uid,distance:z,rms,point:start.clone().addScaledVector(axis,z).add(meanA).addScaledVector(meanB,z)};
  }
  return best;
}
