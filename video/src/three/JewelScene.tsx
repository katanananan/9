import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import React, {useLayoutEffect, useMemo} from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import * as THREE from 'three';
import {ease, lerp, prog} from '../lib/anim';
import {C} from '../theme';
import {
  makeBandGeometry,
  makeBezelGeometry,
  makeBrilliantGeometry,
  makeEngravingTexture,
  makeProngGeometries,
  makeVelvetTexture,
} from './geometry';
import {RING, rigAt} from './rig';

/**
 * ジュエリー撮影用の環境マップ（反射に写り込む「スタジオ」）
 *  dark : 黒背景＋ソフトボックス（引き出し・思い出のシーン）
 *  white: 白ホリゾント＋黒レフ（パールホワイトのデザインシーン。金を淡く明るく見せる）
 */
export function useStudioEnv() {
  const gl = useThree((s) => s.gl);
  return useMemo(() => {
    const build = (bg: string, boxes: [number, number, [number, number, number], number, string][]) => {
      const env = new THREE.Scene();
      env.background = new THREE.Color(bg);
      for (const [w, h, pos, intensity, color] of boxes) {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide}),
        );
        m.position.set(...pos);
        m.lookAt(0, 0, 0);
        env.add(m);
      }
      const pmrem = new THREE.PMREMGenerator(gl);
      const tex = pmrem.fromScene(env, 0.012).texture;
      pmrem.dispose();
      return tex;
    };
    const W = '#fff6ea';
    const dark = build('#050404', [
      [9, 9, [0, 10, 0], 3.2, W],
      [2.2, 9, [-8, 2, 3], 4.2, W],
      [2.2, 9, [8, 1.5, -2], 3.6, W],
      [10, 1.6, [0, -1, 9], 2.4, '#fff1dc'],
      [5, 2.5, [2, 4, -9], 5.0, '#ffe9cf'],
      [1.2, 1.2, [-4, 6, 6], 10.0, W],
      [1.0, 1.0, [5, 5, 6], 9.0, W],
      [0.8, 0.8, [-6, -2, -5], 7.0, W],
    ]);
    const white = build('#a8a198', [
      [12, 12, [0, 10, 0], 2.2, W],
      [6, 10, [-8, 1, 2], 1.7, W],
      [6, 10, [8, 1, 1], 1.6, W],
      [12, 4, [0, -2, 9], 1.5, '#fff4e4'],
      [2.0, 9, [-5, 1, 7], 0.02, '#000000'], // 黒レフ（輪郭を締める）
      [2.0, 9, [6, 1, -6], 0.02, '#000000'],
      [9, 1.4, [0, -6, -4], 0.02, '#000000'],
      [1.0, 1.0, [-4, 6, 6], 8.0, W],
      [0.9, 0.9, [5, 5, 6], 8.0, W],
    ]);
    return {dark, white};
  }, [gl]);
}

