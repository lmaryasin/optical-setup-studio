// Optical Setup Studio — LEGO-style optical breadboard builder
// Units: millimetres. World is Y-up; breadboard top surface at y = 0, centred on the origin.
import * as THREE from 'three';
import {savedRotation,saveRotation,legacySeatTilt,orientationLabel} from './rotation.js';
import {makeRotationRings} from './rotation-rings.js';
import {createRayPanel} from './ray-panel.js';
import {exampleId, readExample} from './examples.js';
import { pedestalJoint, mateProblem, jointMatrix } from './mounting.js';
import { references, distances, boardRefs, worldPoint } from './references.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadCustomParts, openCustomDialog, deleteCustomPart, exportCustomPart } from './custom.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STORE = exampleId ? 'oss.example.'+exampleId+'.v1' : new URLSearchParams(location.search).has('review') ? 'oss.review.setup.v1' : 'oss.setup.v1';
const DEFAULT_BOARD = 'newport_M-SA2-12';

// ---------------------------------------------------------------- state
let LIB = null, BOARDS = null;            // library.json, breadboards/index.json
const COMP = new Map();                     // id -> component entry
const BOARD = new Map();                    // id -> breadboard entry
let state = { board: null, parts: [], covers: [] };
let uidSeq = 1;
let selected = null;                        // part uid
let selCover = null;                        // cover index
const undoStack = [], redoStack = [];

// ---------------------------------------------------------------- three setup
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color();
const camera = new THREE.PerspectiveCamera(35, 1, 1, 50000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
controls.maxPolarAngle = Math.PI * 0.495;

scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa0a8, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xffffff, 0.55);
fill.position.set(-600, 400, -800);
scene.add(fill);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.12 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const floorGrid = new THREE.Group(); scene.add(floorGrid);
const dimGroup = new THREE.Group(); scene.add(dimGroup);
const boardGroup = new THREE.Group(); scene.add(boardGroup);
const partsRoot = new THREE.Group(); scene.add(partsRoot);
const coverGroup = new THREE.Group(); scene.add(coverGroup);
const overlay = new THREE.Group(); scene.add(overlay);

const snapRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 6.2, 32), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.9, depthTest: false }));
snapRing.rotation.x = -Math.PI / 2; snapRing.renderOrder = 10; snapRing.visible = false; overlay.add(snapRing);
const selBox = new THREE.Box3Helper(new THREE.Box3()); selBox.visible = false; overlay.add(selBox);

function resize() {
  const r = stage.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// ---------------------------------------------------------------- materials
const MAT = {
  anod: new THREE.MeshStandardMaterial({ color: 0x2e3035, metalness: 0.3, roughness: 0.5 }),
  boardAnod: new THREE.MeshStandardMaterial({ color: 0x24262a, metalness: 0.25, roughness: 0.62 }),
  ss: new THREE.MeshStandardMaterial({ color: 0xa9adb3, metalness: 0.75, roughness: 0.38 }),
  side: new THREE.MeshStandardMaterial({ color: 0x141414, metalness: 0.05, roughness: 0.7 }),
  hole: new THREE.MeshBasicMaterial({ color: 0x050505 }),
  cbore: new THREE.MeshBasicMaterial({ color: 0x0b0b0b }),
  alu: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.6, roughness: 0.4 }),
  coverWall: new THREE.MeshStandardMaterial({ color: 0x3d7bd9, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, roughness: 0.3 }),
  coverEdge: new THREE.LineBasicMaterial({ toneMapped: false }),
  coverSel: new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
  draft: new THREE.LineBasicMaterial({ toneMapped: false, depthTest: false }),
};

// ---------------------------------------------------------------- breadboard
let board = null;           // { meta, W, L, T, holes:[{x,z,th}], cb:[{x,z}], grid, minX, minZ, pitch }
const themeButton = $('#btnTheme');
const drawing = {};
function applyTheme() {
  const style = getComputedStyle(document.documentElement);
  const color = name => style.getPropertyValue(name).trim();
  drawing.background = color('--viewport');
  drawing.dimension = color('--dimension');
  drawing.gridMajor = color('--grid-major');
  drawing.gridMinor = color('--grid-minor');
  scene.background.set(drawing.background);
  for (const material of [snapRing.material, selBox.material, MAT.coverSel, MAT.draft]) {
    material.color.set(color('--selection'));
  }
  selBox.material.toneMapped = false;
  MAT.coverEdge.color.set(color('--cover-edge'));
  const dark = document.documentElement.dataset.theme === 'dark';
  themeButton.setAttribute('aria-pressed', String(dark));
  themeButton.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  if (board) buildDrafting(board.W, board.L, board.T, board.meta.circular);
}
themeButton.addEventListener('click', () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('oss.theme.v1', root.dataset.theme); } catch { /* Session-only preference. */ }
  applyTheme();
});
applyTheme();

async function loadBoard(id) {
  stopPicking();
  const meta = BOARD.get(id) || BOARD.get(DEFAULT_BOARD);
  const holesData = await (await fetch(meta.holes)).json();
  boardGroup.clear();
  const W = meta.W, L = meta.L, T = meta.T;
  const top = meta.kind === 'solid' ? MAT.boardAnod : MAT.ss;
  const sideM = meta.kind === 'solid' ? MAT.boardAnod : MAT.side;
  let plate;
  if (meta.circular) {
    plate = new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2, T, 128), [sideM, top, sideM]);
  } else {
    plate = new THREE.Mesh(new THREE.BoxGeometry(W, T, L), [sideM, sideM, top, sideM, sideM, sideM]);
  }
  plate.position.y = -T / 2; plate.receiveShadow = true; plate.castShadow = true; plate.userData.isBoard = true;
  boardGroup.add(plate);
  const holes = holesData.taps.map(([x, y, th]) => ({ x: x - W / 2, z: y - L / 2, th }));
  const cb = holesData.cbores.map(([x, y]) => ({ x: x - W / 2, z: y - L / 2 }));
  const R = { 'M6': 2.6, '1/4-20': 2.65, 'M4': 1.75, '8-32': 1.45, 'M3': 1.3, '4-40': 1.2 };
  const disc = new THREE.CircleGeometry(1, 14); disc.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(disc, MAT.hole, holes.length);
  const m4 = new THREE.Matrix4();
  holes.forEach((h, i) => { const r = R[h.th] || 2.6; m4.makeScale(r, 1, r).setPosition(h.x, 0.06, h.z); im.setMatrixAt(i, m4); });
  boardGroup.add(im);
  if (cb.length) {
    const cbm = new THREE.InstancedMesh(new THREE.CircleGeometry(5.6, 28).rotateX(-Math.PI / 2), MAT.cbore, cb.length);
    cb.forEach((c, i) => { m4.makeTranslation(c.x, 0.07, c.z); cbm.setMatrixAt(i, m4); });
    boardGroup.add(cbm);
  }
  // spatial hash for nearest-hole lookups
  const cell = Math.max(10, meta.pitch);
  const grid = new Map();
  holes.forEach(h => { const k = Math.floor(h.x / cell) + ',' + Math.floor(h.z / cell); (grid.get(k) || grid.set(k, []).get(k)).push(h); });
  const minX = Math.min(...holes.map(h => h.x)), minZ = Math.min(...holes.map(h => h.z));
  board = { meta, W, L, T, holes, cb, grid, cell, minX, minZ, pitch: meta.pitch };
  // lights / shadows / floor scaled to the board
  const S = Math.max(W, L);
  floor.scale.set(S * 3, S * 3, 1); floor.position.y = -T - 0.5;
  sun.position.set(S * 0.6, S * 1.4, S * 0.8);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -S; sc.right = sc.top = S; sc.near = 1; sc.far = S * 5; sc.updateProjectionMatrix();
  $('#boardName').textContent = `${meta.vendor} ${meta.part_number}`;
  $('#tbSize').textContent = `${meta.circular ? 'Ø' + fmt(W) : fmt(W) + ' × ' + fmt(L)} × ${fmt(T)}`;
  $('#tbGrid').textContent = `${meta.thread} @ ${fmt(meta.pitch)}`;
  buildDrafting(W, L, T, meta.circular);
  $$('.item[data-board]').forEach(e => e.classList.toggle('cur', e.dataset.board === meta.id));
  showWelcome(false);
}
// blank work area (no breadboard chosen yet)
function unloadBoard() {
  stopPicking();
  boardGroup.clear(); floorGrid.clear(); dimGroup.clear(); board = null;
  $('#boardName').textContent = '—'; $('#tbSize').textContent = '—'; $('#tbGrid').textContent = '—';
  $$('.item[data-board]').forEach(e => e.classList.remove('cur'));
  camera.position.set(520, 460, 620); controls.target.set(0, 0, 0); controls.update();
  showWelcome(true);
}
function showWelcome(on) {
  const w = $('#welcome'); if (!w) return;
  w.hidden = !on;
  if (on) {
    let saved = null;
    try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && s.board && BOARD.has(s.board)) saved = s; } catch (e) { }
    const r = $('#wRestore');
    r.hidden = !saved;
    if (saved) { const m = BOARD.get(saved.board); r.textContent = `Continue last setup — ${m.vendor} ${m.part_number}, ${saved.parts.length} part${saved.parts.length === 1 ? '' : 's'}`; }
  }
}
const fmt = v => (Math.round(v * 10) / 10).toString();

// ---------------------------------------------------------------- drafting aids: floor grid + dimension lines
function textPlane(txt, h) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), px = 64;
  x.font = `500 ${px}px "IBM Plex Mono", ui-monospace, monospace`;
  c.width = Math.ceil(x.measureText(txt).width + px * 0.6); c.height = Math.ceil(px * 1.35);
  x.font = `500 ${px}px "IBM Plex Mono", ui-monospace, monospace`; x.fillStyle = drawing.background; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = drawing.dimension; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(txt, c.width / 2, c.height / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(h * c.width / c.height, h), new THREE.MeshBasicMaterial({ map: t, toneMapped: false, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; return m;
}
function clearDrafting(group) {
  const materials = new Set();
  group.traverse(obj => {
    obj.geometry?.dispose();
    if (obj.material) materials.add(obj.material);
  });
  for (const material of materials) {
    material.map?.dispose();
    material.dispose();
  }
  group.clear();
}
function buildDrafting(W, L, T, circular) {
  const S = Math.max(W, L), y = -T - 0.4;
  clearDrafting(floorGrid); clearDrafting(dimGroup);
  const step = S > 900 ? 100 : 50, n = Math.ceil(S * 2.4 / step) * 2;
  const g1 = new THREE.GridHelper(n * step, n, drawing.gridMajor, drawing.gridMinor); g1.material.toneMapped = false; g1.position.y = y - 0.2; floorGrid.add(g1);
  const lm = new THREE.LineBasicMaterial({ color: drawing.dimension, toneMapped: false });
  const seg = pts => new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p))), lm);
  const th = Math.max(10, S * 0.04), gap = S * 0.075, tick = th * 0.45, yy = y + 0.3;
  const dim = (a, b, off, axis, label) => { // a,b along the edge; dimension line offset outward
    const P = (u, v) => axis === 'x' ? [u, yy, v] : [v, yy, u];
    const g = new THREE.Group();
    g.add(seg([P(a, off.edge), P(a, off.line + Math.sign(off.line - off.edge) * tick), P(b, off.edge), P(b, off.line + Math.sign(off.line - off.edge) * tick),
      P(a, off.line), P(b, off.line),
      P(a - tick * 0.7, off.line + tick * 0.7), P(a + tick * 0.7, off.line - tick * 0.7), P(b - tick * 0.7, off.line + tick * 0.7), P(b + tick * 0.7, off.line - tick * 0.7)]));
    const t = textPlane(label + ' mm', th); const [px, , pz] = P((a + b) / 2, off.line); t.position.set(px, yy + 0.1, pz);
    if (axis === 'z') t.rotation.z = Math.PI / 2;
    g.add(t); dimGroup.add(g);
  };
  if (circular) { dim(-W / 2, W / 2, { edge: L / 2 * 0, line: L / 2 + gap }, 'x', 'Ø' + fmt(W)); }
  else { dim(-W / 2, W / 2, { edge: L / 2, line: L / 2 + gap }, 'x', fmt(W)); dim(-L / 2, L / 2, { edge: -W / 2, line: -W / 2 - gap }, 'z', fmt(L)); }
  // origin marker (hole-coordinate datum, back-left corner)
  if (circular) return;
  const o = new THREE.Group(), r = th * 0.9;
  o.add(seg([[-r * 1.6, 0, 0], [r * 1.6, 0, 0], [0, 0, -r * 1.6], [0, 0, r * 1.6]]));
  const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.75, r, 40), new THREE.MeshBasicMaterial({ color: drawing.dimension, toneMapped: false, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; o.add(ring);
  o.position.set(-W / 2, 0.15, -L / 2); dimGroup.add(o);
}

function nearestHole(x, z, maxD) {
  if (!board) return null;
  const c = board.cell, cx = Math.floor(x / c), cz = Math.floor(z / c);
  let best = null, bd = maxD * maxD;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const arr = board.grid.get((cx + i) + ',' + (cz + j)); if (!arr) continue;
    for (const h of arr) { const d = (h.x - x) ** 2 + (h.z - z) ** 2; if (d < bd) { bd = d; best = h; } }
  }
  return best;
}
function onBoard(x, z) {
  if (!board) return false;
  if (board.meta.circular) return Math.hypot(x, z) <= board.W / 2;
  return Math.abs(x) <= board.W / 2 && Math.abs(z) <= board.L / 2;
}

