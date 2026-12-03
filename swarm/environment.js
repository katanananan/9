// environment.js — 背景と地面を差し替える（海の中にする）。
//
// 実写の人だけを切り抜いて、この背景の上に置く。カメラは魚と同じ（トラッキング or 固定）なので、
// 地面の遠近や足元の位置が実写と合う。人が立つ場所と、カメラと人のあいだには何も置かない
// （置くと人より手前に来るはずの物が、人の後ろに描かれてしまうため）。
//
//   bgScene     水の色・砂の地面・岩・海藻・上から差す光の筋（人より奥。ボケなし）
//   snowScene   漂う粒（マリンスノー）。距離で手前／奥のレイヤーに振り分け、近い粒はボケる
//   lightScene  人に重ねるゆらめく光（コースティクス）。黒地に白。編集ソフトで「スクリーン」で重ねる

import * as THREE from 'three';

// 見た目のプリセット（画面で選ぶと environment と light にまとめて入る）
export const ENV_PRESETS = {
  shallow: {
    environment: { water: { top: '#a6eef2', bottom: '#14708a', visibility: 45 }, sand: { color: '#e6d6ab', ripples: 1 }, caustics: 0.8, rays: 0.55, rockColor: '#8c8478' },
    light: { sun: { color: '#f2fff8', intensity: 1.6 }, hemi: { sky: '#bff3f5', ground: '#c9b98f', intensity: 1.3 }, rim: { color: '#9fe6ff', intensity: 0.6 } },
  },
  deep: {
    environment: { water: { top: '#3d93b8', bottom: '#03192c', visibility: 26 }, sand: { color: '#8f8b78', ripples: 0.6 }, caustics: 0.3, rays: 0.85, rockColor: '#4d5157' },
    light: { sun: { color: '#bfe9ff', intensity: 1.1 }, hemi: { sky: '#4fa3c7', ground: '#2b3a40', intensity: 1.1 }, rim: { color: '#7fd0ff', intensity: 0.9 } },
  },
  sunset: {
    environment: { water: { top: '#f5c08a', bottom: '#28396a', visibility: 32 }, sand: { color: '#d2a87e', ripples: 1 }, caustics: 0.55, rays: 0.7, rockColor: '#6e5a55' },
    light: { sun: { color: '#ffd9a8', intensity: 1.5 }, hemi: { sky: '#f3c597', ground: '#5a4a5c', intensity: 1.1 }, rim: { color: '#ffb48a', intensity: 0.8 } },
  },
};

