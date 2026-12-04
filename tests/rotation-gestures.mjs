import assert from 'node:assert/strict';

export async function checkRotationHandles({run,send,wait,click,move,pause,atExample,dims}){
  await dims(1440,900);await atExample('aligned-65');
  await click('#rayRestoreExample');await wait('!document.querySelector("#rayRestoreExample").disabled');
  await wait('document.querySelector("#rayHits").textContent.startsWith("17 / 17")');
  const uid=await run('OSS.state().parts.find(p=>p.station==="Mirror").parent');
  const select=async()=>{await run('OSS.select('+uid+')');await click('[data-tab=inspect]');await click('[data-view=iso]');await wait('document.querySelector(".rotation-rings").getBoundingClientRect().width>0');};
  await select();
  async function pose(){return run('(()=>{const g=OSS.groups.get('+uid+');return {q:g.getWorldQuaternion(g.quaternion.clone()).toArray(),p:g.getWorldPosition(g.position.clone()).toArray(),state:OSS.snapshot()}})()');}
  // Use consecutive visible ring vertices. Four segments of the 96-sided ring sweep exactly 15 degrees.
  async function path(axis,reverse=false){
    const pts=await run('('+function(axis){
      const group=document.querySelector('[data-ring="'+axis+'"]'),box=group.ownerSVGElement.getBoundingClientRect();
      for(const path of group.querySelectorAll('.ring-front,.ring-back')){
        const segments=Array.from(path.getAttribute('d').matchAll(/M([-\d.]+) ([-\d.]+)L([-\d.]+) ([-\d.]+)/g),m=>m.slice(1).map(Number));
        for(let i=0;i+4<=segments.length;i++){
          const chain=segments.slice(i,i+4);
          if(!chain.every((s,j)=>j===0 || (s[0]===chain[j-1][2] && s[1]===chain[j-1][3])))continue;
          const coords=[[...chain[0].slice(0,2)],...chain.map(s=>s.slice(2))].map(([x,y])=>[box.left+x,box.top+y]);
          if(coords.every(([x,y])=>document.elementFromPoint(x,y)?.closest('[data-ring]')===group))return coords;
        }
      }
      return null;
    }.toString()+')('+JSON.stringify(axis)+')');
    assert(pts,'No accessible arc on '+axis);return reverse?pts.reverse():pts;
  }
  const down=([x,y])=>send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  const moving=([x,y])=>send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:1});
  const up=([x,y])=>send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
  const diff=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
  const worldError=async(q,axis,angle)=>run('(async()=>{const T=await import("three"),v=new T.Vector3(...'+JSON.stringify({X:[1,0,0],Y:[0,0,1],Z:[0,1,0]}[axis])+'),expected=new T.Quaternion().setFromAxisAngle(v,T.MathUtils.degToRad('+angle+')).multiply(new T.Quaternion().fromArray('+JSON.stringify(q)+'));return expected.angleTo(OSS.groups.get('+uid+').getWorldQuaternion(new T.Quaternion()));})()');
  const initial=await pose();
  for(const axis of ['X','Y','Z']){
    const pts=await path(axis,axis==='Y'),degrees=axis==='Y'?-15:15;
    await move(...pts[0]);await down(pts[0]);
    for(const p of pts.slice(1))await moving(p);
    await wait('document.querySelector("#rotationReadout").textContent.includes("'+(degrees>0?'+':'')+degrees+'°")');
    assert.equal((await pose()).state,initial.state,'preview must not save or push undo');
    assert(await worldError(initial.q,axis,degrees)<1e-6,'wrong world rotation around '+axis);
    if(axis==='Z')await wait('document.querySelector("#rayHits").textContent.startsWith("0 / 17")');
    await up(pts.at(-1));await pause(80);const changed=await pose();
    assert.notEqual(changed.state,initial.state);assert(diff(changed.p,initial.p)<1e-7,'mounting pivot moved');
    await click('#btnUndo');await wait('OSS.snapshot()==='+JSON.stringify(initial.state));
    assert(await worldError(initial.q,axis,0)<1e-6);
    await click('#btnRedo');await wait('OSS.snapshot()==='+JSON.stringify(changed.state));
    if(axis==='X'){
      await send('Page.reload');await wait('window.OSS && OSS.state().parts.length===17');
      assert(await worldError(initial.q,axis,degrees)<1e-6,'reload lost tilt');
      await click('#rayRestoreExample');await wait('!document.querySelector("#rayRestoreExample").disabled');await wait('document.querySelector("#rayHits").textContent.startsWith("17 / 17")');await select();
    }else{await click('#btnUndo');await wait('OSS.snapshot()==='+JSON.stringify(initial.state));}
  }
  await run('(()=>{const s=document.querySelector("#spinSpace");s.value="part";s.dispatchEvent(new Event("change"));})()');await pause(100);
  const localPath=await path('X');await move(...localPath[0]);await down(localPath[0]);for(const p of localPath.slice(1))await moving(p);await up(localPath.at(-1));await pause(100);
  const localError=await run('(async()=>{const T=await import("three"),q=new T.Quaternion().fromArray('+JSON.stringify(initial.q)+').multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/12));return q.angleTo(OSS.groups.get('+uid+').getWorldQuaternion(new T.Quaternion()));})()');
  assert(localError<1e-6,'part-local ring must follow the mount basis');
  await click('#btnUndo');await wait('OSS.snapshot()==='+JSON.stringify(initial.state));
  await run('(()=>{const s=document.querySelector("#spinSpace");s.value="board";s.dispatchEvent(new Event("change"));})()');await pause(100);
  const pts=await path('Z');await move(...pts[0]);await down(pts[0]);for(const p of pts.slice(1))await moving(p);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await up(pts.at(-1));
  assert.equal((await pose()).state,initial.state);assert(await worldError(initial.q,'Z',0)<1e-6);
  await click('[data-view=top]');await pause(100);
  // In top view board X is edge-on. Its letter is still touch-draggable.
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await move(2,2);await pause(400);
  await wait('(()=>{const g=document.querySelector("[data-ring=X]"),r=g.querySelector(".ring-disc").getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("[data-ring]")===g})()');
  const start=await run('(()=>{const r=document.querySelector("[data-ring=X] .ring-disc").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
  const touch=(type,dy=0)=>send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x:start.x,y:start.y+dy}]});
  await touch('touchStart');await touch('touchMove',35);await wait('document.querySelector(".rotation-rings").classList.contains("is-dragging") && !document.querySelector("#rotationReadout").textContent.includes("X 0°")');
  await touch('touchCancel');assert.equal((await pose()).state,initial.state);assert(await worldError(initial.q,'X',0)<1e-6);
  await touch('touchStart');await touch('touchMove',35);
  const label=await run('document.querySelector("#rotationReadout").textContent');
  const angle=Number(label.match(/([+-]?\d+)°/)[1]);assert(angle!==0 && angle%5===0);
  await touch('touchEnd');await pause(80);assert(await worldError(initial.q,'X',angle)<1e-6);
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await click('#btnUndo');await wait('OSS.snapshot()==='+JSON.stringify(initial.state));
  await click('[data-tab=reference]');await click('#measureMode');await wait('document.querySelector(".rotation-rings").style.display==="none"');await click('#endPick');
  // A three-axis pose must also survive releasing a tilted optic from a rotated carrier.
  await click('[data-tab=inspect]');await click('[data-spin-axis=X]');await click('#iRotR');await pause(100);
  const beforeLand=await pose();await click('#pane-inspect [data-edit=land]');await pause(100);
  const landed=await pose();assert(diff(landed.q,beforeLand.q)<1e-6 || diff(landed.q,beforeLand.q.map(n=>-n))<1e-6);
  assert(Math.abs(landed.p[1])<1e-6);await click('#btnUndo');await pause(100);

  // Prior files used only scalar yaw and quarter-turn tilt with an orientation-dependent bottom.
  // Selecting the old part must not rewrite its geometry or the save.
  const base=(await run('location.href')).split('?')[0];
  await run('localStorage.setItem("oss.review.setup.v1",JSON.stringify({board:"newport_M-SA2-06x24",parts:[{uid:71,comp:"newport_M-SP-2",x:0,z:0,rot:25,tilt:1,parent:null}],covers:[]}))');
  await send('Page.navigate',{url:base+'?review'});await wait('!!window.OSS');await click('#wRestore');await wait('OSS.groups.has(71)');
  const oldMatrix=()=>run('(()=>{const f=OSS.groups.get(71).userData.referenceFrame;f.updateWorldMatrix(true,false);return Array.from(f.matrixWorld.elements)})()');
  const legacy=await oldMatrix(),oldState=await run('OSS.snapshot()');await run('OSS.select(71)');await click('[data-tab=inspect]');
  await dims(390,850);await pause(160);
  assert(await run('document.querySelector(".rotation-rings").getBoundingClientRect().width>0 && [...document.querySelectorAll(".ring-disc")].every(el=>{const b=el.getBoundingClientRect();return b.width>8&&b.x>=0&&b.right<=innerWidth})'));
  await click('[data-spin-axis=X]');await click('#iRotR');await pause(100);assert(diff(await oldMatrix(),legacy)>0.01);
  await click('#btnUndo');await wait('OSS.snapshot()==='+JSON.stringify(oldState));assert(diff(await oldMatrix(),legacy)<1e-7);
  console.log('PASS actual XYZ ring drags (+/-15°), pivot, live ray deflection, undo/redo, reload, Escape, edge-on touch steps, pointer cancellation, ruler isolation.');
}
