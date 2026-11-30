// Optical Setup Studio — custom parts from STEP files.
// The STEP is read in the browser (occt-import-js, OpenCascade compiled to WebAssembly, in a Worker);
// nothing is uploaded anywhere. The part is stored in this browser's IndexedDB as a GLB + thumbnail.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = v => (Math.round(v * 10) / 10).toString();
const NEW_CAT = '__new__';
const MAX_MB = 150;

// ---------------------------------------------------------------- IndexedDB
const DB_NAME = 'oss-custom', STORE = 'parts';
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); });
}
const dbAll = () => tx('readonly', s => s.getAll());
const dbPut = rec => tx('readwrite', s => s.put(rec));
const dbDel = id => tx('readwrite', s => s.delete(id));

const blobUrls = new Map(); // id -> object URL of the GLB
function toEntry(rec) {
  const old = blobUrls.get(rec.id); if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(new Blob([rec.glb], { type: 'model/gltf-binary' }));
  blobUrls.set(rec.id, url);
  return { ...rec.entry, files: { model: url, thumb: rec.thumb } };
}

/** All custom parts saved in this browser, as library entries. */
export async function loadCustomParts() {
  try { return (await dbAll()).map(toEntry); } catch (e) { console.warn('custom parts unavailable', e); return []; }
}
export async function deleteCustomPart(id) {
  await dbDel(id); const u = blobUrls.get(id); if (u) URL.revokeObjectURL(u); blobUrls.delete(id);
}

// ---------------------------------------------------------------- STEP -> three.js
let worker = null;
function readStep(buffer) {
  return new Promise((res, rej) => {
    worker ||= new Worker('app/vendor/occt/occt-import-js-worker.js');
    worker.onmessage = e => e.data?.success ? res(e.data) : rej(new Error('The file could not be read as STEP.'));
    worker.onerror = e => { worker.terminate(); worker = null; rej(new Error(e.message || 'STEP reader failed')); };
    worker.postMessage({ format: 'step', buffer: new Uint8Array(buffer),
      params: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 } });
  });
}
const DEFAULT_COLOR = 0xb4b9bf;
function matFor(rgb, cache) {
  const key = rgb ? rgb.map(v => Math.round(v * 255)).join(',') : 'default';
  if (!cache.has(key)) {
    const color = rgb ? new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace) : new THREE.Color(DEFAULT_COLOR);
    cache.set(key, new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.45, name: key }));
  }
  return cache.get(key);
}
function stepToObject(result) {
  const root = new THREE.Group(); const mats = new Map(); let tris = 0;
  for (const m of result.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    g.setIndex(m.index.array);
    if (!m.attributes.normal) g.computeVertexNormals();
    tris += m.index.array.length / 3;
    const materials = [], slot = new Map();
    const slotOf = rgb => { const mat = matFor(rgb, mats); if (!slot.has(mat)) { slot.set(mat, materials.length); materials.push(mat); } return slot.get(mat); };
    const faces = (m.brep_faces || []).slice().sort((a, b) => a.first - b.first);
    if (faces.some(f => f.color)) {
      let cur = null;
      for (const f of faces) {
        const i = slotOf(f.color || m.color || null), start = f.first * 3, count = (f.last - f.first + 1) * 3;
        if (cur && cur.materialIndex === i && cur.start + cur.count === start) cur.count += count;
        else { g.addGroup(start, count, i); cur = g.groups[g.groups.length - 1]; }
      }
    } else g.addGroup(0, m.index.array.length, slotOf(m.color || null));
    const mesh = new THREE.Mesh(g, materials.length === 1 ? materials[0] : materials);
    if (materials.length === 1) g.clearGroups();
    mesh.name = m.name || 'body';
    root.add(mesh);
  }
  return { root, tris };
}