function rngOf(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// シェーダーの部品
// ---------------------------------------------------------------------------------------------

const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
// ゆらめく光の網目: 動くボロノイの境目を 2 枚重ねる
float causticCell(vec2 p, float t) {
  vec2 g = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y);
    vec2 h = hash22(g + o);
    vec2 r = o + 0.5 + 0.42 * sin(t * (0.6 + 0.5 * h.y) + 6.2831 * h) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  float e = sqrt(d2) - sqrt(d1);
  return pow(1.0 - smoothstep(0.0, 0.22, e), 2.5);
}
float caustics(vec2 p, float t) {
  vec2 w = vec2(fbm(p * 0.3 + t * 0.04), fbm(p * 0.3 - t * 0.04 + 5.2)) * 1.4;
  float a = causticCell(p * 1.5 + w, t);
  float b = causticCell(p * 2.2 - w * 0.8 + 3.1, t * 1.25);
  return clamp(a * 0.7 + b * 0.5, 0.0, 1.5);
}
`;

// 水中の見え方: 距離 d で fog 色に溶ける（visibility m でほぼ見えなくなる）
const WATER_FOG = /* glsl */ `
float waterFog(float d, float vis) { float k = 2.0 * d / max(vis, 0.1); return 1.0 - exp(-k * k); }
`;

function waterMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uBottom, uSun;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(uBottom, uTop, smoothstep(-0.45, 0.8, d.y));
        float s = max(dot(d, uSun), 0.0);
        col += uTop * (pow(s, 6.0) * 0.45 + pow(s, 40.0) * 0.6) * smoothstep(-0.1, 0.4, d.y);   // 水面からの明るさ
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function sandMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSand: { value: new THREE.Color() }, uFog: { value: new THREE.Color() }, uLight: { value: new THREE.Color() },
      uTime: { value: 0 }, uCaustics: { value: 0.8 }, uRipples: { value: 1 }, uVis: { value: 40 },
      uFeet: { value: Array.from({ length: 8 }, () => new THREE.Vector2()) }, uFeetN: { value: 0 }, uFootShadow: { value: 0.5 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSand, uFog, uLight;
      uniform float uTime, uCaustics, uRipples, uVis, uFootShadow;
      uniform vec2 uFeet[8];
      uniform int uFeetN;
      varying vec3 vWorld;
      ${NOISE}
      ${WATER_FOG}
      void main() {
        vec2 p = vWorld.xz;
        float aa = clamp(1.0 - length(fwidth(p)) * 3.0, 0.0, 1.0);       // 遠くの細かい模様はちらつくので消す
        float n = fbm(p * 0.6);
        vec3 col = uSand * (0.8 + 0.32 * n + 0.1 * (vnoise(p * 22.0) - 0.5) * aa);
        // 砂の波もよう
        float ph = dot(p, vec2(0.83, 0.55)) * 4.2 + fbm(p * 0.45) * 7.0;
        col *= 1.0 + uRipples * 0.13 * sin(ph) * aa;
        // 水面からのゆらめく光
        col += uLight * caustics(p * 0.8, uTime) * uCaustics * 0.45 * aa;
        // 足元の影
        float sh = 0.0;
        for (int i = 0; i < 8; i++) {
          if (i >= uFeetN) break;
          vec2 d = p - uFeet[i];
          sh = max(sh, exp(-dot(d, d) / 0.07) * 0.8 + exp(-dot(d, d) / 0.6) * 0.35);
        }
        col *= 1.0 - uFootShadow * min(sh, 1.0);
        col = mix(col, uFog, waterFog(distance(vWorld, cameraPosition), uVis));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function rayMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color() }, uStrength: { value: 0.5 }, uTime: { value: 0 }, uVis: { value: 40 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec2 vUv;
      varying float vPhase, vDist;
      void main() {
        vUv = uv;
        vPhase = aPhase;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vDist = distance(w.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength, uTime, uVis;
      varying vec2 vUv;
      varying float vPhase, vDist;
      ${WATER_FOG}
      void main() {
        float edge = sin(vUv.x * 3.14159);
        edge *= edge;
        float fall = smoothstep(0.0, 0.55, vUv.y) * (0.35 + 0.65 * vUv.y);
        float flick = 0.6 + 0.4 * sin(uTime * (0.5 + vPhase * 0.3) + vPhase * 9.0);
        float a = uStrength * 0.22 * edge * fall * flick * (1.0 - 0.6 * waterFog(vDist, uVis * 1.5));
        gl_FragColor = vec4(uColor * a, a);
        #include <colorspace_fragment>
      }`,
  });
}

function snowMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color('#f2fbf7') }, uTime: { value: 0 }, uFocalPx: { value: 1000 },
      uCocK: { value: 0 }, uFocus: { value: 8 }, uMinD: { value: 0 }, uMaxD: { value: 1e9 }, uVis: { value: 40 }, uOpacity: { value: 0.55 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime, uFocalPx, uCocK, uFocus, uMinD, uMaxD, uVis;
      varying float vAlpha;
      ${WATER_FOG}
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.21 + aSeed * 6.28) * 0.18;
        p.z += cos(uTime * 0.17 + aSeed * 11.0) * 0.18;
        p.y = mod(p.y - uTime * (0.015 + 0.03 * fract(aSeed * 7.13)), 6.0);    // ゆっくり沈む（6 m でループ）
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float depth = -mv.z;
        float dist = length(mv.xyz);
        vAlpha = (dist >= uMinD && dist < uMaxD && depth > 0.05) ? 1.0 : 0.0;
        float size = (0.008 + 0.018 * fract(aSeed * 13.7)) * uFocalPx / max(depth, 0.05);
        float coc = uCocK * abs(depth - uFocus) / max(depth, 0.05);              // ボケの直径 (px)
        float s = max(max(size, coc), 1.6);
        vAlpha *= clamp((size * size + 1.5) / (s * s), 0.015, 1.0);               // ボケるほど薄く
        vAlpha *= 1.0 - waterFog(dist, uVis);
        gl_PointSize = min(s, 160.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.0) discard;
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.55, r) * vAlpha * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * a, a);
        #include <colorspace_fragment>
      }`,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

function causticsLightMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1 }, uRight: { value: new THREE.Vector3(1, 0, 0) } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength;
      uniform vec3 uRight;
      varying vec3 vWorld;
      ${NOISE}
      void main() {
        vec2 p = vec2(dot(vWorld, uRight) * 0.9, vWorld.y * 0.45 + uTime * 0.05);
        float c = caustics(p, uTime) * uStrength;
        gl_FragColor = vec4(vec3(c), 1.0);
      }`,
  });
}