const SceneSetup: React.FC<{t: number}> = ({t}) => {
  const {camera, scene, gl} = useThree();
  const envTex = useStudioEnv();
  const r = rigAt(t);
  useLayoutEffect(() => {
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = 1.0;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    scene.environment = r.shot === 'design' ? envTex.white : envTex.dark;
    // 宝石は常に「黒背景＋ソフトボックス」を映し込み、ファセットの白黒コントラストを保つ
    const mats = useMaterialsRaw();
    mats.gem.envMap = envTex.dark;
    mats.melee.envMap = envTex.dark;
    mats.gem.envMapIntensity = r.shot === 'design' ? 2.2 : 3.6;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = r.cam.fov;
    cam.near = 0.05;
    cam.far = 200;
    cam.position.set(...r.cam.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(new THREE.Vector3(...r.cam.target));
    cam.updateProjectionMatrix();
    if (r.shot === 'drawer') {
      scene.background = new THREE.Color('#030303');
      scene.environmentIntensity = lerp(0.3, 0.85, prog(t, 0.0, 1.4, ease.out));
      scene.environmentRotation.set(0, 0.4, 0);
    } else if (r.shot === 'memory') {
      scene.background = null;
      scene.environmentIntensity = 0.95;
      scene.environmentRotation.set(0, 0.5 + (t - 4) * 0.22, 0);
    } else {
      scene.background = new THREE.Color(C.pearl);
      scene.environmentIntensity = 1.0;
      scene.environmentRotation.set(0.1, -0.6 + prog(t, 10, 20, ease.inOutSine) * 1.9, 0);
    }
  });
  return null;
};

/* ---------------- マテリアル ---------------- */
let _mats: ReturnType<typeof buildMaterials> | null = null;
const useMaterials = () => (_mats ??= buildMaterials());
const useMaterialsRaw = useMaterials;
function buildMaterials() {
  {
    const platinum = new THREE.MeshPhysicalMaterial({color: '#d9d7d3', metalness: 1, roughness: 0.12, clearcoat: 0.4, clearcoatRoughness: 0.1});
    const gold = new THREE.MeshPhysicalMaterial({
      color: '#f3e3c2',
      metalness: 1,
      roughness: 0.16,
      clearcoat: 0.35,
      clearcoatRoughness: 0.12,
      emissive: new THREE.Color('#e9c98a'),
      emissiveIntensity: 0,
    });
    const gem = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      metalness: 0,
      roughness: 0,
      transmission: 1,
      ior: 2.42,
      thickness: 1.2,
      attenuationColor: new THREE.Color('#8e8984'),
      attenuationDistance: 0.45,
      specularIntensity: 1,
      envMapIntensity: 4.2,
      clearcoat: 1,
      clearcoatRoughness: 0,
    });
    const melee = new THREE.MeshPhysicalMaterial({color: '#ffffff', metalness: 0, roughness: 0, transmission: 1, ior: 2.42, thickness: 0.3, envMapIntensity: 3.2, clearcoat: 1});
    const velvet = new THREE.MeshPhysicalMaterial({
      color: '#080706',
      roughness: 1,
      metalness: 0,
      sheen: 1,
      sheenColor: new THREE.Color('#3b3027'),
      sheenRoughness: 0.32,
      normalMap: makeVelvetTexture(),
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
    const lacquer = new THREE.MeshPhysicalMaterial({color: '#0b0a09', roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06});
    const shutter = new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: false});
    const engraveTex = makeEngravingTexture();
    const engraving = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      map: engraveTex ?? undefined,
      bumpMap: engraveTex ?? undefined,
      bumpScale: 1.2,
      metalness: 1,
      roughness: 0.18,
      side: THREE.BackSide,
      transparent: false,
    });
    return {platinum, gold, gem, melee, velvet, lacquer, shutter, engraving};
  }
}

let _geos: ReturnType<typeof buildGeometries> | null = null;
const useGeometries = () => (_geos ??= buildGeometries());
function buildGeometries() {
  {
    const gem = makeBrilliantGeometry();
    const oldBand = makeBandGeometry(RING.R, RING.oldRadial, RING.oldAxial);
    const prongs = makeProngGeometries(1, -(RING.oldGemY - RING.R - RING.oldRadial) / RING.gemR + 0.1);
    const head = new THREE.TorusGeometry(0.42, 0.06, 12, 64);
    const bezel = makeBezelGeometry(1);
    const engrave = new THREE.CylinderGeometry(0.958, 0.958, 0.085, 96, 1, true, Math.PI - 1.15, 2.3);
    const roll = new THREE.CylinderGeometry(0.8, 0.8, 4.7, 64, 1, false);
    roll.rotateZ(Math.PI / 2);
    return {gem, oldBand, prongs, head, bezel, engrave, roll};
  }
}

