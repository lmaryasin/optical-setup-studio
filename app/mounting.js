// Verified with the Newport M-PS-1E and M-PS-2E product specs, GLB studs and seating-face anchors.
// A circular thread has no keyed clocking; the preview aligns the catalog X datums explicitly.
export const pedestalJoint={
  source:{comp:'newport_M-PS-2E',id:'bottom',name:'M4 tapped bottom seat',thread:'M4',sex:'female'},
  target:{comp:'newport_M-PS-1E',id:'top',name:'M4 stud / top shoulder',thread:'M4',sex:'male'}
};

export function mateProblem(source,target,parts) {
  const a=parts.find(p=>p.uid===source?.uid), b=parts.find(p=>p.uid===target?.uid);
  if(!a || !b || source.kind!=='part' || target.kind!=='part') return 'Choose two named part references.';
  const visited=new Set([a.uid]);
  for(let p=b;p;p=parts.find(it=>it.uid===p.parent)) {
    if(visited.has(p.uid)) return 'A part cannot mount to itself or its descendants.';
    visited.add(p.uid);
  }
  if(a.parent) return 'Release the moving part from its current support first.';
  const pair=pedestalJoint;
  if(a.comp!==pair.source.comp || source.id!==pair.source.id || b.comp!==pair.target.comp || target.id!==pair.target.id)
    return 'Incompatible references. Use the M-PS-2E bottom seat and M-PS-1E top stud.';
  if(parts.some(p=>p.parent===b.uid)) return 'This mounting reference is already occupied.';
  return '';
}
function catalogInGroup(g,T) {
  const f=g.userData.referenceFrame;
  f.updateWorldMatrix(true,false);
  return new T.Matrix4().copy(g.matrixWorld).invert().multiply(f.matrixWorld);
}
function interfaceMatrix(ref,T) {
  const normal=new T.Vector3(...ref.normal).normalize(), tangent=new T.Vector3(1,0,0);
  const cross=new T.Vector3().crossVectors(tangent,normal).normalize();
  return new T.Matrix4().makeBasis(tangent,normal,cross).setPosition(...ref.xyz);
}
export function jointMatrix(host,moving,target,source,T) {
  const dest=catalogInGroup(host,T).multiply(interfaceMatrix(target,T));
  const src=catalogInGroup(moving,T).multiply(interfaceMatrix(source,T));
  return dest.multiply(new T.Matrix4().makeRotationX(Math.PI)).multiply(src.invert());
}
