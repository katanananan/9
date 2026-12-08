import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import React, {useLayoutEffect, useMemo} from 'react';
import * as THREE from 'three';
import {ease, lerp, prog} from '../lib/anim';
import {makeBrilliantGeometry, makeProngGeometries} from '../three/geometry';
import {useStudioEnv} from '../three/JewelScene';
import {RING} from '../three/rig';
import ep from './ep01.json';

/**
 * 第1回「指輪の内側、読めますか？」のCG。
 * プラチナの立て爪リング（Pt900・日の丸マーク・D0.30・日付）と K18 の甲丸リング（K18）の内側の刻印を、
 * 指輪の手前・斜め上から内側の底をのぞき込むマクロで見せる。
 * 指輪の軸は Z、宝石は +Y 側。刻印は内側の底（-Y）付近に並ぶ。
 */

type V3 = [number, number, number];
const R_IN = 0.95;

/* ---------------- 刻印の配置（底からの角度 φ、＋で画面右） ---------------- */
type Mark = {phi: number; kind: 'stamp' | 'script' | 'flag'; text?: string};
const PT_MARKS: Mark[] = [
  {phi: -0.47, kind: 'stamp', text: 'Pt900'},
  {phi: -0.25, kind: 'flag'},
  {phi: 0.0, kind: 'stamp', text: 'D0.30'},
  {phi: 0.36, kind: 'script', text: '1979.4.8'},
];
const K_MARKS: Mark[] = [{phi: 0.0, kind: 'stamp', text: 'K18'}];
const PT = {w: 0.2, t: 0.1, letter: 0.07};
const KG = {w: 0.27, t: 0.085, letter: 0.08};

/* ---------------- カメラ ---------------- */
export type EngRig = {ring: 'pt' | 'k18'; pos: V3; target: V3; up: V3; fov: number; envRot: number; showGem: boolean};

/** 内側の底（角度 φ）を、手前 b・内側方向 a の位置からのぞき込む */
const inside = (phi: number, a: number, b: number): {pos: V3; target: V3; up: V3} => {
  const th = -Math.PI / 2 + phi;
  const P: V3 = [R_IN * Math.cos(th), R_IN * Math.sin(th), 0];
  const n: V3 = [-Math.cos(th), -Math.sin(th), 0];
  return {pos: [P[0] + n[0] * a, P[1] + n[1] * a, b], target: [P[0], P[1], -0.012], up: n};
};
const mix = (p: V3, q: V3, k: number): V3 => [lerp(p[0], q[0], k), lerp(p[1], q[1], k), lerp(p[2], q[2], k)];
const norm = (v: V3): V3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

const A = 1.75;
const B = 1.85;
const FOV = 7.2;
const [, PT_I, K_I, FLAG_I, DIA_I, DATE_I] = [ep.hook, ...ep.items];

export function engRig(t: number): EngRig {
  const envRot = 1.15 + 0.4 * Math.sin(t * 0.42);
  if (t < PT_I.end) {
    // フック：指輪全体（宝石のきらめき）→ 内側へ回り込み → Pt900
    const est = {pos: [2.3, 1.6, 7.4] as V3, target: [0, 0.4, 0] as V3, up: [0, 1, 0] as V3};
    const phi = lerp(-0.62, -0.47, prog(t, 1.1, PT_I.end, ease.inOutSine));
    const ins = inside(phi, A, B);
    const k = prog(t, 0.95, 2.9, ease.inOut);
    const push = prog(t, 0, 1.2, ease.outSoft);
    const estPos = mix(est.pos, [1.9, 1.25, 6.6], push);
    return {
      ring: 'pt',
      pos: mix(estPos, ins.pos, k),
      target: mix(est.target, ins.target, ease.inOutSine(Math.min(1, k * 1.15))),
      up: norm(mix(est.up, ins.up, k)),
      fov: lerp(lerp(25, 23, push), FOV, ease.in(k) * 0.35 + k * 0.65),
      envRot,
      showGem: k < 0.98,
    };
  }
  if (t < K_I.end) {
    const phi = lerp(-0.07, 0.05, prog(t, K_I.start, K_I.end, ease.inOutSine));
    const ins = inside(phi, A * 1.02, B * 1.1);
    return {ring: 'k18', ...ins, fov: FOV * 1.08, envRot: 2.1 + 0.45 * Math.sin((t - K_I.start) * 0.6), showGem: false};
  }
  // プラチナに戻って：日の丸 → D0.30 → 日付
  const p1 = prog(t, FLAG_I.start, FLAG_I.start + 0.4, ease.out);
  const p2 = prog(t, DIA_I.start - 0.05, DIA_I.start + 0.7, ease.inOut);
  const p3 = prog(t, DATE_I.start - 0.05, DATE_I.start + 0.8, ease.inOut);
  const drift = (t - FLAG_I.start) * 0.012;
  const phi = lerp(-0.3, -0.25, p1) + lerp(0, 0.25, p2) + lerp(0, 0.36, p3) + drift - (p2 * 0.045 + p3 * 0.045);
  const ins = inside(phi, A, B);
  // 日付へ回り込むと黒レフが映り込むので、光の向きを少しずらして明るさを保つ
  const rot = envRot - 0.55 * p3;
  // 最後に少し引いて、指輪全体へ戻る（まとめ画面の直前）
  const back = prog(t, DATE_I.end - 0.7, DATE_I.end + 0.4, ease.in);
  const est = {pos: [1.6, 1.1, 6.2] as V3, target: [0, 0.32, 0] as V3, up: [0, 1, 0] as V3};
  return {
    ring: 'pt',
    pos: mix(ins.pos, est.pos, back),
    target: mix(ins.target, est.target, back),
    up: norm(mix(ins.up, est.up, back)),
    fov: lerp(FOV, 19, back),
    envRot: rot,
    showGem: back > 0.02,
  };
}