// ---------------------------------------------------------------------------------------------
// 岩と海藻
// ---------------------------------------------------------------------------------------------

function rockGeometry(rng) {
  const g = new THREE.IcosahedronGeometry(1, 4);
  const pos = g.attributes.position;
  const waves = Array.from({ length: 6 }, () => ({
    d: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
    f: 1.5 + rng() * 4, a: 0.05 + rng() * 0.12, p: rng() * 6.28,
  }));
  const v = new THREE.Vector3();
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let r = 1;
    for (const w of waves) r += w.a * Math.sin(v.dot(w.d) * w.f + w.p);
    v.multiplyScalar(r);
    pos.setXYZ(i, v.x, v.y, v.z);
    const shade = 0.75 + 0.25 * THREE.MathUtils.clamp(v.y * 0.5 + 0.5, 0, 1) + (rng() - 0.5) * 0.06;
    colors.push(shade, shade, shade);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

function bladeGeometry() {
  const g = new THREE.PlaneGeometry(1, 1, 1, 8);
  g.translate(0, 0.5, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * (1 - pos.getY(i) * 0.85));   // 先を細く
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------

export class Environment {
  constructor() {
    this.bgScene = new THREE.Scene();
    this.snowScene = new THREE.Scene();
    this.lightScene = new THREE.Scene();
    this.water = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), waterMaterial());
    this.water.frustumCulled = false;
    this.water.renderOrder = -10;
    this.sand = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), sandMaterial());
    this.sand.renderOrder = -5;
    this.hemi = new THREE.HemisphereLight();
    this.sun = new THREE.DirectionalLight();
    this.bgScene.add(this.water, this.sand, this.hemi, this.sun);
    this.dynamic = new THREE.Group();          // 作り直すもの（岩・海藻・光の筋）
    this.bgScene.add(this.dynamic);
    this.timeU = { value: 0 };                 // 海藻の揺れ
    this.snow = null;
    this.lightPlane = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), causticsLightMaterial());
    this.lightScene.add(this.lightPlane);
    this.key = '';
  }

  // 設定やカメラが変わったら作り直す（同じなら何もしない）
  build(cfg, track, trackId) {
    const e = cfg.environment;
    const key = JSON.stringify([e, cfg.light, trackId]);
    if (key === this.key) return;
    this.key = key;
    const rng = rngOf(e.seed * 7349 + 11);

    // 色と霧
    const top = new THREE.Color(e.water.top), bottom = new THREE.Color(e.water.bottom);
    this.fogColor = bottom.clone().lerp(top, THREE.MathUtils.smoothstep(0, -0.45, 0.8));   // 水平線の水の色と同じにする（境目が出ない）
    this.fogDensity = 2 / Math.max(e.water.visibility, 0.1);              // three の FogExp2 と同じ式になる
    this.bgScene.fog = new THREE.FogExp2(this.fogColor, this.fogDensity);
    const wu = this.water.material.uniforms;
    wu.uTop.value.copy(top);
    wu.uBottom.value.copy(bottom);
    const su = this.sand.material.uniforms;
    su.uSand.value.set(e.sand.color);
    su.uFog.value.copy(this.fogColor);
    su.uLight.value.copy(top).lerp(new THREE.Color(1, 1, 1), 0.5);
    su.uCaustics.value = e.caustics;
    su.uRipples.value = e.sand.ripples;
    su.uVis.value = e.water.visibility;
    su.uFootShadow.value = e.footShadow;
    const feet = (Array.isArray(e.feet) ? e.feet : []).slice(0, 8);
    feet.forEach((f, i) => su.uFeet.value[i].set(f[0], f[1]));
    su.uFeetN.value = feet.length;
    this.lightPlane.material.uniforms.uStrength.value = e.caustics > 0 ? 1 : 0;

    const L = cfg.light;
    this.hemi.color.set(L.hemi.sky);
    this.hemi.groundColor.set(L.hemi.ground);
    this.hemi.intensity = L.hemi.intensity;
    this.sun.color.set(L.sun.color);
    this.sun.intensity = L.sun.intensity;
    this.sun.position.set(0.3, 1, 0.2);

    // カメラ（真ん中のフレーム）から見た「人の方向」と、物を置いてよい場所
    const cam = new THREE.PerspectiveCamera();
    track.apply(cam, Math.round((track.start + track.end) / 2));
    const C = cam.position.clone();
    const f = new THREE.Vector3(-C.x, 0, -C.z);
    if (f.lengthSq() < 0.25) { cam.getWorldDirection(f); f.y = 0; }
    const D = Math.max(f.length(), 1);
    f.normalize();
    const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0));
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect;
    this.cam = { C, f, r, D, tanH };
    const clear = e.clearRadius;
    const allowed = (x, z) => {
      const dx = x - C.x, dz = z - C.z;
      const a = dx * f.x + dz * f.z, s = dx * r.x + dz * r.z;
      if (Math.hypot(x, z) < clear) return false;                                  // 人が立つ場所
      for (const ft of feet) if (Math.hypot(x - ft[0], z - ft[1]) < clear) return false;
      if (a < D + 0.6 && Math.abs(s) < tanH * Math.max(a, 0) * 1.15 + 1.5) return false;   // 人より手前で画面に映る場所
      return a > -3;
    };
    const place = (maxA) => {
      for (let k = 0; k < 200; k++) {
        const a = D * 0.3 + rng() * (maxA - D * 0.3);
        const s = (rng() * 2 - 1) * (tanH * a * 1.3 + 4);
        const x = C.x + f.x * a + r.x * s, z = C.z + f.z * a + r.z * s;
        if (allowed(x, z)) return [x, z];
      }
      return null;
    };

    for (const o of [...this.dynamic.children]) {
      this.dynamic.remove(o);
      o.geometry?.dispose();
      o.material?.dispose();
    }

    // 岩
    const rockMat = new THREE.MeshStandardMaterial({ color: e.rockColor, roughness: 0.95, metalness: 0, vertexColors: true });
    for (let i = 0; i < e.rocks; i++) {
      const at = place(D + 35);
      if (!at) continue;
      const m = new THREE.Mesh(rockGeometry(rng), rockMat);
      const s = 0.25 + Math.pow(rng(), 2.2) * 1.6;
      m.scale.set(s * (0.8 + rng() * 0.8), s * (0.45 + rng() * 0.4), s * (0.8 + rng() * 0.8));
      m.rotation.set((rng() - 0.5) * 0.4, rng() * 6.28, (rng() - 0.5) * 0.4);
      m.position.set(at[0], -s * 0.15, at[1]);
      this.dynamic.add(m);
    }

    // 海藻（株ごとに数本の葉）
    const blades = [];
    for (let i = 0; i < e.plants; i++) {
      const at = place(D + 25);
      if (!at) continue;
      const hue = rng();
      const base = hue < 0.6 ? new THREE.Color().setHSL(0.24 + rng() * 0.08, 0.45, 0.28)
        : hue < 0.85 ? new THREE.Color().setHSL(0.13 + rng() * 0.04, 0.5, 0.3) : new THREE.Color().setHSL(0.98, 0.45, 0.35);
      const n = 5 + Math.floor(rng() * 9);
      const h0 = 0.4 + rng() * 1.2;
      for (let k = 0; k < n; k++) {
        blades.push({
          x: at[0] + (rng() - 0.5) * 0.5, z: at[1] + (rng() - 0.5) * 0.5,
          h: h0 * (0.6 + rng() * 0.6), w: 0.04 + rng() * 0.06, rot: rng() * 6.28, lean: (rng() - 0.5) * 0.4,
          color: base.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.08), phase: rng() * 6.28,
        });
      }
    }
    if (blades.length) {
      const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.75 });
      const timeU = this.timeU;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = timeU;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aPhase;\nattribute float aHeight;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float bend = position.y * position.y;
            transformed.z += sin(uTime * 1.2 + aPhase + position.y * 2.5) * bend * 0.22 * aHeight;
            transformed.x += sin(uTime * 0.9 + aPhase * 1.7) * bend * 0.08 * aHeight / 0.06;`);
      };
      mat.customProgramCacheKey = () => 'env-blade';
      const im = new THREE.InstancedMesh(bladeGeometry(), mat, blades.length);
      const phase = new Float32Array(blades.length), height = new Float32Array(blades.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler();
      blades.forEach((b, i) => {
        q.setFromEuler(e3.set(b.lean, b.rot, 0, 'YXZ'));
        m.compose(new THREE.Vector3(b.x, 0, b.z), q, new THREE.Vector3(b.w, b.h, 1));
        im.setMatrixAt(i, m);
        im.setColorAt(i, b.color);
        phase[i] = b.phase;
        height[i] = b.h;
      });
      im.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
      im.geometry.setAttribute('aHeight', new THREE.InstancedBufferAttribute(height, 1));
      im.frustumCulled = false;
      this.dynamic.add(im);
    }

    // 上から差す光の筋（カメラの方を向いた細長い板）
    if (e.rays > 0) {
      const mat = rayMaterial();
      mat.uniforms.uColor.value.copy(top).lerp(new THREE.Color(1, 1, 1), 0.35);
      mat.uniforms.uStrength.value = e.rays;
      mat.uniforms.uVis.value = e.water.visibility;
      for (let i = 0; i < 14; i++) {
        const a = D + 2 + rng() * 28;
        const s = (rng() * 2 - 1) * (tanH * a * 1.2 + 2);
        const w = 0.6 + rng() * 2.2, h = 22;
        const g = new THREE.PlaneGeometry(w, h);
        g.translate(0, h / 2, 0);
        g.setAttribute('aPhase', new THREE.Float32BufferAttribute(new Array(4).fill(rng() * 10), 1));
        const ray = new THREE.Mesh(g, mat);
        ray.position.set(C.x + f.x * a + r.x * s, -1, C.z + f.z * a + r.z * s);
        ray.lookAt(C.x, -1, C.z);
        ray.rotateZ(0.25 + (rng() - 0.5) * 0.12);     // 太陽の方へ傾ける
        this.dynamic.add(ray);
      }
    }

    // 漂う粒
    if (this.snow) { this.snowScene.remove(this.snow); this.snow.geometry.dispose(); this.snow.material.dispose(); this.snow = null; }
    if (e.particles > 0) {
      const n = Math.round(e.particles);
      const pos = new Float32Array(n * 3), seed = new Float32Array(n);
      const far = D + 25;
      for (let i = 0; i < n; i++) {
        const a = 0.4 + Math.cbrt(rng()) * far;                    // 画面に映る範囲に均一に
        const s = (rng() * 2 - 1) * (tanH * a * 1.15 + 0.3);
        pos[i * 3] = C.x + f.x * a + r.x * s;
        pos[i * 3 + 1] = rng() * 6;
        pos[i * 3 + 2] = C.z + f.z * a + r.z * s;
        seed[i] = rng();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      this.snow = new THREE.Points(g, snowMaterial());
      this.snow.frustumCulled = false;
      this.snow.material.uniforms.uVis.value = e.water.visibility;
      this.snowScene.add(this.snow);
    }

    // 人に重ねる光の面（人の位置を通り、カメラを向く）
    this.lightPlane.position.set(0, 0, 0);
    this.lightPlane.lookAt(C.x, 0, C.z);
    this.lightPlane.material.uniforms.uRight.value.copy(r);
  }

  // 時間（秒）を進める
  setTime(t) {
    this.timeU.value = t;
    this.sand.material.uniforms.uTime.value = t;
    this.lightPlane.material.uniforms.uTime.value = t;
    if (this.snow) this.snow.material.uniforms.uTime.value = t;
    for (const o of this.dynamic.children) if (o.material?.uniforms?.uTime) o.material.uniforms.uTime.value = t;
  }

  // 漂う粒の設定: カメラからの距離 minD〜maxD の粒だけ描く。dof = { k, focus }（ボケの強さ）
  setSnow(camera, canvasWidth, minD, maxD, dof) {
    if (!this.snow) return false;
    const u = this.snow.material.uniforms;
    u.uFocalPx.value = (canvasWidth / 2) / (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect);
    u.uCocK.value = dof ? dof.k : 0;
    u.uFocus.value = dof ? dof.focus : 1;
    u.uMinD.value = minD;
    u.uMaxD.value = maxD;
    return true;
  }
}
