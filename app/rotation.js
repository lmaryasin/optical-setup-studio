import {Euler,MathUtils,Quaternion,Vector3} from './vendor/three/build/three.module.js';

// Axis names follow the breadboard inspector. Board X/Y are the table plane, Z is height.
export const axes={
  X:new Vector3(1,0,0), Y:new Vector3(0,0,1), Z:new Vector3(0,1,0)
};

export function savedRotation(part){
  if(Array.isArray(part.orientation) && part.orientation.length===4 && part.orientation.every(Number.isFinite)){
    return new Quaternion().fromArray(part.orientation).normalize();
  }
  return new Quaternion().setFromAxisAngle(axes.Z,MathUtils.degToRad(part.rot || 0));
}

export function saveRotation(part,q){
  const normalized=q.clone().normalize();
  // Keep the original compact yaw representation for flat layouts.
  if(Math.hypot(normalized.x,normalized.z)<1e-10){
    const yaw=2*Math.atan2(normalized.y,normalized.w);
    part.rot=MathUtils.euclideanModulo(Math.round(MathUtils.radToDeg(yaw)*1e8)/1e8,360);
    delete part.orientation;
  }else{
    part.orientation=normalized.toArray();
    delete part.rot;
  }
}

export function legacySeatTilt(parent){
  return new Quaternion().setFromAxisAngle(axes.X,(parent?.tilt || 0)*Math.PI/2);
}

export function worldDelta(initial,axis,degrees,parentWorld){
  const delta=new Quaternion().setFromAxisAngle(axis,MathUtils.degToRad(degrees));
  const desired=delta.multiply(initial);
  return parentWorld.clone().invert().multiply(desired).normalize();
}

export function orientationLabel(group,part){
  if(!group)return '—';
  // Legacy quarter-turns were baked into the cached model, ahead of the catalog orientation.
  const q=group.getWorldQuaternion(new Quaternion()).multiply(legacySeatTilt(part));
  const angles=new Euler().setFromQuaternion(q,'YXZ');
  const deg=a=>Number(MathUtils.radToDeg(a).toFixed(1))+'°';
  return 'X '+deg(angles.x)+' · Y '+deg(angles.z)+' · Z '+deg(angles.y);
}