/* ---------------- ジオメトリ ---------------- */
/** 断面プロファイル (r, z) を Z 軸まわりに回したリング。継ぎ目は上（宝石側）に置く */
function sweep(profile: [number, number][], segs = 320): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const P = profile.length;
  for (let i = 0; i <= segs; i++) {
    const th = Math.PI / 2 + (i / segs) * Math.PI * 2;
    for (const [r, z] of profile) pos.push(r * Math.cos(th), r * Math.sin(th), z);
  }
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < P - 1; j++) {
      const a = i * P + j;
      const b = (i + 1) * P + j;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 内側が平らで外側が丸い（甲丸・コンフォート）断面 */
function bandProfile(w: number, t: number, flatOuter = 0.55): [number, number][] {
  const pts: [number, number][] = [];
  const c = 0.014; // 角の丸み
  const h = w / 2;
  // 内側（平ら）: z = -h+c → h-c
  for (let i = 0; i <= 12; i++) pts.push([R_IN, lerp(-h + c, h - c, i / 12)]);
  // 角
  for (let i = 1; i <= 5; i++) {
    const a = Math.PI + (i / 5) * (Math.PI / 2);
    pts.push([R_IN + c + c * Math.cos(a), h - c - c * Math.sin(a)]);
  }
  // 側面 → 外側のドーム
  const side = t * flatOuter;
  pts.push([R_IN + side, h]);
  for (let i = 1; i < 24; i++) {
    const a = (i / 24) * Math.PI;
    pts.push([R_IN + side + (t - side) * Math.sin(a), h * Math.cos(a)]);
  }
  pts.push([R_IN + side, -h]);
  for (let i = 0; i <= 5; i++) {
    const a = Math.PI / 2 + (i / 5) * (Math.PI / 2);
    pts.push([R_IN + c + c * Math.cos(a), -h + c - c * Math.sin(a) + (i === 5 ? 0 : 0)]);
  }
  pts.push([R_IN, -h + c]);
  return pts;
}

/** 内面に沿った刻印用の薄い帯（φ0〜φ1、幅 h） */
function decalGeometry(phi0: number, phi1: number, h: number, r = R_IN - 0.0012): THREE.BufferGeometry {
  const segs = 160;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const phi = lerp(phi0, phi1, i / segs);
    const th = -Math.PI / 2 + phi;
    for (const [z, v] of [
      [h / 2, 0],
      [-h / 2, 1],
    ] as const) {
      pos.push(r * Math.cos(th), r * Math.sin(th), z);
      uv.push(i / segs, v);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------------- 刻印テクスチャ ---------------- */
const SPAN: [number, number] = [-0.8, 0.8];
const TEX_W = 4096;
/** layer: fill=彫りの底（暗い）/ rim=彫りの下縁に光が当たる線（明るい） */
function engravingTexture(marks: Mark[], letter: number, decalH: number, layer: 'fill' | 'rim'): THREE.CanvasTexture {
  const pxPerUnit = TEX_W / ((SPAN[1] - SPAN[0]) * R_IN);
  const H = Math.round(decalH * pxPerUnit);
  const cv = document.createElement('canvas');
  cv.width = TEX_W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, TEX_W, H);
  const lp = letter * pxPerUnit;
  const draw = (c: CanvasRenderingContext2D, dx: number, dy: number) => {
    c.fillStyle = '#fff';
    c.strokeStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const m of marks) {
      const x = ((m.phi - SPAN[0]) / (SPAN[1] - SPAN[0])) * TEX_W + dx;
      const y = H / 2 + dy;
      if (m.kind === 'flag') {
        // 日の丸マーク（品位証明のしるし）を簡略化した刻印イメージ
        const fw = lp * 1.35;
        const fh = lp * 0.95;
        c.lineWidth = lp * 0.09;
        c.strokeRect(x - fw / 2, y - fh / 2, fw, fh);
        c.beginPath();
        c.arc(x, y, fh * 0.28, 0, Math.PI * 2);
        c.fill();
      } else if (m.kind === 'script') {
        c.font = `italic 500 ${lp * 1.18}px "Cormorant Garamond"`;
        c.fillText(m.text!, x, y + lp * 0.06);
      } else {
        c.font = `500 ${lp * 1.18}px "Shippori Mincho"`;
        c.save();
        c.translate(x, y + lp * 0.04);
        c.scale(0.9, 1);
        c.fillText(m.text!, 0, 0);
        c.restore();
      }
    }
  };
  if (layer === 'fill') draw(ctx, 0, 0);
  else {
    // 下縁のハイライト：少し下にずらした文字から元の文字を抜く
    const off = Math.max(2, lp * 0.05);
    draw(ctx, 0, off);
    ctx.globalCompositeOperation = 'destination-out';
    draw(ctx, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/* ---------------- 環境光（明るいパールの撮影ブース） ---------------- */
/** 内側の凹面に広く白が映り込むよう、ベースを明るく・黒レフは細く。プラチナが灰色に沈まない */
function usePearlEnv() {
  const gl = useThree((st) => st.gl);
  return useMemo(() => {
    const env = new THREE.Scene();
    env.background = new THREE.Color('#cbc4b9');
    const W = '#fff7ec';
    const boxes: [number, number, V3, number, string][] = [
      [14, 14, [0, 10, 0], 2.3, W],
      [8, 11, [-8, 1, 2], 2.0, W],
      [8, 11, [8, 1, 1], 1.8, W],
      [14, 5, [0, -3, 9], 1.7, '#fff4e4'],
      [14, 5, [0, -3, -9], 1.5, W],
      [1.4, 10, [-5, 1, 7], 0.02, '#000000'],
      [1.4, 10, [6, 1, -6], 0.02, '#000000'],
      [10, 0.9, [0, -6, -4], 0.02, '#000000'],
      [1.2, 1.2, [-4, 6, 6], 7.0, W],
      [1.0, 1.0, [5, 5, 6], 7.0, W],
    ];
    for (const [w, h, p, k, c] of boxes) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide}));
      m.position.set(...p);
      m.lookAt(0, 0, 0);
      env.add(m);
    }
    const pm = new THREE.PMREMGenerator(gl);
    const tex = pm.fromScene(env, 0.02).texture;
    pm.dispose();
    return tex;
  }, [gl]);
}