/* ---------------- 宝石 ---------------- */
const Gem: React.FC<{mat: THREE.Material; geo: THREE.BufferGeometry; pos: [number, number, number]; spin: number; tilt: number}> = ({
  mat,
  geo,
  pos,
  spin,
  tilt,
}) => (
  <group position={pos} rotation={[tilt, 0, 0]}>
    <mesh geometry={geo} material={mat} scale={RING.gemR} rotation={[0, spin, 0]} castShadow />
  </group>
);

/* ---------------- 祖母の指輪（プラチナ立て爪） ---------------- */
const OldRing: React.FC<{t: number}> = ({t}) => {
  const m = useMaterials();
  const g = useGeometries();
  const r = rigAt(t);
  const gr = RING.gemR;
  return (
    <group position={r.ring.pos} rotation={r.ring.rot}>
      <mesh geometry={g.oldBand} material={m.platinum} castShadow />
      <mesh geometry={g.engrave} material={m.engraving} rotation={[-Math.PI / 2, 0, 0]} />
      <group position={[0, RING.oldGemY, 0]} scale={gr}>
        {g.prongs.map((p, i) => (
          <mesh key={i} geometry={p} material={m.platinum} castShadow />
        ))}
        <mesh geometry={g.head} material={m.platinum} position={[0, -0.95, 0]} rotation={[Math.PI / 2, 0, 0]} />
      </group>
      <Gem mat={m.gem} geo={g.gem} pos={[0, RING.oldGemY, 0]} spin={0.2} tilt={0} />
    </group>
  );
};