// ---------------------------------------------------------------- models
const loader = new GLTFLoader();
const modelCache = new Map();  // key comp|tilt -> Promise<{proto, top, size}>
const isDefaultSW = c => c.b > 0.5 && c.b >= c.r && c.b - Math.min(c.r, c.g) < 0.35 && Math.min(c.r, c.g, c.b) > 0.45;

function prepModel(comp, tilt, placement = null) {
  const key = comp.id + '|' + tilt + (placement ? '|example' : '');
  if (modelCache.has(key)) return modelCache.get(key);
  const p = (async () => {
    let obj;
    const proc = comp.files?.procedural;
    if (proc) {
      if (proc.type === 'cylinder') {
        obj = new THREE.Mesh(new THREE.CylinderGeometry(proc.d / 2, proc.d / 2, proc.h, 48),
          new THREE.MeshStandardMaterial({ color: proc.color || 0x9aa0a6, metalness: 0.7, roughness: 0.35 }));
        obj.position.y = proc.h / 2;
        const g = new THREE.Group(); g.add(obj); obj = g;
      }
    } else {
      const gltf = await loader.loadAsync(comp.files.model);
      obj = gltf.scene;
      const dark = !/^(lens_|mcmaster_|nmb_|thk_|ledex_)/.test(comp.id);
      obj.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true;
        const fix = m => {
          if (m.color && m.name !== 'default' && !(m.transmission > 0) && !/glass/i.test(m.name) && isDefaultSW(m.color)) return dark ? MAT.anod : MAT.alu;
          if (comp.id.startsWith('lens_') || m.transmission > 0 || /glass/i.test(m.name || '')) return new THREE.MeshPhysicalMaterial({ color: 0xbfe3ff, transmission: 0.6, roughness: 0.05, thickness: 3, transparent: true, opacity: 0.75 });
          return m;
        };
        o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
      });
    }
    const rot = placement?.rot_deg || comp.orient?.rot_deg || [0, 0, 0];
    const inner = new THREE.Group(); inner.name = 'oss.catalog-frame'; inner.add(obj);
    inner.rotation.set(THREE.MathUtils.degToRad(rot[0]), THREE.MathUtils.degToRad(rot[1]), THREE.MathUtils.degToRad(rot[2]), 'XYZ');
    const tiltG = new THREE.Group(); tiltG.add(inner); tiltG.rotation.x = tilt * Math.PI / 2;
    tiltG.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(tiltG);
    let bottom;
    const ab = (placement || comp.anchors)?.bottom;
    if (Array.isArray(ab) && tilt === 0) bottom = new THREE.Vector3(...ab).applyEuler(inner.rotation);
    else bottom = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
    const wrap = new THREE.Group(); wrap.add(tiltG); tiltG.position.copy(bottom).negate();
    let top = null;
    const at = (placement || comp.anchors)?.top;
    if (Array.isArray(at)) {
      top = new THREE.Vector3(...at).applyEuler(inner.rotation).applyEuler(tiltG.rotation).sub(bottom);
    } else if (at) {
      top = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2).sub(bottom);
    }
    const size = box.getSize(new THREE.Vector3());
    box.translate(tiltG.position);
    return { proto: wrap, top, size, bounds: box };
  })();
  modelCache.set(key, p);
  return p;
}

// ---------------------------------------------------------------- scene build from state
const groups = new Map(); // uid -> THREE.Group
let buildToken = 0;
async function rebuild() {
  const token = ++buildToken;
  const prepared = new Map();
  await Promise.all(state.parts.map(async p => {
    const c = COMP.get(p.comp); if (!c) return;
    prepared.set(p.uid, await prepModel(c, p.tilt || 0, p.useExamplePlacement ? c.examplePlacement : null));
  }));
  if (token !== buildToken) return;
  partsRoot.clear(); groups.clear();
  for (const p of state.parts) {
    const pm = prepared.get(p.uid); if (!pm) continue;
    const g = new THREE.Group();
    const m = pm.proto.clone(true);
    m.traverse(o => { if (o.isMesh) o.userData.uid = p.uid; });
    g.add(m); g.userData = { uid: p.uid, top: pm.top, size: pm.size, bounds: pm.bounds, referenceFrame: m.getObjectByName('oss.catalog-frame') };
    g.quaternion.copy(savedRotation(p));
    groups.set(p.uid, g);
  }
  for (const p of state.parts) {
    const g = groups.get(p.uid); if (!g) continue;
    const parent = p.parent && groups.get(p.parent);
    if (parent && p.mate) {
      const pose=mountedPose(p,parent,g);
      if (pose) { pose.decompose(g.position,g.quaternion,g.scale); parent.add(g); continue; }
      delete p.mate; p.parent=null;
    }
    if (p.parent && parent && parent.userData.top) {
      g.position.copy(parent.userData.top);
      if (p.followSeat) {
        // The catalog orientation is already in the prepared seat. A user tilt
        // lives inside the carrier mesh and must also turn the mounted optic.
        const seatTilt = legacySeatTilt(partOf(p.parent));
        g.position.add(new THREE.Vector3(0,p.off||0,0).applyQuaternion(seatTilt));
        g.quaternion.premultiply(seatTilt);
      } else g.position.y += (p.off || 0);
      parent.add(g);
    } else {
      p.parent = null;
      g.position.set(p.x || 0, p.lift || 0, p.z || 0);
      partsRoot.add(g);
    }
  }
  renderAxes();
  rayPanel.schedule();
  if (pickMode) renderPicks();
  if (mountPreview.visible) clearMountPreview();
  refreshHover();
  const inspected = partOf(selected);
  if (inspected) syncPlacement($('#pane-inspect'), inspected);
  buildCovers();
  updateSelection();
  renderBOM();
  $('#tbParts').textContent = state.parts.length;
  save();
}

// ---------------------------------------------------------------- history / persistence
const snapshot = () => JSON.stringify(state);
function commit() { undoStack.push(lastSnap); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; lastSnap = snapshot(); rebuild(); }
let lastSnap = snapshot();
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); state = JSON.parse(undoStack.pop()); lastSnap = snapshot(); afterRestore(); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); state = JSON.parse(redoStack.pop()); lastSnap = snapshot(); afterRestore(); }
async function afterRestore() {
  if (!state.board) { if (board) unloadBoard(); }
  else if (!board || board.meta.id !== state.board) await loadBoard(state.board);
  state.parts = state.parts.filter(p => COMP.has(p.comp));
  uidSeq = Math.max(1, ...state.parts.map(p => p.uid + 1));
  if (!state.parts.find(p => p.uid === selected)) selected = null;
  rebuild(); renderInspector();
}
function save() { if (!state.board) return; try { localStorage.setItem(STORE, snapshot()); } catch (e) { } } // never overwrite the last setup with an empty work area
function restore() {
  try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && s.board && Array.isArray(s.parts)) state = Object.assign({ covers: [] }, s); } catch (e) { }
  state.parts = state.parts.filter(p => COMP.has(p.comp));
  if (!BOARD.has(state.board)) state.board = DEFAULT_BOARD;
  uidSeq = Math.max(1, ...state.parts.map(p => p.uid + 1));
  lastSnap = snapshot();
}

// ---------------------------------------------------------------- camera views
let presetDirection = null;
const currentDirection = new THREE.Vector3();
function markView(view) {
  for (const button of $$('[data-view]')) {
    const active = button.dataset.view === view;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  }
}
controls.addEventListener('change', () => {
  if (!presetDirection) return;
  camera.getWorldDirection(currentDirection);
  if (currentDirection.dot(presetDirection) < 0.9999) {
    presetDirection = null;
    markView(null);
    $('#viewName').textContent = 'Orbit';
  }
});
function frame(view = 'iso') {
  if (!board) return;
  const S = Math.max(board.W, board.L);
  const d = S * 1.9;
  const t = new THREE.Vector3(0, 0, 0);
  const pos = view === 'top' ? new THREE.Vector3(0, d * 1.25, 0.001) : view === 'front' ? new THREE.Vector3(0, S * 0.18, d * 1.05) : new THREE.Vector3(d * 0.62, d * 0.62, d * 0.75);
  presetDirection = null;
  $('#viewName').textContent = { top: 'Top · plan', front: 'Front · elevation' }[view] || 'Isometric';
  camera.position.copy(pos); controls.target.copy(t); camera.near = Math.max(0.5, S / 800); camera.far = S * 30; camera.updateProjectionMatrix(); controls.update();
  presetDirection = camera.getWorldDirection(new THREE.Vector3());
  markView(view);
}
$$('[data-view]').forEach(b => b.onclick = () => frame(b.dataset.view));

// ---------------------------------------------------------------- picking & dragging
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function setNdc(e) { const r = renderer.domElement.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); }
function planeHit(height = 0) { plane.constant = -height; const v = new THREE.Vector3(); return ray.ray.intersectPlane(plane, v) ? v : null; }
function pickPart(exclude) {
  const hits = ray.intersectObjects(partsRoot.children, true);
  for (const h of hits) { const uid = h.object.userData.uid; if (uid != null && !(exclude && exclude.has(uid))) return { uid, point: h.point }; }
  return null;
}
const subtree = uid => { const s = new Set([uid]); let grow = true; while (grow) { grow = false; for (const p of state.parts) if (p.parent && s.has(p.parent) && !s.has(p.uid)) { s.add(p.uid); grow = true; } } return s; };
const partOf = uid => state.parts.find(p => p.uid === uid);
const childOf = uid => state.parts.find(p => p.parent === uid);

