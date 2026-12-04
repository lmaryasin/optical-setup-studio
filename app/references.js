// References are specified in un-oriented model coordinates, in millimetres.
const posts = new Set(['newport_M-SP-2','newport_M-SP-3','newport_M-SP-3.5','newport_M-PS-1E','newport_M-PS-2E','newport_M-PS-3E','newport_M-PS-6E-T']);
function postReferenceName(id,end) {
  if(id==='newport_M-PS-1E' && end==='top') return 'Top M4 stud · shoulder center';
  if(id==='newport_M-PS-2E' && end==='bottom') return 'Bottom M4 tapped seat · bore center';
  return (end==='top'?'Top':'Bottom')+' bore / seating face';
}
export function references(c) {
  if (!c) return [];
  if (posts.has(c.id)) return ['bottom','top'].filter(k=>Array.isArray(c.anchors?.[k])).map(k=>({
    id:k, name:postReferenceName(c.id,k), xyz:c.anchors[k], normal:[0,k==='top'?1:-1,0]}));
  if (c.id==='newport_U100-G2K') return [
    {id:'optic',name:'Optic seat · aperture center',xyz:[0,0,0],normal:[0,0,-1],optical:true},
    {id:'mount',name:'Mounting slot datum',xyz:c.anchors.bottom,normal:[0,-1,0]}];
  return (c.references || []).filter(r=>r.id && r.name && Array.isArray(r.xyz) && r.xyz.length===3 && r.xyz.every(Number.isFinite));
}
export function distances(a,b) {
  const dx=b.x-a.x, dy=b.y-a.y, dz=b.z-a.z;
  return {plan:Math.hypot(dx,dz),height:dy,spatial:Math.hypot(dx,dy,dz)};
}
export function boardRefs(board) {
  if (!board) return [];
  return [['tap',board.holes],['counterbore',board.cb]].flatMap(([kind,points])=>
    points.map(({x,z,th},index)=>({kind,board:board.meta.id,index,
      name:(kind==='tap'?'Tapped hole '+th:'Counterbore')+' · '+(x+board.W/2)+', '+(z+board.L/2)})));
}
export function worldPoint(ref,board,groups,partSpec,T) {
  if (!ref || !board) return null;
  if (ref.kind==='tap' || ref.kind==='counterbore') {
    if (ref.board!==board.meta.id) return null;
    const p=(ref.kind==='tap'?board.holes:board.cb)[ref.index];
    return p ? new T.Vector3(p.x,0,p.z) : null;
  }
  const frame=groups.get(ref.uid)?.userData.referenceFrame;
  const xyz=ref.kind==='surface'?ref.xyz:references(partSpec(ref.uid)).find(r=>r.id===ref.id)?.xyz;
  return frame && xyz ? frame.localToWorld(new T.Vector3(...xyz)) : null;
}