/** 3D の点が描画窓のどこに映るか（きらめき等の2D演出の位置合わせ用） */
export function projectToWindow(t: number, p: V3, width: number, height: number): {x: number; y: number} {
  const r = engRig(t);
  const cam = new THREE.PerspectiveCamera(r.fov, width / height, 0.05, 100);
  cam.position.set(...r.pos);
  cam.up.set(...r.up);
  cam.lookAt(new THREE.Vector3(...r.target));
  cam.updateMatrixWorld();
  const v = new THREE.Vector3(...p).project(cam);
  return {x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height};
}

/* ---------------- シーン ---------------- */
let _store: ReturnType<typeof build> | null = null;
function build() {
  const platinum = new THREE.MeshPhysicalMaterial({color: '#dcdad6', metalness: 1, roughness: 0.1, clearcoat: 0.4, clearcoatRoughness: 0.08});
  const gold = new THREE.MeshPhysicalMaterial({color: '#f0d9a6', metalness: 1, roughness: 0.12, clearcoat: 0.35, clearcoatRoughness: 0.1});
  const gem = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0,
    transmission: 1,
    ior: 2.42,
    thickness: 1.2,
    attenuationColor: new THREE.Color('#8e8984'),
    attenuationDistance: 0.45,
    specularIntensity: 1,
    envMapIntensity: 2.4,
    clearcoat: 1,
  });
  const decalMat = (marks: Mark[], letter: number, h: number, base: string, rimColor: string) => ({
    fill: new THREE.MeshPhysicalMaterial({
      color: base,
      metalness: 1,
      roughness: 0.62,
      alphaMap: engravingTexture(marks, letter, h, 'fill'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    rim: new THREE.MeshBasicMaterial({
      color: rimColor,
      alphaMap: engravingTexture(marks, letter, h, 'rim'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      opacity: 0.85,
    }),
  });
  const ptH = PT.w * 0.62;
  const kH = KG.w * 0.62;
  return {
    platinum,
    gold,
    gem,
    ptDecal: decalMat(PT_MARKS, PT.letter, ptH, '#5f5a55', '#fbf8f2'),
    kDecal: decalMat(K_MARKS, KG.letter, kH, '#7a6236', '#fff3d6'),
    ptBand: sweep(bandProfile(PT.w, PT.t, 0.5)),
    kBand: sweep(bandProfile(KG.w, KG.t, 0.35)),
    ptDecalGeo: decalGeometry(SPAN[0], SPAN[1], ptH),
    ptRimGeo: decalGeometry(SPAN[0], SPAN[1], ptH, R_IN - 0.0018),
    kDecalGeo: decalGeometry(SPAN[0], SPAN[1], kH),
    kRimGeo: decalGeometry(SPAN[0], SPAN[1], kH, R_IN - 0.0018),
    gemGeo: makeBrilliantGeometry(),
    prongs: makeProngGeometries(1, -(RING.oldGemY - R_IN - PT.t) / RING.gemR + 0.1),
    head: new THREE.TorusGeometry(0.42, 0.06, 12, 64),
  };
}
const useStore = () => (_store ??= build());

const Setup: React.FC<{r: EngRig}> = ({r}) => {
  const {camera, scene, gl} = useThree();
  const env = useStudioEnv();
  const pearl = usePearlEnv();
  const s = useStore();
  useLayoutEffect(() => {
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = 1.0;
    scene.background = null;
    scene.environment = pearl;
    scene.environmentIntensity = 1.0;
    scene.environmentRotation.set(0.15, r.envRot, 0);
    s.gem.envMap = env.dark;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = r.fov;
    cam.near = 0.05;
    cam.far = 100;
    cam.position.set(...r.pos);
    cam.up.set(...r.up);
    cam.lookAt(new THREE.Vector3(...r.target));
    cam.updateProjectionMatrix();
  });
  return null;
};

const PlatinumRing: React.FC<{showGem: boolean}> = ({showGem}) => {
  const s = useStore();
  return (
    <group>
      <mesh geometry={s.ptBand} material={s.platinum} />
      <mesh geometry={s.ptDecalGeo} material={s.ptDecal.fill} renderOrder={1} />
      <mesh geometry={s.ptRimGeo} material={s.ptDecal.rim} renderOrder={2} />
      <group position={[0, RING.oldGemY, 0]} scale={RING.gemR}>
        {s.prongs.map((p, i) => (
          <mesh key={i} geometry={p} material={s.platinum} />
        ))}
        <mesh geometry={s.head} material={s.platinum} position={[0, -0.95, 0]} rotation={[Math.PI / 2, 0, 0]} />
      </group>
      {showGem && <mesh geometry={s.gemGeo} material={s.gem} position={[0, RING.oldGemY, 0]} scale={RING.gemR} rotation={[0, 0.2, 0]} />}
    </group>
  );
};

const GoldRing: React.FC = () => {
  const s = useStore();
  return (
    <group>
      <mesh geometry={s.kBand} material={s.gold} />
      <mesh geometry={s.kDecalGeo} material={s.kDecal.fill} renderOrder={1} />
      <mesh geometry={s.kRimGeo} material={s.kDecal.rim} renderOrder={2} />
    </group>
  );
};

/** t：エピソードの秒。width/height：描画する窓の大きさ */
export const EngravingScene: React.FC<{t: number; width: number; height: number; override?: Partial<EngRig>}> = ({t, width, height, override}) => {
  const r = {...engRig(t), ...override};
  return (
    <ThreeCanvas width={width} height={height} gl={{alpha: true, antialias: true, preserveDrawingBuffer: true}} camera={{fov: 20}}>
      <Setup r={r} />
      <ambientLight intensity={0.04} />
      {r.ring === 'pt' ? <PlatinumRing showGem={r.showGem} /> : <GoldRing />}
    </ThreeCanvas>
  );
};