// ---------------------------------------------------------------- preview / thumbnail
function lightRig(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.2));
  const d = new THREE.DirectionalLight(0xffffff, 2.4); d.position.set(1, 1.6, 1.2); scene.add(d);
  const d2 = new THREE.DirectionalLight(0xffffff, 0.8); d2.position.set(-1.2, 0.6, -0.8); scene.add(d2);
}
function isoCamera(obj, aspect) {
  const box = new THREE.Box3().setFromObject(obj), c = box.getCenter(new THREE.Vector3()), r = box.getBoundingSphere(new THREE.Sphere()).radius || 10;
  const cam = new THREE.PerspectiveCamera(30, aspect, r / 100, r * 100);
  const dir = new THREE.Vector3(1, 0.85, 1.15).normalize();
  cam.position.copy(c).addScaledVector(dir, r / Math.sin(THREE.MathUtils.degToRad(15)) * 1.02); cam.lookAt(c);
  return cam;
}
function makeThumb(obj) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setSize(256, 256, false); r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
  const s = new THREE.Scene(); lightRig(s); const clone = obj.clone(); s.add(clone);
  r.render(s, isoCamera(clone, 1));
  let url = r.domElement.toDataURL('image/webp', 0.86);
  if (!url.startsWith('data:image/webp')) url = r.domElement.toDataURL('image/png');
  r.dispose(); r.forceContextLoss();
  return url;
}

// ---------------------------------------------------------------- dialog
let dlg = null;
function ensureDialog() {
  if (dlg) return dlg;
  dlg = document.createElement('div');
  dlg.className = 'modal'; dlg.id = 'customDlg'; dlg.hidden = true;
  dlg.innerHTML = `<div class="card cdlg">
    <h2 id="cTitle">Add a custom part</h2>
    <div class="cdrop" id="cDrop"><input type="file" id="cFile" accept=".step,.stp,.STEP,.STP" hidden>
      <b>Drop a STEP file here</b> or <button type="button" id="cPick">choose a file…</button>
      <div class="muted small">.step / .stp · read inside your browser — the file is not uploaded anywhere</div></div>
    <div class="cbody" id="cBody" hidden>
      <div class="cprev"><canvas id="cCanvas" width="340" height="260"></canvas>
        <div class="muted small" id="cInfo"></div>
        <div class="row"><span class="lbl">Orientation</span><button type="button" data-r="x">⟲ X 90°</button><button type="button" data-r="y">⟲ Y 90°</button><button type="button" data-r="z">⟲ Z 90°</button></div>
        <div class="muted small">Turn it until the face that sits on the breadboard is at the bottom.</div></div>
      <div class="cform">
        <label>Part number *<input id="cPn" required></label>
        <label>Name *<input id="cName" required placeholder="e.g. Kinematic mirror mount, 1 in"></label>
        <label>Vendor<input id="cVendor" placeholder="Custom"></label>
        <label>Category *<select id="cCat"></select></label>
        <label id="cNewCatL" hidden>New category name<input id="cNewCat" placeholder="e.g. Detectors"></label>
        <label class="chk"><input type="checkbox" id="cStack"> Other parts can stack on top (post / pedestal)</label>
        <div class="two"><label>Price (USD)<input id="cPrice" type="number" min="0" step="0.01"></label><label>Vendor link<input id="cUrl" type="url" placeholder="https://"></label></div>
        <label>Description<textarea id="cDesc" rows="2"></textarea></label>
      </div>
    </div>
    <p class="cmsg" id="cMsg"></p>
    <div class="row cact"><button type="button" id="cCancel">Cancel</button><button type="button" id="cSave" class="on" disabled>Add to library</button></div>
  </div>`;
  document.body.appendChild(dlg);
  return dlg;
}

/**
 * Open the add / edit dialog.
 * opts: { categories: string[], entry?: existing custom entry (edit), file?: File, onSave(entry, isEdit) }
 */
