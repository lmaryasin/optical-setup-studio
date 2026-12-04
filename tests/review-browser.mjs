import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';

const root=process.argv[2] || process.cwd();
const work=path.dirname(root);
const files={'.js':'text/javascript','.woff2':'font/woff2','.css':'text/css','.json':'application/json','.html':'text/html','.glb':'model/gltf-binary','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer(async (req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    const name=path.resolve(root,'.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if(!name.startsWith(root+path.sep)){res.writeHead(403).end();return}
    const body=await fs.readFile(name);res.writeHead(200,{'content-type':files[path.extname(name)]||'application/octet-stream'}).end(body);
  } catch {res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const port=server.address().port;
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'oss-theme-check-'));
const browser=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-networking','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{windowsHide:true,stdio:'ignore'});
let ws;
try {
  let devPort;
  for(let i=0;i<80&&!devPort;i++){try{devPort=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\s+/)[0]}catch{await pause(250)}}
  assert(devPort,'Chrome DevTools did not start');
  const targets=await (await fetch('http://127.0.0.1:'+devPort+'/json/list')).json();
  ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
  let seq=0;const pending=new Map(),errors=[];
  ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);if(m.id){const f=pending.get(m.id);if(f){pending.delete(m.id);m.error?f[1](Error(m.error.message)):f[0](m.result)}}};
  function send(method,params={}){return new Promise((ok,no)=>{const id=++seq;pending.set(id,[ok,no]);ws.send(JSON.stringify({id,method,params}))})}
  async function run(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  async function wait(expression){for(let i=0;i<100;i++){if(await run(expression))return;await pause(250)}throw Error('Timeout on '+expression+'; '+await run('document.querySelector("#loading")?.textContent')+'; '+errors.join('|'))}
  const dims=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const click=selector=>run('document.querySelector('+JSON.stringify(selector)+').click()');
  await send('Page.enable');await send('Runtime.enable');await dims(1440,900);
  await send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?review'});await wait('!!window.OSS');

  const move=(x,y)=>send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  const q=s=>JSON.stringify(s);
  async function point(sel){return run('(()=>{const r=document.querySelector('+q(sel)+').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')}
  async function press(sel){const [x,y]=await point(sel);await move(x,y);await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await pause(65)}
  const boardId='newport_M-SA2-06x24';
  await click('[data-board="'+boardId+'"]');await wait('OSS.state().board==="'+boardId+'" && document.querySelector("#welcome").hidden');
  await click('[data-view=top]');await click('[data-tab=reference]');await press('#measureMode');
  async function pick(x,y,z,choice,touch=false) {
    const [px,py]=await run('OSS.project('+[x,y,z].join(',')+')');
    if(touch){await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
      await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:px,y:py}]});
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await send('Emulation.setTouchEmulationEnabled',{enabled:false});
    } else {await move(px,py);await send('Input.dispatchMouseEvent',{type:'mousePressed',x:px,y:py,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:px,y:py,button:'left',clickCount:1});}
    await pause(40);
    if(await run('document.querySelector("#refChoices").childElementCount')) {
      const found=await run('(()=>{const b=[...document.querySelectorAll("#refChoices button")].find(b=>b.textContent.includes('+q(choice)+'));if(b)b.click();return !!b})()');
      assert(found,'missing reference '+choice);
    }
  }
  const value=()=>run('document.querySelector("#measurement").textContent');
  const layout=()=>run('OSS.snapshot()');
  const initial=await layout();
  await pick(-62.5,0,-262.5,'12.5, 37.5');await pick(-62.5,0,-237.5,'12.5, 62.5',true);
  assert.match(await value(),/3D 25\.00 mm/);
  await pick(-62.5,0,-262.5,'12.5, 37.5');await pick(-37.5,0,-237.5,'37.5, 62.5');
  assert.match(await value(),/3D 35\.36 mm/);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await value(),'');assert.equal(await layout(),initial);
  const cb=await run('(async()=>{const b=await (await fetch("library/breadboards/newport_M-SA2-06x24/holes.json")).json();return b.cbores[0]})()');
  await press('#measureMode');await pick(cb[0]-75,0,cb[1]-300,'Counterbore');assert.match(await value(),/Counterbore/);
  await press('#endPick');
  await run('OSS.addPart("newport_M-SP-2",{type:"hole",x:-62.5,z:-262.5})');await wait('OSS.groups.size===1');await click('[data-view=iso]');
  await press('#measureMode');await pick(-62.5,0,-262.5,'Tapped hole');await pick(-62.5,50.8,-262.5,'Top bore');
  assert.match(await value(),/3D 50\.80 mm/);assert.match(await value(),/Plan 0\.00 mm/);
  await press('#endPick');await click('[data-tab=inspect]');await click('#pane-inspect [data-edit=raise]');await pause(120);
  await click('[data-tab=reference]');await press('#measureMode');await pick(-62.5,0,-262.5,'Tapped hole');await pick(-62.5,55.8,-262.5,'Top bore');
  assert.match(await value(),/3D 55\.80 mm/);await press('#endPick');
  assert.equal(await run('localStorage.getItem("oss.setup.v1")'),null);
  console.log('PASS browser ruler: pointer/touch exact distances, top/lift, counterbore, Escape and isolated session.');
  await press('#axisPicks');await pick(-62.5,0,-262.5,'Tapped hole');await pick(-62.5,0,-262.5,'Tapped hole');
  assert.match(await run('document.querySelector("#refPrompt").textContent'),/distinct/);
  await pick(-62.5,55.8,-262.5,'Top bore');const systems=()=>run('OSS.state().axes[OSS.state().board]');
  let axes=await systems();assert.equal(axes.optical.b[1],55.8);assert.equal(axes.optical.a[1],0);
  await press('#axisVisible');assert.equal((await systems()).optical.visible,false);
  await press('#btnUndo');await pause(80);assert.equal((await systems()).optical.visible,true);
  await press('#btnRedo');await pause(80);assert.equal((await systems()).optical.visible,false);
  await run('document.querySelector("#axisKind").value="placement";document.querySelector("#axisKind").dispatchEvent(new Event("change"))');await press('#axisDirection');
  assert.deepEqual((await systems()).placement.a,[0,0,0]);await press('#axisReset');assert.equal((await systems()).placement,undefined);
  await run('document.querySelector("#axisKind").value="optical";document.querySelector("#axisKind").dispatchEvent(new Event("change"))');await press('#axisDirection');
  assert.deepEqual((await systems()).optical.a,[0,50.8,0]);await pause(120);
  await send('Page.reload');await wait('!!window.OSS && !document.querySelector("#wRestore").hidden');await click('#wRestore');await wait('OSS.groups.size===1');
  assert.deepEqual((await systems()).optical.a,[0,50.8,0]);console.log('PASS axis creation, duplicate rejection, show/hide, separate board guide, undo/redo and reload.');
  await click('[data-tab=reference]');await run('document.querySelector("#axisHeight").value="30.4"');await press('#axisDirection');
  await run('OSS.addPart("newport_U100-G2K",{type:"hole",x:37.5,z:112.5})');await wait('OSS.groups.size===2');await click('[data-view=top]');await pause(150);
  async function dragOptical(z,alt=false){
    // Aim at solid material on the fixed side, clear of the optic opening.
    const p=await run('(()=>{const g=OSS.groups.get(2),f=g.userData.referenceFrame;const v=f.position.clone().set(-18,0,5);f.localToWorld(v);return OSS.project(v.x,v.y,v.z)})()');
    const dest=await run('OSS.project(37.5,OSS.state().parts.find(p=>p.uid===2).lift||0,'+z+')');
    await move(10,10);await pause(450);
    await move(...p);await send('Input.dispatchMouseEvent',{type:'mousePressed',x:p[0],y:p[1],button:'left',clickCount:1});
    for(let i=1;i<=7;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p[0]+(dest[0]-p[0])*i/7,y:p[1]+(dest[1]-p[1])*i/7,buttons:1,modifiers:alt?1:0});
    const hint=await run('document.querySelector("#status").textContent');
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:dest[0],y:dest[1],button:'left',clickCount:1,modifiers:alt?1:0});await pause(90);return hint;
  }
  const opt=()=>run('OSS.state().parts.find(p=>p.uid===2)');
  let hint=await dragOptical(20);assert.match(hint,/guide only/);assert.equal((await opt()).z,12.5);
  await click('#btnUndo');await pause(150);await click('#axisSnap');hint=await dragOptical(20);assert.match(hint,/release to align/);
  assert(Math.abs((await opt()).z-17.5)<0.001);assert(Math.abs((await opt()).lift-5)<.001);assert.equal((await opt()).rot,0);
  await click('#btnUndo');await pause(150);
  hint=await dragOptical(22,true);assert(!hint.includes('release to align'));assert(Math.abs((await opt()).z-17.5)>1);
  console.log('PASS real drag: default hole snap, guide preview, optional 3D snap, Alt bypass, rotation preserved.');
  assert.equal(errors.length,0,errors.join('\n'));
}finally{if(ws)ws.close();browser.kill();server.close();}