let drag = null; // {uid, ghost, target, startX, startY, moved, newComp}
function snapTarget(e, excl, lift = 0) {
  // 1) stacking onto a part that offers a free top anchor
  const hit = pickPart(excl);
  if (hit && !e.altKey && $('#layoutStack').checked) {
    let uid = hit.uid;
    // climb to the top-most free anchor in that stack
    for (let guard = 0; guard < 20; guard++) {
      const g = groups.get(uid); const c = childOf(uid);
      if (g?.userData.top && (!c || excl.has(c.uid))) return { type: 'stack', parent: uid };
      if (c && !excl.has(c.uid)) { uid = c.uid; continue; }
      break;
    }
  }
  const p = planeHit(lift); if (!p) return null;
  if (!e.altKey) {
    const h = nearestHole(p.x, p.z, Math.max(6, (board?.pitch || 25) * 0.75));
    if (h) return { type: 'hole', x: h.x, z: h.z };
  }
  return { type: 'free', x: p.x, z: p.z };
}
function placeGhost(g, t, lift) {
  if (!t) return;
  if (t.type === 'stack') {
    const pg = groups.get(t.parent); const wp = pg.localToWorld(pg.userData.top.clone());
    g.position.copy(wp);
    snapRing.visible = true; snapRing.position.set(wp.x, wp.y + 0.2, wp.z);
    status(`Layout stack (fit unverified) on ${COMP.get(partOf(t.parent).comp).part_number}`);
  } else {
    g.position.set(t.x, lift, t.z);
    snapRing.visible = t.type === 'hole'; snapRing.position.set(t.x, 0.2, t.z);
    status(t.type === 'hole' ? `Hole at X ${fmt(t.x + board.W / 2)} · Y ${fmt(t.z + board.L / 2)} mm` : (onBoard(t.x, t.z) ? 'Free placement' : 'Off the breadboard'));
  }
}
function status(s) { $('#status').textContent = s || ''; }
renderer.domElement.addEventListener('pointermove', e => {
  if (!board) return; setNdc(e); const v = planeHit();
  if (!v || !onBoard(v.x, v.z)) { $('#xy').textContent = 'X —   Y —'; return; }
  const h = nearestHole(v.x, v.z, board.pitch * 0.5);
  $('#xy').textContent = `X ${(v.x + board.W / 2).toFixed(1).padStart(6)}   Y ${(v.z + board.L / 2).toFixed(1).padStart(6)}` + (h ? `   ⌖ ${fmt(h.x + board.W / 2)}, ${fmt(h.z + board.L / 2)}` : '');
});
renderer.domElement.addEventListener('pointerleave', () => { $('#xy').textContent = 'X —   Y —'; scheduleHide(); });

// ---------------------------------------------------------------- on-model controls
const callout = document.createElement('div');
callout.className = 'callout';
callout.setAttribute('role', 'group');
callout.hidden = true;
stage.appendChild(callout);
let hoverUid = null, hideTimer = 0;
let hoverOrigin = null, panelRect = null;
const shortText = (t, n = 64) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).replace(/[\s,;·–-]+\S*$/, '') + '…' : t; };

function hideHover() {
  clearTimeout(hideTimer);
  hoverUid = null;
  hoverOrigin = panelRect = null;
  callout.hidden = true;
}
function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = 0;
    if (!callout.matches(':hover') && !callout.querySelector(':focus-visible')) hideHover();
  }, 350);
}
function editButton(action, label, title) {
  return `<button type="button" data-edit="${action}" aria-label="${title}" title="${title}">${label}</button>`;
}
function placementControls(p) {
  const pitch = fmt(board.pitch);
  const target = p.parent ? 'stack' : 'part';
  return `<div class="placement" data-mounted="${Boolean(p.parent)}">
    <div class="plan-pad" role="group" aria-label="Move ${target} on the board">
      <span class="axis-label">XY · ${pitch} mm</span>
      ${editButton('back', '↑', 'Move ' + target + ' one pitch in −Y')}
      ${editButton('left', '←', 'Move ' + target + ' one pitch in −X')}
      <span class="pad-hub" aria-hidden="true"></span>
      ${editButton('right', '→', 'Move ' + target + ' one pitch in +X')}
      ${editButton('front', '↓', 'Move ' + target + ' one pitch in +Y')}
    </div>
    <div class="lift-pad" role="group" aria-label="Height above breadboard">
      <span class="axis-label">Height <output data-height>${fmt(mountHeight(p))} mm</output></span>
      <div class="lift-steps">${editButton('raise', '+5', 'Raise 5 mm')}${editButton('lower', '−5', 'Lower 5 mm')}</div>
      ${editButton('land', '↓ To board', 'Place on breadboard at the current X and Y')}
    </div></div>`;
}
function editStrip() {
  return `<div class="edit-strip">${editButton('rings','Rotate ⤾','Show rotation rings')}</div>
    <div class="edit-strip">${editButton('copy','Duplicate','Duplicate part')}${editButton('delete','Delete','Delete part')}</div>`;
}
function syncPlacement(el, p) {
  const output = $('[data-height]', el);
  if (!output) return;
  output.value = fmt(mountHeight(p)) + ' mm';
  for (const button of $$('[data-edit="raise"],[data-edit="rings"]',el)) button.disabled=Boolean(p.mate);
  $('[data-edit="lower"]', el).disabled = Boolean(p.mate) || liftOffset(p) <= minOffset(p);
  $('[data-edit="land"]', el).disabled = !p.parent && !(p.lift > 0);
}
function refreshHover() {
  if (hoverUid == null) return;
  const p = partOf(hoverUid);
  if (!p) { hideHover(); return; }
  const pad = $('.placement', callout);
  if (pad.dataset.mounted !== String(Boolean(p.parent))) pad.outerHTML = placementControls(p);
  syncPlacement(callout, p);
  positionCallout();
}

// Project the hovered model's own bounds. A post's children may extend well beyond it.
function modelScreenBounds(group, viewport) {
  group.updateWorldMatrix(true, false);
  const { min, max } = group.userData.bounds;
  const point = new THREE.Vector3();
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
    point.set(x, y, z).applyMatrix4(group.matrixWorld).project(camera);
    if (point.z < -1 || point.z > 1) return viewport;
    const px = viewport.left + (point.x + 1) * viewport.width / 2;
    const py = viewport.top + (1 - point.y) * viewport.height / 2;
    bounds.left = Math.min(bounds.left, px); bounds.right = Math.max(bounds.right, px);
    bounds.top = Math.min(bounds.top, py); bounds.bottom = Math.max(bounds.bottom, py);
  }
  return bounds;
}
function positionCallout() {
  const group = groups.get(hoverUid);
  if (!group) return hideHover();
  const area = stage.getBoundingClientRect(), model = modelScreenBounds(group, area);
  const ringBounds=hoverUid===selected && rotationRings.envelope();
  if(ringBounds && model!==area){
    model.left=Math.min(model.left,ringBounds.left);model.right=Math.max(model.right,ringBounds.right);
    model.top=Math.min(model.top,ringBounds.top);model.bottom=Math.max(model.bottom,ringBounds.bottom);
  }
  const gap = 14, left = area.left + 6, right = area.right - 6;
  const top = $('.stagehead', stage).getBoundingClientRect().bottom + 3;
  const bottom = $('.statusbar', stage).getBoundingClientRect().top - 3;
  const clamp = THREE.MathUtils.clamp;
  callout.style.maxHeight = Math.max(1, bottom - top) + 'px';
  const w = callout.offsetWidth, h = callout.offsetHeight;
  const above = model.top - gap - top, below = bottom - model.bottom - gap;
  const center = (model.left + model.right) / 2;
  let x = center + 16;
  if (x + w > right) x = center - w - 16;
  x = clamp(x, left, right - w);
  let y;
  if (above >= h) {
    y = model.top - gap - h;
  } else if (right - model.right >= w + gap || model.left - left >= w + gap) {
    x = right - model.right >= w + gap ? model.right + gap : model.left - gap - w;
    y = clamp(model.top - h / 2, top, bottom - h);
  } else if (Math.max(above, below) >= 88) {
    const useAbove = below < h && above >= below;
    const height = Math.min(h, useAbove ? above : below);
    callout.style.maxHeight = Math.floor(height) + 'px';
    y = useAbove ? model.top - gap - height : model.bottom + gap;
  } else {
    // At extreme zoom the part can fill the canvas. Park the card in the properties pane.
    const side = $('.side').getBoundingClientRect();
    x = clamp(side.left + 6, 4, innerWidth - w - 4);
    y = side.top + 5;
    callout.style.maxHeight = Math.max(1, side.height - 10) + 'px';
  }
  callout.style.left = Math.round(x - area.left) + 'px';
  callout.style.top = Math.round(y - area.top) + 'px';
  panelRect = callout.getBoundingClientRect();
}
// Keep the gap traversable without putting an invisible click target over the canvas.
function headingToPanel(e) {
  if (!hoverOrigin || !panelRect) return false;
  const { left, right, top, bottom } = panelRect;
  const { x, y } = hoverOrigin;
  const vertical = y < top || y > bottom;
  const edge = vertical ? THREE.MathUtils.clamp(y, top, bottom) : THREE.MathUtils.clamp(x, left, right);
  const start = vertical ? y : x;
  if (edge === start) return false;
  const t = ((vertical ? e.clientY : e.clientX) - start) / (edge - start);
  if (t < 0 || t > 1) return false;
  const origin = vertical ? x : y, at = vertical ? e.clientX : e.clientY;
  return at >= origin + t * ((vertical ? left : top) - origin) - 8 &&
         at <= origin + t * ((vertical ? right : bottom) - origin) + 8;
}
controls.addEventListener('change', () => { if (hoverUid != null) positionCallout(); });
function showHover(uid, e) {
  clearTimeout(hideTimer); hideTimer = 0;
  hoverOrigin = { x: e.clientX, y: e.clientY };
  if (uid === hoverUid) return;
  const p = partOf(uid), c = p && COMP.get(p.comp);
  if (!c) return hideHover();
  hoverUid = uid;
  const specs = c.specs || {};
  const key = ['diameter', 'height', 'travel', 'wavelength', 'aperture', 'focal_length', 'envelope'].find(k => specs[k]);
  const meta = [c.vendor.replace(/ \(MKS\)/, ''), c.category, key && shortText(specs[key], 28)].filter(Boolean).join(' · ');
  callout.setAttribute('aria-label', c.part_number + ' model controls');
  callout.innerHTML = `<div class="cbox"><div class="cpn">${esc(c.part_number)}</div>
    <div class="cnm">${esc(shortText(c.name))}</div><div class="cmeta">${esc(meta)}</div>
    ${placementControls(p)}${editStrip()}</div>`;
  callout.hidden = false;
  syncPlacement(callout, p);
  positionCallout();
}
callout.addEventListener('pointerenter', () => clearTimeout(hideTimer));
callout.addEventListener('pointerleave', scheduleHide);
callout.addEventListener('focusout', scheduleHide);
callout.addEventListener('click', e => {
  const button = e.target.closest('[data-edit]');
  if (button && !button.disabled) editModel(hoverUid, button.dataset.edit);
});
document.addEventListener('pointerdown', e => {
  if (!callout.contains(e.target)) hideHover();
}, true);
stage.addEventListener('wheel', e => {
  if (!callout.contains(e.target)) hideHover();
}, { passive: true });
new ResizeObserver(hideHover).observe(stage);
renderer.domElement.addEventListener('pointermove', e => {
  if (drag || tool || e.buttons) { hideHover(); return; }
  if (e.pointerType === 'touch') return;
  setNdc(e);
  const hit = pickPart();
  if (hit && hit.uid === hoverUid) return showHover(hit.uid, e);
  if (headingToPanel(e)) { clearTimeout(hideTimer); hideTimer = 0; return; }
  if (hit) showHover(hit.uid, e);
  else if (hoverUid != null && !hideTimer) scheduleHide();
});

