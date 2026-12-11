// 魚の大群の設定。ここを書き換えるか、ブラウザの画面で調整して「設定を保存」した JSON を使う。
// 座標は three.js 流（Y が上、単位はメートル）。床は y=0。
// 原点 (0, 0, 0) は、トラッキング合成ツールが自動で決めた「画面の中央やや下に映る床の点」。
// +X が（真ん中のフレームで見て）画面の右、-Z が画面の奥。

export const CONFIG = {
  seed: 1,                 // 乱数の種。変えると群れの並びが変わる
  count: 500,              // 魚の数

  // 使う魚の ID（null なら setup.py でダウンロードした全種類）。ID は kit/available.json か README を参照
  species: null,
  // 小さい魚ほど数を多くする強さ（0 = どの種類も同じ数、1 = 大きさに反比例）
  smallFishMore: 0.6,

  // 大きさ: 実物の大きさ（数 cm〜2 m）を min〜max cm に圧縮する（大小の差は残る）
  size: { minCm: 12, maxCm: 70, scale: 1.0, jitter: 0.12 },

  // 群れの形: 'river'（川のように横切る流れ） / 'vortex'（渦・トルネード）
  //          'flow'（空間を流れる: カメラの横を抜けて奥へ、人の後ろを回って手前へ戻ってくる大きな輪）
  shape: 'flow',
  river: {
    direction: 'right',    // 'right' | 'left' | 'toward'（手前へ） | 'away'（奥へ）
    center: [0, 0, 0],     // 流れが通る位置（床の上の点）
    height: 1.2,           // 流れの中心の高さ (m)
    width: 1.2,            // 流れの太さ（横方向の半径 m）
    thickness: 0.6,        // 流れの太さ（縦方向の半径 m）
    halfLength: 'auto',    // 流れの長さの半分。'auto' = 画面に映る範囲 + 余白（画面外でループさせる）
  },
  vortex: {
    center: [0, 0, 0],     // 渦の中心（床の上の点。人が立つ位置など）
    radius: 1.4,           // 渦の半径 (m)
    ringWidth: 0.5,        // 渦の帯の太さ (m)
    heightMin: 0.4,        // 渦の下端 (m)
    heightMax: 2.4,        // 渦の上端 (m)
    clockwise: false,      // 上から見て時計回り
  },

  flow: {
    center: [0, 0, 0],     // 人が立つ位置（輪はここの後ろを回り込む）
    approachFrom: 'right', // 手前に向かってくる側（'right' | 'left'）。反対側は奥へ泳いでいく
    nearDistance: 2.5,     // カメラにいちばん近づくところの、カメラからの距離 (m)。小さいほど魚が大きく映る
    nearSide: 0.75,        // そのとき画面のどこを通るか（0 = 真ん中, 1 = 画面の端）
    nearHeight: 0,         // そのときの高さ（カメラの高さから ±m）
    spread: 2.4,           // 人の横を通るときの、中心からの距離 (m)
    depth: 6,              // 人の後ろ、どこまで奥へ行くか (m)
    height: 1.3,           // 人の横を通るときの高さ (m)
    heightFar: 2.0,        // いちばん奥での高さ (m)
    width: 1.0,            // 群れの太さ（人のあたりでの半径 m。カメラの近くは細く、奥は太くなる）
    points: null,          // 自分で道を作るとき: [[x, y, z], ...]（3 点以上。輪になる）。null なら上の値から作る
  },

  speed: 0.8,              // 泳ぐ速さ (m/s)
  // 速さの変化（ビートに合わせるなど）: [[フレーム, 倍率], ...] の間を直線でつなぐ。空なら一定
  speedKeys: [],
  preroll: 4,              // 1 フレーム目より前に何秒ぶん泳がせておくか（群れが整ってから始まる）

  flock: {
    neighborRadius: 0.6,   // 仲間を見る距離 (m)
    separation: 1.6,       // ぶつからない力
    alignment: 0.9,        // 向きをそろえる力
    cohesion: 0.5,         // 集まる力
    sameSpecies: 2.5,      // 同じ種類どうしで固まる強さ（1 = 区別しない）
    path: 1.0,             // 流れ（川・渦）に沿う力
    maxTurnDeg: 110,       // 1 秒に曲がれる角度（小さい魚はもっと速く曲がる）
    maxPitchDeg: 35,       // 上下の傾きの最大
    avoidCamera: 0.7,      // カメラにこれ以上近づかない (m)
    minHeight: 0.15,       // 床からこれ以上は下がらない (m)
  },

  light: {
    // 太陽の向き: azimuth 0 = カメラ側から（順光）, 90 = 右から, 180 = 奥から（逆光）, -90 = 左から
    sun: { azimuth: 35, elevation: 50, intensity: 1.9, color: '#fff7dc' },
    rim: { intensity: 0.7, color: '#bfdcff' },
    hemi: { sky: '#d6ebff', ground: '#565f6a', intensity: 1.1 },
    // 空気の霞み: distance m 先で amount の割合だけ color に溶ける（0 = なし）。色は実写の遠景（空や遠くの芝）に合わせる
    haze: { amount: 0.2, distance: 20, color: '#c8d2d8' },
  },
  shadow: { enabled: false, opacity: 0.3, mapSize: 2048 },

  // 三脚で固定したカット用のカメラ（トラッキングしない）。enabled: true でカメラ JSON の代わりに使う
  fixedCamera: {
    enabled: false,
    width: 1920, height: 1080, fps: 24, seconds: 5,   // 実写を読み込むと自動で合わせる
    camHeight: 1.3,       // カメラの高さ (m)
    tiltDeg: 4,           // 下向きの角度 (°)
    focal35: 35,          // 焦点距離（35mm 換算 mm）
    distance: 8,          // カメラから人（原点）までの距離 (m)
    panDeg: 0,            // 左右の向き (°)
  },

  // 手前と奥に分けて書き出す（人のまわりを回る魚を、人の後ろでは隠すため）
  // 奥の PNG は人の切り抜きで隠してから、実写 → 奥 → 人 → 手前 の順に重ねる
  layers: {
    split: false,
    distance: 0,          // 分け目の距離 (m)。0 = カメラから原点（人の位置）まで
  },

  // 背景と地面を差し替える（海の中にする）。実写の人を切り抜いて、この背景の上に重ねる
  environment: {
    enabled: false,
    preset: 'shallow',     // 'shallow'（明るい浅瀬） | 'deep'（深い海） | 'sunset'（夕方の海）。画面で選ぶと下の色が入る
    seed: 1,               // 岩や海藻の並び
    water: { top: '#a6eef2', bottom: '#14708a', visibility: 45 },   // 水の色（上・下）と、見通せる距離 (m)
    sand: { color: '#e6d6ab', ripples: 1 },                         // 砂の色と、波もようの強さ
    rockColor: '#8c8478',
    caustics: 0.8,         // 地面と人に映るゆらめく光
    rays: 0.55,            // 上から差す光の筋
    rocks: 16,             // 岩の数
    plants: 30,            // 海藻の株の数
    particles: 2500,       // 漂う粒（マリンスノー）
    clearRadius: 2.5,      // 人のまわり何 m には物を置かないか
    feet: [[-1.5, 0], [0, 0], [1.5, 0]],   // 人の立ち位置 [x, z]（m）。足元に影を落とす
    footShadow: 0.6,       // 足元の影の濃さ
  },

  // 変身: 魚が惑星・骨・仮面・Forma の立体に変わる。keys: [[フレーム, 形], ...]（形: 'fish' | 'planet' | 'bone' | 'mask' | 'forma' | 'mix'）
  //   'mix' は魚ごとにばらばら（mix に並べた形から選ぶ）。最初のキーより前は魚
  morph: {
    keys: [],              // 例: [[24, 'planet'], [60, 'fish'], [96, 'mix']]
    mix: ['fish', 'planet'],   // 'mix' で混ぜる形（'bone' 骨・'mask' 仮面・'forma' Forma の立体も入れられる。同じ形を 2 回書くと多めに出る）
    sweep: 'left',         // 切り替わりが進む向き: 'none' | 'left' | 'right' | 'up' | 'down' | 'near' | 'far' | 'random'
    sweepFrames: 12,       // 切り替わりが全体に広がるまでのフレーム数
    flicker: 6,            // 切り替わる前に、形がコマごとにバラバラに入れ替わるフレーム数（コマ送りの変身）
    hold: 2,               // 形の入れ替わりを何コマごとにするか（2 = 2 コマ打ち）
  },

  // トランジション: 画面いっぱいに物が飛んできて、frame で画面が埋まる（ここでカットを切り替える）
  transition: {
    enabled: false,
    frame: 48,             // 画面がいちばん埋まるフレーム
    spread: 10,            // 物が来るタイミングのばらつき（フレーム）
    form: 'mix',           // 'fish' | 'planet' | 'bone' | 'mask' | 'forma' | 'mix'
    mix: ['planet', 'planet', 'fish'],   // form: 'mix' のときに飛んでくる物（惑星を多めに）
    count: 90,             // 物の数
    size: 1.0,             // 大きさ（大きいほど隙間なく埋まる）
    speed: 7,              // 飛んでくる速さ (m/s)
  },

  render: {
    softFins: true,        // ひれを半透明に（false で軽くなる）
    motionBlur: 5,         // 書き出し時のモーションブラーのサンプル数（0 = なし）
    shutter: 0.5,          // シャッター開角（0.5 = 180°。実写に合わせる）
    previewScale: 0.5,     // プレビューの解像度倍率（書き出しは常に 100%）
    step: 1,               // コマ打ち（2 = 2 コマ打ち、3 = 3 コマ打ち。ストップモーションっぽくなる。カメラは毎フレーム）
    // ピントのボケ（被写界深度）。カメラのすぐ近くを通る魚は、実写のカメラでもボケて映る
    dof: {
      enabled: true,
      fNumber: 5.6,        // F 値（35mm 換算。小さいほどボケる）
      focus: 0,            // ピントの距離 (m)。0 = 人（原点）の位置
    },
  },
};