export function openCustomDialog(opts) {
  const d = ensureDialog(); d.hidden = false;
  const edit = !!opts.entry;
  const canvas = $('#cCanvas', d);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene(); lightRig(scene);
  const grid = new THREE.GridHelper(1, 10, 0xc4c8cd, 0xdfe2e5); scene.add(grid);
  let model = null, rotG = null, fileName = '', tris = 0, busy = false;

  const msg = (t, err) => { const m = $('#cMsg', d); m.textContent = t || ''; m.classList.toggle('err', !!err); };
  const cats = [...new Set(opts.categories)].sort((a, b) => a.localeCompare(b));
  const catSel = $('#cCat', d);
  catSel.innerHTML = '<option value="">— choose —</option>' + cats.map(c => `<option>${esc(c)}</option>`).join('') + `<option value="${NEW_CAT}">＋ New category…</option>`;
  catSel.onchange = () => { $('#cNewCatL', d).hidden = catSel.value !== NEW_CAT; if (catSel.value === NEW_CAT) $('#cNewCat', d).focus(); validate(); };
  const e = opts.entry || {};
  $('#cTitle', d).textContent = edit ? 'Edit custom part' : 'Add a custom part from STEP';
  $('#cPn', d).value = e.part_number || ''; $('#cName', d).value = e.name || ''; $('#cVendor', d).value = e.vendor && e.vendor !== 'Custom' ? e.vendor : '';
  catSel.value = e.category || ''; $('#cNewCat', d).value = ''; $('#cNewCatL', d).hidden = true;
  $('#cStack', d).checked = !!e.anchors?.top; $('#cPrice', d).value = e.price_usd ?? ''; $('#cUrl', d).value = e.url || ''; $('#cDesc', d).value = e.description || '';
  $('#cSave', d).textContent = edit ? 'Save changes' : 'Add to library';
  $('#cDrop', d).hidden = edit; $('#cBody', d).hidden = !edit; msg('');

  function frameModel() {
    if (!rotG) return;
    rotG.updateMatrixWorld(true);
    const inner = rotG.children[0]; inner.position.set(0, 0, 0); rotG.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rotG), c = box.getCenter(new THREE.Vector3());
    // move so the footprint is centred and the part rests on y = 0
    const off = new THREE.Vector3(-c.x, -box.min.y, -c.z).applyMatrix4(new THREE.Matrix4().copy(rotG.matrixWorld).invert().setPosition(0, 0, 0));
    inner.position.copy(off); rotG.updateMatrixWorld(true);
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z) * 1.6 || 10; grid.scale.setScalar(span);
    $('#cInfo', d).textContent = `${fmt(size.x)} × ${fmt(size.z)} mm footprint · ${fmt(size.y)} mm tall${tris ? ' · ' + tris.toLocaleString() + ' triangles' : ''}${fileName ? ' · ' + fileName : ''}`;
    draw();
  }
  function draw() { if (!rotG) return; const cam = isoCamera(rotG, canvas.width / canvas.height); renderer.setSize(canvas.clientWidth || 340, canvas.clientHeight || 260, false); renderer.render(scene, cam); }
  function setModel(obj, startRot) {
    if (rotG) scene.remove(rotG);
    model = obj; rotG = new THREE.Group(); const inner = new THREE.Group(); inner.add(model); rotG.add(inner);
    if (startRot) rotG.quaternion.copy(startRot);
    scene.add(rotG); $('#cBody', d).hidden = false; $('#cDrop', d).hidden = true; frameModel(); validate();
  }
  d.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
    if (!rotG) return; const ax = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[b.dataset.r];
    rotG.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, Math.PI / 2)); frameModel(); rotated = true;
  });
  let rotated = false;

  async function takeFile(file) {
    if (!file) return;
    if (!/\.(step|stp)$/i.test(file.name)) return msg('Please choose a .step or .stp file.', true);
    if (file.size > MAX_MB * 1048576) return msg(`That file is ${Math.round(file.size / 1048576)} MB — the limit here is ${MAX_MB} MB.`, true);
    busy = true; validate(); msg(`Reading ${file.name} (${(file.size / 1048576).toFixed(1)} MB)… the first time also loads the 7 MB STEP reader.`);
    try {
      const res = await readStep(await file.arrayBuffer());
      if (!res.meshes?.length) throw new Error('No solid geometry found in this STEP file.');
      const o = stepToObject(res); fileName = file.name; tris = o.tris;
      // STEP is Z-up; the studio is Y-up
      setModel(o.root, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
      if (!$('#cPn', d).value) $('#cPn', d).value = file.name.replace(/\.(step|stp)$/i, '');
      msg(tris > 600000 ? 'Heavy model — it may slow the studio down. Consider simplifying it in CAD.' : '');
    } catch (err) { msg(err.message, true); }
    busy = false; validate();
  }
  $('#cPick', d).onclick = () => $('#cFile', d).click();
  $('#cFile', d).onchange = ev => takeFile(ev.target.files[0]);
  const drop = $('#cDrop', d);
  drop.ondragover = ev => { ev.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = ev => { ev.preventDefault(); drop.classList.remove('over'); takeFile(ev.dataTransfer.files[0]); };

  function category() { return catSel.value === NEW_CAT ? $('#cNewCat', d).value.trim() : catSel.value; }
  function validate() { $('#cSave', d).disabled = busy || !rotG || !$('#cPn', d).value.trim() || !$('#cName', d).value.trim() || !category(); }
  ['#cPn', '#cName', '#cNewCat'].forEach(s => $(s, d).oninput = validate);

  function close() { d.hidden = true; renderer.dispose(); renderer.forceContextLoss(); document.removeEventListener('keydown', onKey, true); }
  const onKey = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  $('#cCancel', d).onclick = close;
  d.onclick = ev => { if (ev.target === d && !busy) close(); };

  $('#cSave', d).onclick = async () => {
    validate(); if ($('#cSave', d).disabled) return;
    busy = true; validate(); msg('Saving…');
    try {
      rotG.updateMatrixWorld(true);
      const glb = await new GLTFExporter().parseAsync(rotG, { binary: true });
      const thumb = makeThumb(rotG);
      const size = new THREE.Box3().setFromObject(rotG).getSize(new THREE.Vector3());
      const pn = $('#cPn', d).value.trim(), stack = $('#cStack', d).checked, price = parseFloat($('#cPrice', d).value);
      const id = e.id || 'custom_' + (pn.replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^-|-$/g, '') || 'part') + '_' + Math.random().toString(36).slice(2, 6);
      const entry = {
        id, name: $('#cName', d).value.trim(), vendor: $('#cVendor', d).value.trim() || 'Custom', part_number: pn,
        category: category(), role: stack ? 'post' : 'mount', description: $('#cDesc', d).value.trim(),
        specs: { envelope: `${fmt(size.x)} × ${fmt(size.z)} × ${fmt(size.y)} mm (W × D × H)`, ...(fileName || e.specs?.source_file ? { source_file: fileName || e.specs.source_file } : {}) },
        url: $('#cUrl', d).value.trim() || null, price_usd: Number.isFinite(price) ? price : null,
        units: 'mm', orient: { rot_deg: [0, 0, 0] }, anchors: { bottom: 'auto', top: stack ? 'auto' : null }, snap: 'hole',
        notes: 'Custom part — stored in this browser only.', custom: true, added: e.added || new Date().toISOString().slice(0, 10),
      };
      await dbPut({ id, entry, glb, thumb });
      const full = toEntry({ id, entry, glb, thumb });
      close(); opts.onSave?.(full, edit, rotated || !edit);
    } catch (err) { console.error(err); busy = false; validate(); msg('Could not save: ' + err.message, true); }
  };

  if (edit) {
    msg('Loading…');
    new GLTFLoader().loadAsync(opts.entry.files.model).then(g => { fileName = ''; setModel(g.scene); msg(''); }).catch(err => msg(err.message, true));
  }
  if (opts.file) takeFile(opts.file);
  validate();
  setTimeout(() => (edit ? $('#cName', d) : $('#cPick', d)).focus(), 0);
}

// ---------------------------------------------------------------- export for the shared repo
function download(name, data, type) {
  const a = document.createElement('a');
  a.href = typeof data === 'string' && data.startsWith('data:') ? data : URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  if (a.href.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/** Download model.glb, thumb image and the library.json entry, ready to add to the GitHub repo (see CONTRIBUTING.md). */
export async function exportCustomPart(entry) {
  const recs = await dbAll(); const rec = recs.find(r => r.id === entry.id); if (!rec) return;
  const repoId = rec.entry.id.replace(/^custom_/, '').replace(/_[a-z0-9]{4}$/, '');
  const ext = rec.thumb.startsWith('data:image/webp') ? 'webp' : 'png';
  const { custom, added, ...clean } = rec.entry;
  const out = { ...clean, id: repoId, notes: '', files: { model: `library/components/${repoId}/model.glb`, thumb: `library/components/${repoId}/thumb.${ext}` } };
  download(`${repoId}__model.glb`, rec.glb, 'model/gltf-binary');
  setTimeout(() => download(`${repoId}__thumb.${ext}`, rec.thumb), 300);
  setTimeout(() => download(`${repoId}__library-entry.json`, JSON.stringify(out, null, 2), 'application/json'), 600);
}
