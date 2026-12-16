export const exampleId = ['dual-ir','folded-65','aligned-65'].find(
  id=>new URLSearchParams(location.search).get('example')===id);

export async function readExample(id){
  async function read(name){
    const response=await fetch('library/examples/'+name+'.json');
    if(!response.ok)throw Error('Could not load the '+name+' layout.');
    return response.json();
  }
  if(id==='dual-ir')return read(id);
  const layout=await read('folded-65');
  if(id==='aligned-65'){
    const poses=await read(id);
    for(const part of layout.parts)if(poses[part.uid])Object.assign(part,poses[part.uid]);
    layout.rays.guide=false;layout.example=id;
  }
  for(const part of layout.parts)if(part.parent)part.followSeat=true;
  return layout;
}
