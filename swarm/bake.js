// Blender に持っていくための書き出し（blender_import.py で読み込む）
//
//   swarm_bake.json  … フレームごとの、魚・惑星・骨・仮面・Forma の立体の位置と向きと大きさ、魚の泳ぎ（体のくねり）、カメラ
//   swarm_forms.glb  … 使った惑星・骨・仮面・Forma の立体の形（魚の形は kit/fish/*.glb をそのまま使う）
//
// 座標はこのページと同じ（Y が上, メートル）。Blender 側で Z が上に直す。

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const r5 = (x) => Math.round(x * 1e5) / 1e5;

function shown(o) {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

// 変身の形: userData.formKey の付いた物（planet3, cloud3, ring3, bone1, mask5 …）
function formKeyer(lib) {
  const cache = new Map();
  return (mesh) => {
    if (mesh.userData.formKey) return mesh.userData.formKey;
    if (cache.has(mesh)) return cache.get(mesh);
    let key = null;                                        // 簡単な形（forms/ がないとき）
    lib.planets.forEach((p, k) => {
      if (p.mat === mesh.material) key = `planet${k}`;
      else if (p.ring && p.ring === mesh.material) key = `ring${k}`;
    });
    const b = lib.boneGeos.indexOf(mesh.geometry);
    if (b >= 0) key = `bone${b}`;
    lib.masks.forEach((m, k) => { if (m.mat === mesh.material) key = `mask${k}`; });
    cache.set(mesh, key);
    return key;
  };
}

function formMeshes(set) {
  if (!set) return [];
  const out = [];
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.formKey) out.push(c);                                   // LOD など（中身は見ない）
      else if (c.isMesh) { if (!c.material?.isShaderMaterial) out.push(c); }  // 大気（シェーダー）は除く
      else walk(c);
    }
  };
  walk(set.group);
  return out;
}

// view: SwarmView。戻り値 { json: オブジェクト, glb: ArrayBuffer | null }
export async function bakeForBlender(view, { from, to, onProgress } = {}) {
  const track = view.track;
  from = Math.max(from ?? track.start, track.start);
  to = Math.min(to ?? track.end, track.end);
  const N = to - from + 1;
  const keyOf = view.formLib ? formKeyer(view.formLib) : () => null;
  const slots = new Map();        // `${item}|${asset}` → slot
  const species = {};
  const meshes = new Map();       // form key → three.js Mesh（形の書き出し用）
  const camera = [];
  const cs = {};

  const slot = (item, asset, kind, fi) => {
    const id = `${item}|${asset}`;
    let s = slots.get(id);
    if (!s) {
      s = { item, asset, kind, v: new Uint8Array(N), m: [], sw: kind === 'fish' ? [] : null, cyc0: 0, lastCyc: null };
      slots.set(id, s);
    }
    s.v[fi] = 1;
    return s;
  };
  const putMatrix = (s, o) => {
    const e = o.matrixWorld.elements;
    s.m.push(r5(e[0]), r5(e[1]), r5(e[2]), r5(e[4]), r5(e[5]), r5(e[6]), r5(e[8]), r5(e[9]), r5(e[10]),
      r5(e[12]), r5(e[13]), r5(e[14]));
  };

  for (let f = from; f <= to; f++) {
    const fi = f - from;
    view.stepTo(view.heldFrame(f));
    view.scene.updateMatrixWorld(true);
    const items = view.items();
    const nFish = view.actors.length;
    for (let i = 0; i < items.length; i++) {
      if (!view.itemActive(i)) continue;
      const w = i >= nFish ? view.wave[i - nFish] : null;
      const actor = w ? w.actor : view.actors[i];
      const set = w ? w.set : view.formSets[i];
      if (actor) {
        const lod = actor.mesh.root.children[0];
        if (shown(lod)) {
          const id = actor.info.id;
          const s = slot(i, `fish:${id}`, 'fish', fi);
          putMatrix(s, lod);
          const u = actor.mesh.uniforms;
          if (!species[id]) {
            species[id] = { snout: r5(u.uSnout.value), length: r5(u.uLen.value), lambda: r5(u.uLam.value),
              env: u.uEnv.value.toArray().map(r5), head: r5(u.uHead?.value ?? 1) };
          }
          // くねりの位相は 0〜1 で回り直すことがあるので、つなげて増え続ける値にする（補間が逆回りしないように）
          let cyc = u.uSwim.value.x;
          if (s.lastCyc !== null) {
            while (cyc + s.cyc0 - s.lastCyc < -0.5) s.cyc0 += 1;
            while (cyc + s.cyc0 - s.lastCyc > 0.5) s.cyc0 -= 1;
          }
          s.lastCyc = cyc + s.cyc0;
          s.sw.push(r5(s.lastCyc), r5(u.uSwim.value.y * u.uSwimAmp.value), r5(u.uSwim.value.z));
        }
      }
      for (const mesh of formMeshes(set)) {
        if (!shown(mesh)) continue;
        const key = keyOf(mesh);
        if (!key) continue;
        if (!meshes.has(key)) meshes.set(key, mesh.userData.exportMesh ?? mesh);
        putMatrix(slot(i, key, 'form', fi), mesh);
      }
    }
    track.sample(f, cs);
    camera.push({ frame: f, position: cs.position.toArray().map(r5), quaternion: cs.quaternion.toArray().map(r5), fov: r5(cs.fov) });
    if (onProgress && (fi % 4 === 0 || f === to)) await onProgress(fi + 1, N);
  }

  // 使った形を glb に（原点・向きそのまま。名前 = 形の名前）
  let glb = null;
  if (meshes.size) {
    const scene = new THREE.Scene();
    for (const [key, src] of meshes) {
      const m = new THREE.Mesh(src.geometry, src.material);
      m.name = key;
      scene.add(m);
    }
    glb = await new GLTFExporter().parseAsync(scene, { binary: true });
  }

  const cfg = view.cfg;
  const json = {
    format: 'swarm-bake',
    version: 1,
    up: '+Y',
    units: 'meters',
    fps: track.fps,
    frame_start: from,
    frame_end: to,
    resolution: [track.width, track.height],
    shift: track.shift ?? [0, 0],
    step: Math.max(1, Math.round(cfg.render.step || 1)),
    dof: cfg.render.dof?.enabled ? { fNumber: cfg.render.dof.fNumber, focus: cfg.render.dof.focus || 0 } : null,
    fixedCamera: !!track.isFixed,
    sun: { azimuth: cfg.light.sun.azimuth, elevation: cfg.light.sun.elevation, color: cfg.light.sun.color, intensity: cfg.light.sun.intensity },
    sky: { color: cfg.light.hemi.sky, ground: cfg.light.hemi.ground, intensity: cfg.light.hemi.intensity },
    camera,
    species,
    forms_glb: glb ? 'swarm_forms.glb' : null,
    // v: フレームごとに見えているか（'0'/'1'）。m: 見えているフレームだけ、行列の 3x4（列ごと）
    // sw: 魚だけ、見えているフレームごとに [くねりの位相, 振れ幅, 曲がり]
    slots: [...slots.values()].map((s) => ({ item: s.item, asset: s.asset, kind: s.kind, v: Array.from(s.v).join(''), m: s.m, ...(s.sw ? { sw: s.sw } : {}) })),
  };
  return { json, glb };
}