renderer.domElement.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  setNdc(e);
  if (tool) { coverClick(e); return; }
  const hit = pickPart();
  if (hit) {
    select(hit.uid);
    if (partOf(hit.uid).mate) {showHover(hit.uid,e);status('Use To board to release the mounted part.');return;}
    const g = groups.get(hit.uid);
    drag = { uid: hit.uid, startX: e.clientX, startY: e.clientY, moved: false, lift: partOf(hit.uid).parent ? 0 : (partOf(hit.uid).lift || 0), excl: subtree(hit.uid), g };
    controls.enabled = false;
    renderer.domElement.setPointerCapture(e.pointerId);
  } else {
    const ci = pickCover(); if (ci != null) { selectCover(ci); return; }
    select(null);
  }
});
renderer.domElement.addEventListener('pointermove', e => {
  setNdc(e);
  if (tool) { coverMove(e); return; }
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
  if (!drag.moved) { // detach to world for preview
    drag.moved = true;
    const g=drag.g;
    drag.worldRotation=g.getWorldQuaternion(new THREE.Quaternion());
    partsRoot.attach(g);
  }
  drag.target = snapTarget(e, drag.excl, drag.lift);
  placeGhost(drag.g, drag.target, drag.lift);
  previewAlignment(e,drag);
  if(state.rays?.enabled || state.example)rayPanel.schedule();
});
renderer.domElement.addEventListener('pointerup', e => {
  controls.enabled = true; snapRing.visible = false;
  if (!drag) return;
  const d = drag; drag = null;
  alignmentLine.visible=false;
  if (d.moved && e.altKey) { setNdc(e); d.target=snapTarget(e,d.excl,d.lift); }
  if (!d.moved) { showHover(d.uid, e); return; }
  if (!d.target) { rebuild(); status(''); return; }
  const p = partOf(d.uid); const t = d.target;
  if(t.type!=='stack' && !onBoard(t.x,t.z)){rebuild();status('Dropped outside the breadboard — move cancelled');return;}
  delete p.followSeat;
  if(t.type==='stack'){
    p.parent=t.parent;p.off=0;p.lift=0;
    const parentWorld=groups.get(t.parent).getWorldQuaternion(new THREE.Quaternion());
    saveRotation(p,parentWorld.invert().multiply(d.worldRotation));
  }else{
    p.parent=null;p.x=t.x;p.z=t.z;p.off=0;p.lift=t.lift??d.lift;
    saveRotation(p,d.worldRotation);
  }
  status(''); commit(); renderInspector();
});

renderer.domElement.addEventListener('pointercancel', () => {
  alignmentLine.visible=false;
  if (drag?.moved) rebuild();
  drag = null; controls.enabled = true; snapRing.visible = false; status('');
});

// drag from library
const dropTypes = 'application/x-oss-comp';
stage.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes(dropTypes)) return;
  e.preventDefault(); setNdc(e);
  const t = snapTarget(e, new Set());
  if (t) { snapRing.visible = t.type !== 'free'; snapRing.position.set(t.x ?? 0, 0.2, t.z ?? 0); if (t.type === 'stack') { const pg = groups.get(t.parent); const wp = pg.localToWorld(pg.userData.top.clone()); snapRing.position.set(wp.x, wp.y + 0.2, wp.z); } }
});
stage.addEventListener('dragleave', () => snapRing.visible = false);
stage.addEventListener('drop', e => {
  const id = e.dataTransfer.getData(dropTypes); if (!id) return;
  e.preventDefault(); setNdc(e); snapRing.visible = false;
  const t = snapTarget(e, new Set());
  addPart(id, t);
});
function addPart(id, t) {
  const c = COMP.get(id); if (!c) return;
  if (!board) { status('Choose a breadboard first — open the Newport or Thorlabs boards tab.'); const w = $('#welcome'); w.classList.remove('nudge'); void w.offsetWidth; w.classList.add('nudge'); return; }
  const p = { uid: uidSeq++, comp: id, x: 0, z: 0, rot: 0, tilt: 0, parent: null, off: 0 };
  if (t?.type === 'stack') {p.parent=t.parent;if(t.followSeat)p.followSeat=true;}
  else if (t && onBoard(t.x, t.z)) { p.x = t.x; p.z = t.z; }
  else { // first free hole near the centre
    const used = new Set(state.parts.filter(q => !q.parent).map(q => fmt(q.x) + ',' + fmt(q.z)));
    const sorted = [...board.holes].sort((a, b) => (a.x ** 2 + a.z ** 2) - (b.x ** 2 + b.z ** 2));
    const h = sorted.find(h => !used.has(fmt(h.x) + ',' + fmt(h.z))) || { x: 0, z: 0 };
    p.x = h.x; p.z = h.z;
  }
  state.parts.push(p); selected = p.uid; commit(); renderInspector();
}

// ---------------------------------------------------------------- selection & editing
function select(uid) { selected = uid; if (uid != null) selCover = null; updateSelection(); renderInspector(); buildCovers(); }
function updateSelection() {
  const g = selected != null && groups.get(selected);
  if (g) { selBox.box.setFromObject(g.children[0]); selBox.visible = true; } else selBox.visible = false;
}
function rotate(step) { rotationRings.nudge('Z',step); }
function setRings(on){
  rotationRings.setEnabled(on);hideHover();renderInspector();
}
// Board X/Y map to world X/Z. A root's lift and a child's offset are measured at its mounting anchor.
function liftOffset(p) { return (p.parent ? p.off : p.lift) || 0; }
function mountHeight(p) {
  if (groups.has(p.uid)) return groups.get(p.uid).getWorldPosition(new THREE.Vector3()).y;
  if (!p.parent) return p.lift || 0;
  const parent = partOf(p.parent);
  return (parent ? mountHeight(parent) : 0) + (groups.get(p.parent)?.userData.top?.y || 0) + (p.off || 0);
}
function minOffset(p) {
  return p.parent ? Math.min(0, 2 - (groups.get(p.parent)?.userData.top?.y || 0)) : 0;
}
function nudge(p, dx, dz) {
  // Moving a mounted child carries its support assembly so the mounting axes stay aligned.
  while (p.parent) p = partOf(p.parent);
  const x = p.x + dx * board.pitch, z = p.z + dz * board.pitch;
  if (!onBoard(x, z)) { status('Board edge · move cancelled'); return false; }
  p.x = x; p.z = z;
  return true;
}
function liftPart(p, dy) {
  if (p.mate) return false;
  const before = liftOffset(p), after = Math.max(minOffset(p), before + dy);
  if (before === after) return false;
  if (p.parent) p.off = after;
  else p.lift = after;
  return true;
}
function landPart(p) {
  if (p.parent) {
    const g = groups.get(p.uid);
    if (!g) return false;
    g.updateWorldMatrix(true, false);
    const m = g.matrixWorld.elements;
    if (!onBoard(m[12], m[14])) { status('Mounting point is outside the breadboard'); return false; }
    p.x = m[12]; p.z = m[14];
    saveRotation(p,g.getWorldQuaternion(new THREE.Quaternion()));
    p.parent = null; p.off = 0; delete p.mate; delete p.followSeat;
  } else if (!p.lift) return false;
  p.lift = 0;
  return true;
}
const planSteps = { left: [-1, 0], right: [1, 0], back: [0, -1], front: [0, 1] };
function editModel(uid, action) {
  const p = partOf(uid);
  if (!p) return;
  if (selected !== uid) select(uid);
  if (action === 'rings' && !p.mate) return setRings(true);
  if (action === 'copy' || action === 'delete') {
    hideHover();
    return action === 'copy' ? duplicate() : del();
  }
  let changed = false;
  if (planSteps[action]) changed = nudge(p, ...planSteps[action]);
  if (action === 'raise' || action === 'lower') changed = liftPart(p, action === 'raise' ? 5 : -5);
  if (action === 'land') changed = landPart(p);
  if (!changed) return;
  const focus = document.activeElement?.closest('#pane-inspect [data-edit]')?.dataset.edit;
  commit(); renderInspector();
  if (focus) $('#pane-inspect [data-edit="' + focus + '"]')?.focus({ preventScroll: true });
  refreshHover();
  status('');
}
function slide(dy) {
  const p = partOf(selected); if (!p || !p.parent || p.mate) return;
  const before = p.off || 0;
  const after = Math.max(minOffset(p), Math.min(Math.max(0, before), before + dy));
  if (after === before) return;
  p.off = after; commit(); renderInspector();
}
function del() {
  if (selected == null) { if (selCover != null) { state.covers.splice(selCover, 1); selCover = null; commit(); renderCovers(); } return; }
  const s = subtree(selected); state.parts = state.parts.filter(p => !s.has(p.uid)); selected = null; commit(); renderInspector();
}
function duplicate() {
  const p = partOf(selected); if (!p) return;
  const s = [...subtree(p.uid)].map(partOf); const map = new Map();
  for (const q of s) map.set(q.uid, uidSeq++);
  const source=groups.get(p.uid);
  const at=source?.getWorldPosition(new THREE.Vector3()) || new THREE.Vector3(p.x||0,0,p.z||0);
  const nextX=Math.min(board.W/2,at.x+board.pitch*2);
  const spot=nearestHole(nextX,at.z,board.pitch*3) || {x:at.x,z:at.z};
  const nx=spot.x,nz=spot.z;
  for (const q of s) state.parts.push({ ...q, uid: map.get(q.uid), parent: q.uid === p.uid ? null : map.get(q.parent), x: q.uid === p.uid ? nx : q.x, z: q.uid === p.uid ? nz : q.z });
  for (const uid of map.values()) delete partOf(uid).station;
  if (p.parent) { const n = state.parts.find(q => q.uid === map.get(p.uid)); n.parent = null; delete n.mate; delete n.followSeat; if(source)saveRotation(n,source.getWorldQuaternion(new THREE.Quaternion())); }
  selected = map.get(p.uid); commit(); renderInspector();
}

addEventListener('keydown', e => {
  const k=e.key;
  if(rotationRings.dragging){if(k==='Escape')rotationRings.cancel();e.preventDefault();return;}
  if (e.target.matches('input,select,textarea') || document.querySelector('.modal:not([hidden])')) return;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
  if (tool) { if (k === 'Escape') setTool(null); if (k === 'Enter') closeContour(); return; }
  if(k.toLowerCase()==='r'){if(partOf(selected) && !partOf(selected).mate)setRings(!rotationRings.enabled);}
  else if(selected!=null && rotationRings.enabled && !partOf(selected)?.mate && !e.ctrlKey && !e.metaKey && !e.altKey && ['x','y','z'].includes(k.toLowerCase()))rotationRings.activate(k.toUpperCase());
  else if(selected!=null && rotationRings.enabled && (k==='ArrowLeft'||k==='ArrowRight')){e.preventDefault();rotationRings.nudge(rotationRings.axis,k==='ArrowRight'?5:-5);}
  else if (k === '[') slide(e.shiftKey ? -5 : -1);
  else if (k === ']') slide(e.shiftKey ? 5 : 1);
  else if (k === '{') slide(-5);
  else if (k === '}') slide(5);
  else if (k === 'Delete' || k === 'Backspace') del();
  else if (k === 'Escape') { if(selected!=null && rotationRings.enabled)setRings(false);else{hideHover();select(null);selectCover(null);} }
  else if (k === '1') frame('iso'); else if (k === '2') frame('top'); else if (k === '3') frame('front');
  else if (k === '?') $('#help').hidden = false;
});

