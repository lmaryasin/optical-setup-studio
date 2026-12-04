import assert from 'node:assert/strict';
import {Vector3,Matrix4} from '../app/vendor/three/build/three.module.js';
import {opticalElement,refract,traceRay,sampleBeam,findFocus} from '../app/optics.js';

const V=(x=0,y=0,z=0)=>new Vector3(x,y,z);
function element(uid,type,center,normal,fields={}){
  return opticalElement(uid,{type,center,normal,up:[0,1,0],...fields},new Matrix4());
}
const close=(actual,expected,eps=1e-7)=>assert.ok(Math.abs(actual-expected)<eps,actual+' vs '+expected);
const detector=element(2,'camera',[0,0,100],[0,0,-1],{width:45,height:45,activeWidth:7.06,activeHeight:5.3});
const sensor=traceRay(V(1,2,0),V(0,0,1),[detector]);
assert.equal(sensor.end,'detected');close(sensor.events[0].x,-1);close(sensor.events[0].y,2);
assert.equal(traceRay(V(10,0,0),V(0,0,1),[detector]).end,'outside sensor');
assert.equal(traceRay(V(0,0,110),V(0,0,-1),[detector]).end,'camera back');
const mirror=element(1,'mirror',[0,0,0],[0,0,1],{radius:12.5});
const incident=V(0,0,-1),reflected=d=>{const ray=traceRay(V(0,0,20),incident,[d]);return ray.vertices[2].clone().sub(ray.vertices[1]).normalize();};
close(reflected(mirror).z,1);
const angle=5*Math.PI/180,turned={...mirror,normal:V(Math.sin(angle),0,Math.cos(angle))};
close(reflected(turned).angleTo(reflected(mirror)),2*angle);
assert.equal(traceRay(V(20,0,20),incident,[mirror]).events.length,0);
assert.equal(traceRay(V(0,0,-20),V(0,0,1),[mirror]).end,'mirror back');

const prism=element(3,'prism',[0,0,0],[0,0,1],{side:25.4,index:1.457});
const pr=traceRay(V(0,42,0),V(0,-1,0),[prism]);
assert.deepEqual(pr.events.map(e=>e.kind),['enter','TIR','exit']);
close(pr.vertices.at(-1).clone().sub(pr.vertices.at(-2)).normalize().x,1);
const entry=refract(V(.5,0,-Math.sqrt(.75)),V(0,0,1),true,1.457);
close(entry.direction.x,.5/1.457);close(entry.direction.length(),1);
const grazing=traceRay(V(12.7,50,12.7),V(0,-1,0),[prism]);
assert.equal(grazing.end,'prism edge');
assert(grazing.vertices.every(p=>Number.isFinite(p.length())));

const lens=element(4,'lens',[0,0,0],[0,0,1],{focalLength:750,radius:12.5});
const source=element(5,'source',[0,0,-25],[0,0,1],{diameter:6});
const bundle=sampleBeam(source,[lens],3,2000);
assert.equal(bundle.length,17);const waist=findFocus(bundle);close(waist.distance,750,1e-5);close(waist.rms,0);
assert.equal(findFocus(sampleBeam(source,[{...lens,focalLength:-750}],3,2000)),null);
const reverse=traceRay(V(2,0,30),V(0,0,-1),[lens]);const b=reverse.vertices;
const dir=b[2].clone().sub(b[1]);close(b[1].x+dir.x*(-750/dir.z),0);
const stop=element(6,'camera',[0,0,100],[0,0,-1],{width:45,height:45,activeWidth:7.06,activeHeight:5.3});
assert.equal(findFocus(sampleBeam(source,[lens,stop],3,2000)),null,'focus beyond an intercepted ray is not reachable');
const transformed=opticalElement(7,{type:'lens',center:[1,2,3],normal:[0,0,1],up:[0,1,0]},new Matrix4().makeRotationY(Math.PI/2).setPosition(30,4,10));
close(transformed.center.x,33);close(transformed.center.z,9);close(transformed.normal.x,1);
console.log('PASS optics: reflection and double angle, finite apertures, Snell and TIR, camera hit/miss, nested frame, lens focus and reverse propagation.');