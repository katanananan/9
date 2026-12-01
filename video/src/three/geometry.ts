import * as THREE from 'three';

/**
 * ラウンドブリリアントカット（簡略57面相当）のジオメトリ。
 * ガードル半径 1、テーブル上面 y≈0.35、キューレット y=-0.86。
 */
export function makeBrilliantGeometry(): THREE.BufferGeometry {
  const tri: number[][] = [];
  const P = (r: number, y: number, a: number) => [r * Math.cos(a), y, r * Math.sin(a)];
  const step8 = (Math.PI * 2) / 8;
  const step16 = (Math.PI * 2) / 16;
  const yTable = 0.35;
  const T = Array.from({length: 8}, (_, k) => P(0.57, yTable, k * step8));
  const S = Array.from({length: 8}, (_, k) => P(0.8, 0.22, k * step8 + step8 / 2));
  const G = Array.from({length: 16}, (_, j) => P(1.0, 0.025, j * step16));
  const g = Array.from({length: 16}, (_, j) => P(1.0, -0.025, j * step16));
  const M = Array.from({length: 8}, (_, k) => P(0.52, -0.46, k * step8));
  const top = [0, yTable, 0];
  const culet = [0, -0.86, 0];
  for (let k = 0; k < 8; k++) {
    const k1 = (k + 1) % 8;
    const km = (k + 7) % 8;
    tri.push([...top, ...T[k], ...T[k1]]); // table
    tri.push([...T[k], ...S[k], ...T[k1]]); // star
    tri.push([...T[k], ...S[km], ...G[2 * k]]); // kite (bezel) facet
    tri.push([...T[k], ...G[2 * k], ...S[k]]);
    tri.push([...S[k], ...G[2 * k], ...G[2 * k + 1]]); // upper girdle
    tri.push([...S[k], ...G[2 * k + 1], ...G[(2 * k + 2) % 16]]);
    // pavilion
    const a0 = g[2 * k];
    const a1 = g[2 * k + 1];
    const a2 = g[(2 * k + 2) % 16];
    tri.push([...a0, ...a1, ...M[k]]);
    tri.push([...a1, ...M[k1], ...M[k]]);
    tri.push([...a1, ...a2, ...M[k1]]);
    tri.push([...M[k], ...M[k1], ...culet]);
  }
  // girdle band
  for (let j = 0; j < 16; j++) {
    const j1 = (j + 1) % 16;
    tri.push([...G[j], ...g[j], ...G[j1]]);
    tri.push([...G[j1], ...g[j], ...g[j1]]);
  }
  // 外向き法線になるよう巻き順を揃える
  const pos: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const cen = new THREE.Vector3();
  for (const t of tri) {
    a.set(t[0], t[1], t[2]);
    b.set(t[3], t[4], t[5]);
    c.set(t[6], t[7], t[8]);
    n.subVectors(b, a).cross(c.clone().sub(a));
    cen.copy(a).add(b).add(c).divideScalar(3);
    cen.y -= -0.15; // 重心を少し下げた点から外向き判定
    if (n.dot(cen) < 0) pos.push(...t.slice(0, 3), ...t.slice(6, 9), ...t.slice(3, 6));
    else pos.push(...t);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals(); // 非インデックスなので面法線＝ファセット表現
  return geo;
}

/** 断面を楕円にしたリング（指輪の腕）。axis=Z、中心線半径 R。arc で部分生成。 */
export function makeBandGeometry(
  R: number,
  radial: number, // 半径方向の厚み/2
  axial: number, // 幅/2
  arc = Math.PI * 2,
  segments = 220,
): THREE.BufferGeometry {
  const prof = 28;
  const segs = Math.max(8, Math.round(segments * (arc / (Math.PI * 2))));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const start = Math.PI / 2 - arc / 2; // 上（宝石側）を中心に左右へ伸びる
  for (let i = 0; i <= segs; i++) {
    const th = start + (arc * i) / segs;
    const cx = Math.cos(th);
    const cy = Math.sin(th);
    // 上部（石座側）ほど少し太く、下部は細く（テーパー）
    const taper = 0.82 + 0.18 * Math.max(0, Math.sin(th));
    for (let j = 0; j <= prof; j++) {
      const ph = (j / prof) * Math.PI * 2;
      // コンフォートフィット：外側は丸く、内側はやや平ら
      const rr = radial * taper * (Math.cos(ph) < 0 ? 0.75 : 1);
      const dr = rr * Math.cos(ph);
      const dz = axial * taper * Math.sin(ph);
      positions.push((R + dr) * cx, (R + dr) * cy, dz);
      uvs.push(i / segs, j / prof);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < prof; j++) {
      const a = i * (prof + 1) + j;
      const b = (i + 1) * (prof + 1) + j;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 立て爪の爪（6本）。宝石中心 (0,0,0) 基準、ガードル半径 gr。 */
export function makeProngGeometries(gr: number, baseY: number, count = 6): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + Math.PI / count;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    // 根元は細くまとまり、ガードルへ向かってチューリップ状に開き、先端はクラウンに掛かる
    const pts = [
      new THREE.Vector3(0, baseY, 0).addScaledVector(dir, gr * 0.28),
      new THREE.Vector3(0, baseY * 0.62, 0).addScaledVector(dir, gr * 0.5),
      new THREE.Vector3(0, baseY * 0.28, 0).addScaledVector(dir, gr * 0.8),
      new THREE.Vector3(0, -gr * 0.02, 0).addScaledVector(dir, gr * 1.05),
      new THREE.Vector3(0, gr * 0.2, 0).addScaledVector(dir, gr * 0.93),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    out.push(new THREE.TubeGeometry(curve, 48, gr * 0.085, 12, false));
  }
  return out;
}

/** 覆輪（ベゼル）の石座。Y軸回りの回転体。 */
export function makeBezelGeometry(gr: number): THREE.BufferGeometry {
  const t = gr * 0.11;
  const pts = [
    new THREE.Vector2(gr * 0.45, -gr * 0.95),
    new THREE.Vector2(gr * 0.62, -gr * 0.9),
    new THREE.Vector2(gr * 0.98, -gr * 0.25),
    new THREE.Vector2(gr * 1.0 + t * 0.2, gr * 0.12),
    new THREE.Vector2(gr * 0.97, gr * 0.17),
    new THREE.Vector2(gr * 0.985 + t * 0.6, gr * 0.21),
    new THREE.Vector2(gr * 1.0 + t * 1.05, gr * 0.18),
    new THREE.Vector2(gr * 1.0 + t * 1.15, gr * 0.05),
    new THREE.Vector2(gr * 1.0 + t * 1.05, -gr * 0.3),
    new THREE.Vector2(gr * 0.72, -gr * 1.02),
    new THREE.Vector2(gr * 0.45, -gr * 0.95),
  ];
  const geo = new THREE.LatheGeometry(pts, 96);
  geo.computeVertexNormals();
  return geo;
}

/** 刻印テクスチャ（内側に Pt900 と日付） */
export function makeEngravingTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 2048;
  cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#4a4540';
  ctx.font = 'italic 64px "Cormorant Garamond", "Times New Roman", serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(cv.width * 0.5, cv.height / 2);
  ctx.scale(-1, 1); // 内面（裏面）から見るため左右反転
  ctx.fillText('1979 . 4 . 8      Pt900', 0, 4);
  ctx.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** ベルベットの微細な起毛感を出すノーマル用ノイズ */
export function makeVelvetTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let s = 1234567;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < size * size; i++) {
    const v = 0.5 + (rnd() - 0.5) * 0.35;
    const w = 0.5 + (rnd() - 0.5) * 0.35;
    data[i * 4] = v * 255;
    data[i * 4 + 1] = w * 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.needsUpdate = true;
  return tex;
}