// ---------------------------------------------------------------- inspector
function renderInspector() {
  const el = $('#pane-inspect');
  const p = partOf(selected);
  if (!p) {
    const m = board?.meta;
    el.innerHTML = m ? `<div class="insp"><img src="${m.thumb}" alt=""><div class="v">${esc(m.vendor)} · ${esc(m.family)} · platform</div><h4>${esc(m.part_number)}</h4>
      <p>${esc(m.description)}</p>
      <table class="kv"><tr><td>size</td><td>${m.circular ? 'Ø' + fmt(m.W) : fmt(m.W) + ' × ' + fmt(m.L)} × ${fmt(m.T)} mm</td></tr><tr><td>thread / pitch</td><td>${esc(m.thread)} on ${fmt(m.pitch)} mm</td></tr>
      <tr><td>tapped holes</td><td>${m.taps}</td></tr><tr><td>counterbores</td><td>${m.cbores}</td></tr>${m.microlock ? `<tr><td>microlock</td><td>${esc(m.microlock)}</td></tr>` : ''}</table>
      ${m.notes ? `<p class="note">${esc(m.notes)}</p>` : ''}<p><a href="${m.url}" target="_blank" rel="noopener">Vendor page ↗</a></p>
      <p class="muted small">Select a part to edit it. Choose another platform in the Newport / Thorlabs boards tabs.</p></div>` : '';
    return;
  }
  const c = COMP.get(p.comp);
  const spec = Object.entries(c.specs || {}).map(([k, v]) => `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td>${esc(v)}</td></tr>`).join('');
  const pos = p.parent ? `on ${esc(COMP.get(partOf(p.parent)?.comp)?.part_number)} · ${fmt(Math.abs(p.off || 0))} mm ${(p.off || 0) > 0 ? 'above anchor' : 'down'}` : `X ${fmt(p.x + board.W / 2)} · Y ${fmt(p.z + board.L / 2)} mm`;
  el.innerHTML = `<div class="insp">${thumbHtml(c)}<div class="v">${esc(c.vendor)} · ${esc(c.category)}${c.price_usd ? ' · $' + c.price_usd : ''}</div>
    <h4>${esc(c.part_number)}</h4><div class="nm">${esc(c.name)}</div>
    ${placementControls(p)}
    <div class="rotation-controls" role="group" aria-label="Part rotation">
      <div class="spin-space"><button id="iRings" aria-pressed="${rotationRings.enabled&&!p.mate}" ${p.mate?'disabled':''}>Rotation rings</button>
      <select id="spinSpace" aria-label="Rotation coordinate system" ${p.mate?'disabled':''}><option value="board">Board axes</option><option value="part">Part axes</option></select></div>
      <div class="spin-row">
        <div class="spin-axes" role="group" aria-label="Rotation axis">${['X','Y','Z'].map(a=>`<button data-spin-axis="${a}" title="Rotate about ${a}" aria-pressed="${rotationRings.axis===a}">${a}</button>`).join('')}</div>
        <button id="iRotL" aria-label="Rotate minus five degrees">−5°</button><button id="iRotR" aria-label="Rotate plus five degrees">+5°</button>
      </div>
    </div>
    <div class="row"><button id="iDup">Duplicate</button><button id="iDel">Delete</button>${p.parent ? '<button id="iUp">▲ 1 mm</button><button id="iDn">▼ 1 mm</button>' : ''}</div>
    <table class="kv"><tr><td>position</td><td>${pos}</td></tr><tr><td>board angles</td><td id="poseReadout" title="Board Z–X–Y Euler decomposition">${orientationLabel(groups.get(p.uid),p)}</td></tr></table>
    <p>${esc(c.description)}</p><table class="kv">${spec}</table>${c.notes ? `<p class="note">${esc(c.notes)}</p>` : ''}
    ${c.url ? `<p><a href="${c.url}" target="_blank" rel="noopener">Vendor page ↗</a></p>` : ''}</div>`;
  addOpticalControls(el,p,c);
  syncPlacement(el, p);
  $('.placement', el).onclick = e => {
    const button = e.target.closest('[data-edit]');
    if (button && !button.disabled) editModel(p.uid, button.dataset.edit);
  };
  if (p.mate) {
    for (const b of $$('#iRotL,#iRotR,[data-spin-axis],#iUp,#iDn',el)) b.disabled=true;
    $('.insp .nm',el).insertAdjacentHTML('afterend','<p class="muted">M4 pedestal joint · To board releases the seat.</p>');
  }
  $('#iRings').onclick=()=>setRings(!rotationRings.enabled);
  const space=$('#spinSpace');space.value=rotationRings.space;
  space.onchange=()=>rotationRings.setSpace(space.value);
  for(const button of $$('[data-spin-axis]',el))button.onclick=()=>{if(!rotationRings.enabled)setRings(true);rotationRings.activate(button.dataset.spinAxis);};
  $('#iRotL').onclick=()=>rotationRings.nudge(rotationRings.axis,-5);
  $('#iRotR').onclick=()=>rotationRings.nudge(rotationRings.axis,5);
  $('#iDup').onclick = duplicate; $('#iDel').onclick = del;
  if (p.parent) { $('#iUp').onclick = () => slide(1); $('#iDn').onclick = () => slide(-1); }
}
function addOpticalControls(el,p,c) {
  const type=c.optics?.type;
  if(type==='lens' || type==='camera'){
    const lens=type==='lens', key=lens?'focalLength':'sensorDepth';
    const label=document.createElement('label');label.className='optical-parameter';
    label.textContent=lens?'Trace focal length (mm)':'Assumed sensor depth (mm)';
    const field=document.createElement('input');field.type='number';field.step='any';field.required=true;
    if(!lens){field.min=0;field.max=26;}
    field.value=p.opticalSettings?.[key] ?? (lens?c.optics.focalLength:0);
    field.onchange=()=>{
      const value=field.valueAsNumber;field.setCustomValidity(lens && value===0?'Use a nonzero focal length.':'');
      if(!field.reportValidity())return;
      p.opticalSettings={...p.opticalSettings,[key]:value};commit();
    };
    label.append(field);el.querySelector('.nm').after(label);
  }
  if(c.id==='newport_U100-G2K' && !childOf(p.uid)){
    const insert=document.createElement('button');insert.textContent='Fit nominal mirror insert';insert.id='fitMirror';
    insert.onclick=()=>{
      if(childOf(p.uid))return;
      p.useExamplePlacement=true;addPart('sketch_MIR25',{type:'stack',parent:p.uid,followSeat:true});
    };
    el.querySelector('.nm').after(insert);
  }
}
function thumbHtml(c) { return c.files?.thumb ? `<img src="${c.files.thumb}" alt="">` : `<img src="${procThumb(c)}" alt="">`; }
function procThumb(c) {
  const p = c.files?.procedural || {}; const h = Math.min(80, (p.h || 50) * 0.7), w = Math.min(46, (p.d || 25) * 1.4);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#7d838a"/><stop offset=".45" stop-color="#e4e7ea"/><stop offset="1" stop-color="#8a9097"/></linearGradient></defs><rect x="${50 - w / 2}" y="${88 - h}" width="${w}" height="${h}" fill="url(#g)"/><ellipse cx="50" cy="${88 - h}" rx="${w / 2}" ry="${w / 6}" fill="#cfd3d7"/><ellipse cx="50" cy="88" rx="${w / 2}" ry="${w / 6}" fill="#8a9097"/></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

// ---------------------------------------------------------------- BOM
function bomRows() {
  const rows = new Map();
  const add = (key, o) => { const r = rows.get(key) || { ...o, qty: 0 }; r.qty++; rows.set(key, r); };
  if (board) { const m = board.meta; add('B:' + m.id, { vendor: m.vendor, pn: m.part_number, name: `${m.family}, ${m.circular ? 'Ø' + fmt(m.W) : fmt(m.W) + '×' + fmt(m.L)}×${fmt(m.T)} mm`, price: null, url: m.url }); }
  for (const p of state.parts) { const c = COMP.get(p.comp); add(c.id, { vendor: c.vendor, pn: c.part_number, name: c.name, price: c.price_usd, url: c.url }); }
  return [...rows.values()];
}
function renderBOM() {
  const rows = bomRows(); let total = 0, unknown = 0;
  const tr = rows.map((r, i) => { const t = r.price ? r.price * r.qty : null; if (t) total += t; else unknown++;
    return `<tr><td class="it">${i + 1}</td><td>${r.url ? `<a href="${r.url}" target="_blank" rel="noopener">${esc(r.pn)}</a>` : esc(r.pn)}<div class="muted small">${esc(r.vendor)} · ${esc(r.name)}</div></td><td class="n">${r.qty}</td><td class="n">${r.price ? '$' + r.price : '—'}</td><td class="n">${t ? '$' + t.toFixed(0) : '—'}</td></tr>`; }).join('');
  $('#bomTable').innerHTML = `<table class="bom"><thead><tr><th class="it">Item</th><th>Part no. / description</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Total</th></tr></thead><tbody>${tr}</tbody>
    <tfoot><tr><td></td><td>Total (known prices)</td><td></td><td></td><td class="n">$${total.toFixed(0)}</td></tr></tfoot></table>
    ${unknown ? `<p class="muted small">${unknown} line(s) without a catalog price — check the vendor page.</p>` : ''}<p class="muted small">Prices are list prices captured from vendor pages and may be out of date.</p>`;
}
$('#bomCsv').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const lines = [['Vendor', 'Part number', 'Description', 'Qty', 'Unit price USD', 'Line total USD', 'URL'].map(q).join(',')];
  for (const r of bomRows()) lines.push([r.vendor, r.pn, r.name, r.qty, r.price ?? '', r.price ? r.price * r.qty : '', r.url ?? ''].map(q).join(','));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' })); a.download = 'optical-setup-BOM.csv'; a.click();
};