/* ---------------- 引き出し（黒漆＋ベルベットのリングロール） ---------------- */
const Drawer: React.FC<{t: number}> = ({t}) => {
  const m = useMaterials();
  const g = useGeometries();
  const r = rigAt(t);
  const wall = (w: number, h: number, d: number, p: [number, number, number]) => (
    <mesh position={p} material={m.lacquer} receiveShadow castShadow>
      <boxGeometry args={[w, h, d]} />
    </mesh>
  );
  return (
    <group position={[0, 0, r.drawerZ]}>
      {[-2.4, -0.8, 0.8, 2.4].map((z) => (
        <mesh key={z} geometry={g.roll} material={m.velvet} position={[0, 0, z]} receiveShadow castShadow />
      ))}
      <mesh material={m.velvet} position={[0, -0.25, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[4.8, 7]} />
      </mesh>
      {wall(0.22, 2.1, 7.2, [-2.46, 0.6, 0])}
      {wall(0.22, 2.1, 7.2, [2.46, 0.6, 0])}
      {wall(5.2, 2.1, 0.24, [0, 0.6, -3.42])}
      {wall(5.2, 1.5, 0.24, [0, 0.3, 3.42])}
    </group>
  );
};

/* ---------------- 新しいデザイン（ペールゴールドの覆輪） ---------------- */
const NewRing: React.FC<{t: number}> = ({t}) => {
  const m = useMaterials();
  const g = useGeometries();
  const r = rigAt(t);
  const arcK = prog(t, 15.15, 16.95, ease.inOut);
  const arcQ = Math.round(arcK * 240) / 240;
  const band = useMemo(
    () => (arcQ > 0.002 ? makeBandGeometry(RING.R, RING.newRadial, RING.newAxial, arcQ * Math.PI * 2) : null),
    [arcQ],
  );
  const bezelK = prog(t, 14.85, 15.75, ease.out);
  const glow = 1 - prog(t, 15.6, 17.8, ease.inOutSine);
  m.gold.emissiveIntensity = 0.55 * glow * Math.min(1, bezelK * 3);
  const meleeA = [0.42, 0.53, 0.64];
  return (
    <group position={r.ring.pos} rotation={r.ring.rot}>
      {band && <mesh geometry={band} material={m.gold} />}
      {bezelK > 0.001 && (
        <group position={[0, RING.newGemY, 0]} scale={[RING.gemR * lerp(1.35, 1, bezelK), RING.gemR * bezelK, RING.gemR * lerp(1.35, 1, bezelK)]}>
          <mesh geometry={g.bezel} material={m.gold} />
        </group>
      )}
      {[-1, 1].flatMap((side) =>
        meleeA.map((a, i) => {
          const k = prog(t, 16.55 + i * 0.1 + (side > 0 ? 0.05 : 0), 16.95 + i * 0.1 + (side > 0 ? 0.05 : 0), ease.out);
          if (k <= 0.001) return null;
          const th = Math.PI / 2 + side * a;
          const rr = RING.R + RING.newRadial * 0.9;
          return (
            <group key={`${side}-${i}`} position={[rr * Math.cos(th), rr * Math.sin(th), 0]} rotation={[0, 0, th - Math.PI / 2]}>
              <mesh geometry={g.gem} material={m.melee} scale={0.05 * k} />
              <mesh material={m.gold} position={[0, -0.012, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[k, k, k]}>
                <torusGeometry args={[0.055, 0.012, 8, 24]} />
              </mesh>
            </group>
          );
        }),
      )}
      <Gem mat={m.gem} geo={g.gem} pos={[0, RING.newGemY + lerp(0.06, 0, prog(t, 14.6, 15.6, ease.out)), 0]} spin={r.gemSpin} tilt={r.gemTilt} />
    </group>
  );
};

/* ---------------- ライト ---------------- */
const Lights: React.FC<{t: number}> = ({t}) => {
  const r = rigAt(t);
  const shutterRef = React.useRef<THREE.Mesh>(null);
  const mats = useMaterials();
  const spot = useMemo(() => {
    const s = new THREE.SpotLight('#fff1dd', 0, 0, 0.42, 0.55, 0);
    s.castShadow = true;
    s.shadow.mapSize.set(2048, 2048);
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.02;
    s.shadow.radius = 6;
    return s;
  }, []);
  const rim = useMemo(() => new THREE.SpotLight('#ffe2bf', 0, 0, 0.5, 0.7, 0), []);
  if (r.shot === 'drawer') {
    spot.intensity = lerp(8, 34, prog(t, 0.0, 0.9, ease.out));
    spot.position.set(1.2, 9.5, 12);
    spot.target.position.set(0, 0.5, -0.3);
  } else {
    spot.intensity = 0;
  }
  if (r.shot === 'memory') {
    rim.intensity = 60;
    rim.position.set(3.5, 5, -6);
    rim.target.position.set(0, 0.3, 0);
  } else if (r.shot === 'design') {
    rim.intensity = 30;
    rim.position.set(-4, 6, 5);
    rim.target.position.set(0, 0.6, 0);
  } else rim.intensity = 0;
  return (
    <>
      <primitive object={spot} />
      <primitive object={spot.target} />
      <primitive object={rim} />
      <primitive object={rim.target} />
      {r.shot === 'drawer' && (
        <mesh ref={shutterRef} material={mats.shutter} position={[0, 3.4, r.shutterZ - 15]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
          <planeGeometry args={[40, 30]} />
        </mesh>
      )}
      <ambientLight intensity={r.shot === 'drawer' ? 0.01 : 0.05} />
    </>
  );
};

export const JewelScene: React.FC<{hideOldRing?: boolean}> = ({hideOldRing}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const t = frame / fps;
  const r = rigAt(t);
  return (
    <ThreeCanvas width={width} height={height} shadows gl={{alpha: true, antialias: true, preserveDrawingBuffer: true}} camera={{fov: 30}}>
      <SceneSetup t={t} />
      <Lights t={t} />
      {r.shot === 'drawer' && <Drawer t={t} />}
      {(r.shot === 'drawer' || r.shot === 'memory') && !hideOldRing && <OldRing t={t} />}
      {r.shot === 'design' && <NewRing t={t} />}
    </ThreeCanvas>
  );
};