// ---------------------------------------------------------------- covers
let tool = null, draft = null; // draft: {pts:[{x,z}], cur:{x,z}, start}
let newH = 75;
const WALL = 4;
$$('#coverH button').forEach(b => b.onclick = () => { $$('#coverH button').forEach(x => x.classList.toggle('on', x === b)); newH = +b.dataset.h; if (selCover != null) { state.covers[selCover].h = newH; commit(); renderCovers(); } });
$('#toolRect').onclick = () => setTool(tool === 'rect' ? null : 'rect');
$('#toolPoly').onclick = () => setTool(tool === 'poly' ? null : 'poly');
$('#coverShow').onchange = e => coverGroup.visible = e.target.checked;
function setTool(t) {
  tool = t; draft = null; drawDraft(); if (!t) { status(''); snapRing.visible = false; }
  $('#toolRect').classList.toggle('on', t === 'rect'); $('#toolPoly').classList.toggle('on', t === 'poly');
  $('#toolHelp').textContent = t === 'rect' ? 'Click the first corner, then the opposite corner.' : t === 'poly' ? 'Click points around the area; click the first point (or press Enter) to close. Esc cancels.' : '';
  controls.enableRotate = !t; renderer.domElement.style.cursor = t ? 'crosshair' : '';
  if (t) { hideHover(); select(null); }
}
function gridSnap(p) {
  if (!board) return p;
  const s = board.pitch / 2;
  let x = board.minX + Math.round((p.x - board.minX) / s) * s, z = board.minZ + Math.round((p.z - board.minZ) / s) * s;
  x = Math.max(-board.W / 2, Math.min(board.W / 2, x)); z = Math.max(-board.L / 2, Math.min(board.L / 2, z));
  return { x, z };
}
function coverClick(e) {
  const h = planeHit(); if (!h) return; const p = gridSnap(h);
  if (tool === 'rect') {
    if (!draft) { draft = { pts: [p], cur: p }; }
    else {
      const a = draft.pts[0]; if (Math.abs(a.x - p.x) < 1 || Math.abs(a.z - p.z) < 1) return;
      addCover([{ x: a.x, z: a.z }, { x: p.x, z: a.z }, { x: p.x, z: p.z }, { x: a.x, z: p.z }]);
    }
  } else if (tool === 'poly') {
    if (!draft) draft = { pts: [p], cur: p };
    else {
      const f = draft.pts[0];
      if (draft.pts.length >= 3 && Math.hypot(p.x - f.x, p.z - f.z) < board.pitch * 0.3) { closeContour(); return; }
      const l = draft.pts[draft.pts.length - 1]; if (Math.hypot(p.x - l.x, p.z - l.z) < 1) return;
      draft.pts.push(p);
    }
  }
  drawDraft();
}
function coverMove() { if (!draft) { const h = planeHit(); if (h) { const p = gridSnap(h); snapRing.visible = true; snapRing.position.set(p.x, 0.2, p.z); } return; } const h = planeHit(); if (!h) return; draft.cur = gridSnap(h); snapRing.visible = true; snapRing.position.set(draft.cur.x, 0.2, draft.cur.z); drawDraft(); }
function closeContour() { if (tool === 'poly' && draft && draft.pts.length >= 3) addCover(draft.pts.slice()); }
function addCover(pts) {
  if (polyArea(pts) < 0) pts.reverse();
  state.covers.push({ pts: pts.map(p => [p.x, p.z]), h: newH });
  selCover = state.covers.length - 1; draft = null; setTool(null); snapRing.visible = false; status(''); commit(); renderCovers();
  sideTab('cover');
}
let draftLine = null;
function drawDraft() {
  if (draftLine) { overlay.remove(draftLine); draftLine.geometry.dispose(); draftLine = null; }
  if (!draft) return;
  let pts;
  if (tool === 'rect') { const a = draft.pts[0], b = draft.cur; pts = [a, { x: b.x, z: a.z }, b, { x: a.x, z: b.z }, a]; }
  else pts = [...draft.pts, draft.cur];
  draftLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(p.x, 0.5, p.z))), MAT.draft);
  draftLine.renderOrder = 11; overlay.add(draftLine);
  if (tool === 'rect') status(`${fmt(Math.abs(draft.cur.x - draft.pts[0].x))} × ${fmt(Math.abs(draft.cur.z - draft.pts[0].z))} mm`);
  else status(`${draft.pts.length} point(s) — perimeter ${fmt(perimeter([...draft.pts, draft.cur], false))} mm`);
}
const polyArea = pts => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.z - q.x * p.z; } return a / 2; };
const perimeter = (pts, closed = true) => { let s = 0; const n = closed ? pts.length : pts.length - 1; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += Math.hypot(q.x - p.x, q.z - p.z); } return s; };
function insetPoly(pts, d) { // pts CCW (in x,z with polyArea>0) -> inset by d
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const e1 = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize(), e2 = new THREE.Vector2(c.x - b.x, c.z - b.z).normalize();
    const n1 = new THREE.Vector2(-e1.y, e1.x), n2 = new THREE.Vector2(-e2.y, e2.x); // left normals point inward for CCW
    const m = n1.clone().add(n2); const len = m.length();
    if (len < 1e-6) { out.push({ x: b.x + n1.x * d, z: b.z + n1.y * d }); continue; }
    m.divideScalar(len); const k = d / Math.max(0.25, m.dot(n1));
    out.push({ x: b.x + m.x * k, z: b.z + m.y * k });
  }
  return out;
}
function shapeFrom(pts) { const s = new THREE.Shape(); pts.forEach((p, i) => i ? s.lineTo(p.x, -p.z) : s.moveTo(p.x, -p.z)); s.closePath(); return s; }
function buildCovers() {
  coverGroup.clear();
  state.covers.forEach((cv, i) => {
    const pts = cv.pts.map(([x, z]) => ({ x, z })); const inner = insetPoly(pts, WALL);
    const mat = i === selCover ? MAT.coverSel : MAT.coverWall;
    const wallShape = shapeFrom(pts); const hole = new THREE.Path(); inner.slice().reverse().forEach((p, k) => k ? hole.lineTo(p.x, -p.z) : hole.moveTo(p.x, -p.z)); hole.closePath(); wallShape.holes.push(hole);
    const wall = new THREE.Mesh(new THREE.ExtrudeGeometry(wallShape, { depth: cv.h - WALL, bevelEnabled: false }), mat); wall.rotation.x = -Math.PI / 2;
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shapeFrom(pts), { depth: WALL, bevelEnabled: false }), mat); roof.rotation.x = -Math.PI / 2; roof.position.y = cv.h - WALL;
    const g = new THREE.Group(); g.add(wall, roof); g.userData.cover = i;
    [wall, roof].forEach(m => { m.userData.cover = i; m.renderOrder = 5; });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(wall.geometry, 30), MAT.coverEdge); edges.rotation.x = -Math.PI / 2; g.add(edges);
    const e2 = new THREE.LineSegments(new THREE.EdgesGeometry(roof.geometry, 30), MAT.coverEdge); e2.rotation.x = -Math.PI / 2; e2.position.y = cv.h - WALL; g.add(e2);
    coverGroup.add(g);
  });
  renderCovers();
}
function pickCover() { if (!coverGroup.visible) return null; const h = ray.intersectObjects(coverGroup.children, true).find(x => x.object.userData.cover != null); return h ? h.object.userData.cover : null; }
function selectCover(i) { selCover = i; if (i != null) { selected = null; updateSelection(); renderInspector(); sideTab('cover'); const h = state.covers[i].h; $$('#coverH button').forEach(b => b.classList.toggle('on', +b.dataset.h === h)); newH = h; } buildCovers(); }
function pointInPoly(x, z, pts) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; }
function renderCovers() {
  const el = $('#coverList');
  el.innerHTML = state.covers.map((cv, i) => {
    const pts = cv.pts.map(([x, z]) => ({ x, z }));
    const xs = cv.pts.map(p => p[0]), zs = cv.pts.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), l = Math.max(...zs) - Math.min(...zs);
    // parts that poke through the roof
    let tall = 0;
    for (const [uid, g] of groups) { if (partOf(uid)?.parent) continue; const b = new THREE.Box3().setFromObject(g); const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2; if (pointInPoly(cx, cz, cv.pts) && b.max.y > cv.h - WALL) tall++; }
    return `<div class="cov ${i === selCover ? 'cur' : ''}" data-i="${i}"><b>Cover ${i + 1}</b> · ${cv.pts.length === 4 && Math.abs(polyArea(pts)) > w * l - 1 ? 'rectangle' : cv.pts.length + '-point contour'}
      <div class="row"><span class="lbl">Height</span><div class="seg">${[75, 150, 225].map(h => `<button data-h="${h}" class="${h === cv.h ? 'on' : ''}">${h}</button>`).join('')}</div><span class="unit">mm</span></div>
      <div class="muted small">Footprint ${fmt(w)} × ${fmt(l)} mm · area ${fmt(Math.abs(polyArea(pts)) / 100)} cm² · perimeter ${fmt(perimeter(pts))} mm · walls ${WALL} mm</div>
      ${tall ? `<div class="warn">${tall} part(s) inside are taller than the cover</div>` : ''}
      <div class="row"><button data-act="sel">Select</button><button data-act="del">Delete</button></div></div>`;
  }).join('') || '<p class="muted small">No covers yet.</p>';
  $$('.cov', el).forEach(d => {
    const i = +d.dataset.i;
    $$('.seg button', d).forEach(b => b.onclick = () => { state.covers[i].h = +b.dataset.h; selCover = i; commit(); });
    d.querySelector('[data-act=sel]').onclick = () => selectCover(i);
    d.querySelector('[data-act=del]').onclick = () => { state.covers.splice(i, 1); selCover = null; commit(); };
  });
}

// ---------------------------------------------------------------- side tabs / misc UI
function sideTab(t) { if (pickMode && t !== "reference") stopPicking(); $$('#sideTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); $$('.pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + t)); }
$$('#sideTabs button').forEach(b => b.onclick = () => sideTab(b.dataset.tab));
$('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
$('#btnClear').onclick = () => { if (!state.parts.length && !state.covers.length) return; state.parts = []; state.covers = []; selected = null; selCover = null; commit(); renderInspector(); };
$('#btnHelp').onclick = () => $('#help').hidden = false; $('#helpClose').onclick = () => $('#help').hidden = true;
$('#help').onclick = e => { if (e.target.id === 'help') $('#help').hidden = true; };

// ---------------------------------------------------------------- library sidebar
let libTab = 'components';
function renderLib() {
  const q = $('#libSearch').value.trim().toLowerCase(); const f = $('#libFilter').value; const grid = $('#libGrid');
  let html = '';
  if (libTab === 'components') {
    const items = LIB.components.filter(c => c.role !== 'baseplate' && (!f || (f === CUSTOM_F ? c.custom : c.category === f)) && (c.part_number + ' ' + c.name + ' ' + c.vendor + ' ' + c.category).toLowerCase().includes(q));
    const cats = [...new Set(items.map(c => c.category))];
    cats.forEach((cat, ci) => {
      const n = items.filter(c => c.category === cat).length;
      html += `<div class="libcat"><span class="no">1.${ci + 1}</span>${esc(cat)}<span class="cnt">${n}</span></div>`;
      html += items.filter(c => c.category === cat).map(c => `<div class="item${c.custom ? ' custom' : ''}" draggable="true" data-comp="${c.id}" title="${esc(c.name)}">${thumbHtml(c).replace('<img', '<img loading="lazy"')}${c.custom ? `<span class="badge">Custom</span><span class="acts"><button data-a="edit" title="Edit name / category / orientation">✎</button><button data-a="export" title="Download GLB + thumbnail + library entry (to add it to the shared library on GitHub)">⤓</button><button data-a="del" title="Delete from this browser">✕</button></span>` : ''}<div class="pn">${esc(c.part_number)}</div><div class="nm"><span class="vd">${esc(c.vendor.replace(/ \(MKS\)/, ''))}</span> ${esc(c.name)}</div></div>`).join('');
    });
    $('#libCount').textContent = items.length + ' parts';
    $('#libHint').textContent = items.length ? 'Drag a part onto the breadboard, or click to add it.' : '';
  } else {
    const items = BOARDS.boards.filter(b => b.vendor === libTab && (!f || (f === 'metric' || f === 'imperial' ? b.system === f : b.family === f)) && (b.part_number + ' ' + b.family + ' ' + b.W + 'x' + b.L).toLowerCase().includes(q));
    html = items.map(b => `<div class="item ${board?.meta.id === b.id ? 'cur' : ''}" data-board="${b.id}" title="${esc(b.family)}"><img loading="lazy" src="${b.thumb}" alt=""><div class="pn">${esc(b.part_number)}</div><div class="nm">${b.circular ? 'Ø' + fmt(b.W) : fmt(b.W) + ' × ' + fmt(b.L)} × ${fmt(b.T)} mm · ${esc(b.thread)}</div></div>`).join('');
    $('#libHint').textContent = `${items.length} boards — click one to use it as the platform.`; $('#libCount').textContent = items.length + ' boards';
  }
  grid.innerHTML = html || '<p class="muted small">Nothing matches.</p>';
  $$('.item[data-comp]', grid).forEach(el => {
    el.ondragstart = e => { e.dataTransfer.setData(dropTypes, el.dataset.comp); e.dataTransfer.effectAllowed = 'copy'; };
    $$('.acts button', el).forEach(b => b.onclick = ev => { ev.stopPropagation(); customAction(b.dataset.a, COMP.get(el.dataset.comp)); });
    el.onclick = () => { const p = partOf(selected); const g = p && groups.get(p.uid); addPart(el.dataset.comp, $('#layoutStack').checked && g?.userData.top && !childOf(p.uid) ? { type: 'stack', parent: p.uid } : null); };
  });
  $$('.item[data-board]', grid).forEach(el => el.onclick = async () => { state.board = el.dataset.board; await loadBoard(state.board); clampParts(); commit(); frame('iso'); renderInspector(); renderLib(); });
}
function clampParts() { state.parts = state.parts.filter(p => p.parent || onBoard(p.x, p.z)); }
function renderFilter() {
  const sel = $('#libFilter');
  if (libTab === 'components') { const cats = [...new Set(LIB.components.filter(c => c.role !== 'baseplate').map(c => c.category))]; sel.innerHTML = '<option value="">All categories</option>' + cats.map(c => `<option>${esc(c)}</option>`).join('') + (LIB.components.some(c => c.custom) ? `<option value="${CUSTOM_F}">★ My custom parts</option>` : ''); }
  else { const fams = [...new Set(BOARDS.boards.filter(b => b.vendor === libTab).map(b => b.family))]; sel.innerHTML = '<option value="">All families</option><option value="metric">Metric only</option><option value="imperial">Imperial only</option>' + fams.map(c => `<option>${esc(c)}</option>`).join(''); }
}
$$('#libTabs button').forEach(b => b.onclick = () => { libTab = b.dataset.tab; $('#btnStep').hidden = libTab !== 'components'; $$('#libTabs button').forEach(x => x.classList.toggle('on', x === b)); $('#libSearch').value = ''; renderFilter(); renderLib(); });
$('#libSearch').oninput = renderLib; $('#libFilter').onchange = renderLib;

// ---------------------------------------------------------------- custom parts (STEP upload)
const CUSTOM_F = '__custom';
function allCategories() { return LIB.components.filter(c => c.role !== 'baseplate').map(c => c.category); }
function openUpload(file) {
  openCustomDialog({ categories: allCategories(), file, onSave: entry => {
    LIB.components.push(entry); COMP.set(entry.id, entry);
    if (libTab !== 'components') $('#libTabs [data-tab=components]').click();
    $('#libSearch').value = ''; renderFilter(); $('#libFilter').value = entry.category; renderLib();
    $(`.item[data-comp="${CSS.escape(entry.id)}"]`)?.scrollIntoView({ block: 'nearest' });
    status(`Added ${entry.part_number} to “${entry.category}” — drag it onto the breadboard.`); setTimeout(() => status(''), 4000);
  } });
}
async function customAction(a, c) {
  if (!c) return;
  if (a === 'edit') openCustomDialog({ categories: allCategories(), entry: c, onSave: (entry, _e, geomChanged) => {
    const i = LIB.components.findIndex(x => x.id === entry.id); LIB.components[i] = entry; COMP.set(entry.id, entry);
    for (const k of [...modelCache.keys()]) if (k.startsWith(entry.id + '|')) modelCache.delete(k);
    renderFilter(); renderLib(); rebuild(); renderInspector();
  } });
  else if (a === 'export') exportCustomPart(c);
  else if (a === 'del') {
    const used = state.parts.filter(p => p.comp === c.id).length;
    if (!confirm(`Delete custom part ${c.part_number} from this browser?${used ? `\n${used} placed cop${used > 1 ? 'ies' : 'y'} will be removed from the setup.` : ''}`)) return;
    await deleteCustomPart(c.id);
    LIB.components.splice(LIB.components.findIndex(x => x.id === c.id), 1); COMP.delete(c.id);
    if (used) { const gone = new Set(); state.parts.filter(p => p.comp === c.id).forEach(p => subtree(p.uid).forEach(u => gone.add(u))); state.parts = state.parts.filter(p => !gone.has(p.uid)); if (gone.has(selected)) selected = null; commit(); renderInspector(); }
    renderFilter(); renderLib();
  }
}
$('#btnStep').onclick = () => openUpload();
const libEl = $('aside.lib');
libEl.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); libEl.classList.add('filedrop'); } });
libEl.addEventListener('dragleave', e => { if (!libEl.contains(e.relatedTarget)) libEl.classList.remove('filedrop'); });
libEl.addEventListener('drop', e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); libEl.classList.remove('filedrop'); openUpload(e.dataTransfer.files[0]); });

// ----------------------- design references (board top = world Y zero)
const partSpec = uid => COMP.get(partOf(uid)?.comp);
const resolveRef = ref => worldPoint(ref, board, groups, partSpec, THREE);
let pickMode = null, picked = [], pickGesture = null, cachedBoard = null, boardPoints = [];
function guideLine(color, points = false) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  const options = {color,depthTest:false,depthWrite:false,toneMapped:false};
  const obj = points ? new THREE.Points(geometry,new THREE.PointsMaterial({...options,size:8,sizeAttenuation:false}))
    : new THREE.Line(geometry,new THREE.LineBasicMaterial(options));
  obj.frustumCulled=false; obj.renderOrder=12; obj.visible=false; overlay.add(obj);
  return obj;
}
const measureLine=guideLine(0xffbd68), measureDots=guideLine(0xffbd68,true);
function drawSegment(obj,a,b) {
  obj.visible=Boolean(a && b);
  if (!obj.visible) return;
  const pos=obj.geometry.attributes.position;
  pos.setXYZ(0,a.x,a.y,a.z); pos.setXYZ(1,b.x,b.y,b.z); pos.needsUpdate=true;
}
function setPrompt(msg) { $('#refPrompt').textContent=msg; }
function renderPicks() {
  const [a,b]=picked.map(resolveRef);
  drawSegment(measureLine,a,b); drawSegment(measureDots,a,b || a);
  let result=picked.map(r=>r.name).join(' → ');
  if (a && b) {
    const d=distances(a,b), f=n=>n.toFixed(2)+' mm';
    result += '\n'+(picked.some(r=>r.kind==='surface')?'Approximate · ':'')+
      '3D '+f(d.spatial)+'\nPlan '+f(d.plan)+' · Δ height '+f(d.height);
  } else if (picked.length && (!a || (picked.length>1 && !b))) result+=' · reference unavailable';
  $('#measurement').textContent=result;
}
function stopPicking() {
  const active=Boolean(pickMode);
  clearMountPreview();
  pickMode=null; picked=[]; pickGesture=null; $('#refChoices').replaceChildren();
  $('#endPick').hidden=true; $('#measureMode').setAttribute('aria-pressed','false');
  setPrompt(''); renderPicks();
  if (active) controls.enabled=true;
}
function startPicking(mode) {
  if (!board) { setPrompt('Choose a breadboard first.'); return; }
  stopPicking(); setTool(null); hideHover(); sideTab('reference');
  pickMode=mode; controls.enabled=false; $('#endPick').hidden=false;
  $('#measureMode').setAttribute('aria-pressed',String(mode==='measure'));
  if (mode==='mount') {setPrompt('Pick the moving M-PS-2E bottom seat.');return;}
  setPrompt(mode==='axis'?'Pick axis origin.':'Pick the first reference.');
}
function acceptRef(ref) {
  if (!pickMode || !resolveRef(ref)) return;
  if (pickMode==='mount') return pickMount(ref);
  if (picked.length===2) picked=[];
  picked.push(ref); $('#refChoices').replaceChildren(); renderPicks();
  if (pickMode==='axis') {
    if (picked.length===1) { setPrompt('Pick a distinct second point.'); return; }
    const [a,b]=picked.map(resolveRef);
    if (!setAxis(a,b,picked.some(r=>r.kind==='surface'))) { picked.pop(); renderPicks(); }
    return;
  }
  setPrompt(picked.length===1?'Pick the second reference.':'Pick again to start another measurement.');
}
function pickReferences(e) {
  if (cachedBoard !== board) { cachedBoard=board; boardPoints=boardRefs(board); }
  const refs=boardPoints.slice(), hit=pickPart(), rect=renderer.domElement.getBoundingClientRect();
  for (const [uid] of groups) for (const r of references(partSpec(uid)))
    refs.push({kind:'part',uid,id:r.id,name:partSpec(uid).part_number+' #'+uid+' · '+r.name});
  const radius=e.pointerType==='touch'?18:10, matches=[];
  for (const ref of refs) {
    const p=resolveRef(ref); if (!p) continue;
    p.project(camera);
    if (p.z < -1 || p.z > 1) continue;
    const dist=Math.hypot(rect.left+(1+p.x)*rect.width/2-e.clientX,rect.top+(1-p.y)*rect.height/2-e.clientY);
    if (dist<=radius) matches.push({ref,dist});
  }
  matches.sort((a,b)=>a.dist-b.dist);
  const candidates=matches.map(m=>m.ref);
  if (hit) {
    const group=groups.get(hit.uid), comp=partSpec(hit.uid), named=references(comp);
    for (const r of named) if (!candidates.some(c=>c.uid===hit.uid && c.id===r.id))
      candidates.push({kind:'part',uid:hit.uid,id:r.id,name:comp.part_number+' #'+hit.uid+' · '+r.name});
    if (!named.length) candidates.push({kind:'surface',uid:hit.uid,
      xyz:group.userData.referenceFrame.worldToLocal(hit.point.clone()).toArray(),
      name:comp.part_number+' #'+hit.uid+' · approximate surface'});
  }
  const choices=$('#refChoices'); choices.replaceChildren();
  if (candidates.length===1) return acceptRef(candidates[0]);
  if (!candidates.length) { setPrompt('Pick a hole center or a part.'); return; }
  setPrompt('Choose the intended reference.');
  for (const ref of candidates) {
    const btn=document.createElement('button'); btn.textContent=ref.name;
    btn.onclick=()=>acceptRef(ref); choices.appendChild(btn);
  }
}
const canvas=renderer.domElement;
for (const type of ['pointerdown','pointermove','pointerup','pointercancel']) {
  canvas.addEventListener(type,e=>{
    if (!pickMode) return;
    e.stopImmediatePropagation();
    if (type==='pointerdown' && e.isPrimary && e.button===0) {
      pickGesture={id:e.pointerId,x:e.clientX,y:e.clientY}; canvas.setPointerCapture(e.pointerId);
    } else if(type==='pointerup' && pickGesture?.id===e.pointerId) {
      const g=pickGesture; pickGesture=null;
      if (Math.hypot(g.x-e.clientX,g.y-e.clientY)<8) { setNdc(e); pickReferences(e); }
    } else if(type==='pointercancel') pickGesture=null;
  },true);
}
$('#measureMode').onclick=()=>pickMode==='measure'?stopPicking():startPicking('measure');
$('#endPick').onclick=stopPicking;
window.addEventListener('keydown',e=>{
  if (!pickMode) return;
  if(e.key==='Escape') { e.preventDefault(); e.stopImmediatePropagation(); stopPicking(); }
  else if (!e.target.closest('input,select,textarea')) e.stopImmediatePropagation();
},true);

// Axis endpoints are board-world datums, fixed at definition time.
const axisLines={optical:guideLine(0x4cd9ec),placement:guideLine(0xe89d52)};
axisLines.placement.material.dispose();
axisLines.placement.material=new THREE.LineDashedMaterial({color:0xe89d52,dashSize:9,gapSize:5,depthTest:false,depthWrite:false,toneMapped:false});
const axisKind=()=>$('#axisKind').value;
const axesForBoard=()=>state.axes?.[state.board] || {};
function setAxis(a,b,approximate=false) {
  const kind=axisKind(), start=a.clone(), end=b.clone();
  if (kind==='placement') start.y=end.y=0;
  if (start.distanceToSquared(end)<1e-8) { setPrompt('Choose distinct points along this axis.'); return false; }
  const entry={a:start.toArray(),b:end.toArray(),visible:true,approximate};
  state.axes ||= {}; state.axes[state.board] ||= {}; state.axes[state.board][kind]=entry;
  stopPicking(); renderAxes(); commit(); return true;
}
function renderAxes() {
  for (const [kind,line] of Object.entries(axisLines)) {
    const def=board && axesForBoard()[kind];
    line.visible=Boolean(def?.visible);
    if (!line.visible) continue;
    const a=new THREE.Vector3(...def.a), b=new THREE.Vector3(...def.b);
    const d=b.sub(a).normalize().multiplyScalar(Math.max(board.W,board.L)*1.6);
    const start=a.clone().sub(d), end=a.clone().add(d);
    if(kind==='placement') start.y=end.y=0.12;
    drawSegment(line,start,end);
    if(kind==='placement') line.computeLineDistances();
  }
  const kind=axisKind(), def=axesForBoard()[kind];
  $('#axisHeight').disabled=kind==='placement';
  $('#axisVisible').disabled=$('#axisReset').disabled=!def;
  $('#axisVisible').checked=Boolean(def?.visible);
  $('#axisDetails').textContent=def ? (def.approximate?'Approximate axis':'Defined axis')+
    ' · height at origin '+def.a[1].toFixed(2)+' mm' : '';
}
$('#axisKind').onchange=()=>{stopPicking();renderAxes();};
$('#axisPicks').onclick=()=>startPicking('axis');
$('#axisVisible').onchange=e=>{const def=axesForBoard()[axisKind()];if(def){def.visible=e.target.checked;renderAxes();commit();}};
$('#axisReset').onclick=()=>{stopPicking();if (axesForBoard()[axisKind()]) {delete state.axes[state.board][axisKind()];renderAxes();commit();}};
$('#axisDirection').onclick=()=>{
  if (!board) { setPrompt('Choose a breadboard first.'); return; }
  const angle=$('#axisAngle').valueAsNumber, height=axisKind()==='placement'?0:$('#axisHeight').valueAsNumber;
  if (!Number.isFinite(angle) || !Number.isFinite(height) || height<0) { setPrompt('Enter a bearing and a nonnegative height.');return; }
  const a=new THREE.Vector3(0,height,0), rad=THREE.MathUtils.degToRad(angle);
  setAxis(a,a.clone().add(new THREE.Vector3(Math.cos(rad),0,Math.sin(rad))));
};

const alignmentLine=guideLine(0x70e5db);
function previewAlignment(e,d) {
  alignmentLine.visible=false;
  const kind=axisKind(), def=axesForBoard()[kind];
  if (!def?.visible || !d.target || d.target.type==='stack' || e.altKey) return;
  const opticalRefs=references(partSpec(d.uid)).filter(r=>r.optical);
  if (opticalRefs.length!==1) return;
  const frame=d.g.userData.referenceFrame;
  const center=frame.localToWorld(new THREE.Vector3(...opticalRefs[0].xyz));
  const canSnap=$('#axisSnap').checked, raw=planeHit(d.lift);
  if (canSnap && raw) center.add(new THREE.Vector3(raw.x-d.g.position.x,0,raw.z-d.g.position.z));
  const a=new THREE.Vector3(...def.a), b=new THREE.Vector3(...def.b);
  if (kind==='placement') a.y=b.y=center.y;
  const dir=b.sub(a).normalize();
  const foot=a.clone().addScaledVector(dir,center.clone().sub(a).dot(dir));
  const delta=foot.clone().sub(center), offset=delta.length();
  if (offset>Math.max(8,board.pitch*0.65)) return;
  drawSegment(alignmentLine,center,foot);
  const prefix=(def.approximate?'Approximate axis · ':'')+(kind==='placement'?'Plan':'Optical')+' offset '+offset.toFixed(2)+' mm';
  if (!canSnap || !raw) {status(prefix+' · guide only');return;}
  const x=raw.x+delta.x,z=raw.z+delta.z,lift=d.lift+delta.y;
  if(lift < -1e-6 || !onBoard(x,z)) {status(prefix+' · outside placement limits');return;}
  d.target={type:'axis',x,z,lift:Math.max(0,lift)};
  d.g.position.set(x,d.target.lift,z);
  snapRing.visible=true; snapRing.position.copy(foot);
  status(prefix+' · release to align');
}

const mountPreview=new THREE.Group(); mountPreview.visible=false; overlay.add(mountPreview);
const ghostMaterial=new THREE.MeshBasicMaterial({color:0x5fe4cf,transparent:true,opacity:.42,depthWrite:false,toneMapped:false});
function clearMountPreview() {
  mountPreview.visible=false; mountPreview.clear(); $('#mountApply').disabled=true;
}
const namedRef=(comp,id)=>references(comp).find(r=>r.id===id);
function mountedPose(p,host,moving) {
  const fixture=partOf(p.parent);
  if (p.comp!==pedestalJoint.source.comp || fixture?.comp!==pedestalJoint.target.comp ||
      p.mate.source!==pedestalJoint.source.id || p.mate.target!==pedestalJoint.target.id) return null;
  return jointMatrix(host,moving,namedRef(COMP.get(fixture.comp),p.mate.target),namedRef(COMP.get(p.comp),p.mate.source),THREE);
}
function pickMount(ref) {
  $('#refChoices').replaceChildren(); clearMountPreview();
  if (picked.length!==1) picked=[];
  if (!picked.length) {
    if (ref.kind!=='part' || ref.id!==pedestalJoint.source.id || partOf(ref.uid)?.comp!==pedestalJoint.source.comp) {
      setPrompt('Incompatible source. Pick the M-PS-2E bottom M4 tapped seat.');return;
    }
    picked=[ref];renderPicks();setPrompt('Pick the M-PS-1E top stud.');return;
  }
  const source=picked[0], issue=mateProblem(source,ref,state.parts);
  if (issue) {setPrompt(issue);return;}
  const moving=groups.get(source.uid), host=groups.get(ref.uid);
  const pose=jointMatrix(host,moving,namedRef(partSpec(ref.uid),ref.id),namedRef(partSpec(source.uid),source.id),THREE);
  moving.updateWorldMatrix(true,true); host.updateWorldMatrix(true,false);
  const inv=moving.matrixWorld.clone().invert();
  for (const uid of subtree(source.uid)) {
    const member=groups.get(uid), ghost=member.children[0].clone(true);
    ghost.traverse(obj=>{if(obj.isMesh){obj.material=ghostMaterial;obj.castShadow=false;obj.receiveShadow=false;}});
    ghost.matrixAutoUpdate=false; ghost.matrix.multiplyMatrices(inv,member.matrixWorld);mountPreview.add(ghost);
  }
  mountPreview.matrixAutoUpdate=false;mountPreview.matrix.multiplyMatrices(host.matrixWorld,pose);
  mountPreview.matrixWorldNeedsUpdate=true;mountPreview.visible=true;
  picked.push(ref);renderPicks();
  setPrompt('Preview · M4 stud into tapped seat. Centers coincide, faces oppose, catalog X directions align.');
  $('#mountApply').disabled=false;
}
$('#mountPick').onclick=()=>startPicking('mount');
$('#mountApply').onclick=()=>{
  if (pickMode!=='mount' || !mountPreview.visible) return;
  const [source,target]=picked, issue=mateProblem(source,target,state.parts);
  if (issue) {clearMountPreview();setPrompt(issue);return;}
  const p=partOf(source.uid);
  p.parent=target.uid; p.off=0; p.lift=0; p.mate={source:source.id,target:target.id};
  stopPicking();commit();renderInspector();setPrompt('Mounted · M4 pedestal joint.');
};

const rayPanel=createRayPanel({
  scene,stage,context:()=>({state,groups,catalog:COMP,board,camera}),
  inspect:uid=>{select(uid);sideTab('inspect');},
  change:(key,value)=>{if(board){state.rays={...state.rays,[key]:value};commit();}}
});
controls.addEventListener('change',()=>rayPanel.labels(camera));
const rotationRings=makeRotationRings({
  stage,camera,readout:$('#rotationReadout'),highlight:hideHover,
  partBasis:(g,q)=>g.getWorldQuaternion(q).multiply(legacySeatTilt(partOf(g.userData.uid))),
  target:()=>selected!=null && !partOf(selected)?.mate && !tool && !pickMode && !drag && !document.querySelector('.modal:not([hidden])') ? groups.get(selected) : null,
  preview:g=>{
    g.updateWorldMatrix(true,true);
    const out=$('#poseReadout'),p=partOf(g.userData.uid);if(out && p)out.textContent=orientationLabel(g,p);
    if(state.rays?.enabled || state.example)rayPanel.schedule();
  },
  save:g=>{
    const p=partOf(g.userData.uid);if(!p || p.mate || g!==groups.get(selected))return;
    const q=g.quaternion.clone();
    if(p.parent && p.followSeat)q.premultiply(legacySeatTilt(partOf(p.parent)).invert());
    const focused=document.activeElement?.closest('#pane-inspect button')?.id;
    saveRotation(p,q);commit();renderInspector();
    if(focused)document.getElementById(focused)?.focus({preventScroll:true});
  }
});

async function openOpticalExample(reset=false){
  const previous=snapshot();
  let saved;
  try{saved=JSON.parse(localStorage.getItem(STORE));}catch{}
  state=!reset && saved && BOARD.has(saved.board) && Array.isArray(saved.parts) ? saved : await readExample(exampleId);
  if(reset){undoStack.push(previous);redoStack.length=0;selected=null;selCover=null;}
  state.parts=state.parts.filter(p=>COMP.has(p.comp));
  uidSeq=Math.max(1,...state.parts.map(p=>p.uid+1));
  await loadBoard(state.board);await rebuild();lastSnap=snapshot();
  $('#libTabs [data-tab="components"]').click();renderInspector();sideTab('rays');frame('iso');
  // Frame the long edge horizontally while keeping every corner on screen.
  controls.target.set(0,18,0);
  if(exampleId==='dual-ir'){
    document.title=document.getElementById('irName').textContent+' | Optical Setup Studio';
    camera.position.set(-470,1100,0);
  }else camera.position.set(-800,805,285);
  const corners=[];for(const x of [-board.W/2,board.W/2])for(const z of [-board.L/2,board.L/2])for(const y of [-board.T,0])corners.push(new THREE.Vector3(x,y,z));
  for(let i=0;i<45;i++){
    controls.update();camera.updateMatrixWorld();
    if(corners.every(p=>{const q=p.clone().project(camera);return Math.abs(q.x)<.91 && Math.abs(q.y)<.89;}))break;
    camera.position.sub(controls.target).multiplyScalar(1.07).add(controls.target);
  }
  $('#viewName').textContent='Optical layout';
}

$('#rayRestoreExample').onclick=async e=>{
  const button=e.currentTarget;button.disabled=true;
  try{await openOpticalExample(true);}catch(error){status(error.message);}finally{button.disabled=false;}
};

// ---------------------------------------------------------------- boot
async function boot() {
  [LIB, BOARDS] = await Promise.all([fetch('library/library.json', { cache: 'no-cache' }).then(r => r.json()), fetch('library/breadboards/index.json', { cache: 'no-cache' }).then(r => r.json())]);
  LIB.components.push(...await loadCustomParts());
  LIB.components.forEach(c => COMP.set(c.id, c)); BOARDS.boards.forEach(b => BOARD.set(b.id, b));
  lastSnap = snapshot();
  resize(); unloadBoard();
  libTab = 'Newport'; $$('#libTabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === libTab)); $('#btnStep').hidden = true;
  renderFilter(); renderLib();
  if(exampleId)await openOpticalExample();else {await rebuild();renderInspector();}
  $('#loading').hidden = true;
  window.OSS = { state: () => state, restoreLast: () => $('#wRestore').click(), COMP, openUpload, customAction, addPart, select, rotate, groups, loadBoard, snapshot, setTool,
    project: (x, y, z) => { const v = new THREE.Vector3(x, y, z).project(camera); const r = renderer.domElement.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; },
    topOf: uid => { const g = groups.get(uid); return g.localToWorld(g.userData.top.clone()).toArray(); } }; // for testing / automation
}
$$('#welcome [data-wtab]').forEach(b => b.onclick = () => $(`#libTabs [data-tab="${b.dataset.wtab}"]`).click());
$('#wRestore').onclick = async () => { restore(); if (!state.board) return; await loadBoard(state.board); frame('iso'); await rebuild(); renderInspector(); renderLib(); lastSnap = snapshot(); };
boot().catch(e => { $('#loading').textContent = 'Failed to load the library: ' + e.message; console.error(e); });

renderer.setAnimationLoop(() => {
  if(!rotationRings.dragging)controls.update();
  rotationRings.sync();
  if(selBox.visible && selected!=null)updateSelection();
  renderer.render(scene,camera);
});
