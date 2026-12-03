// ブラウザを開かずに PNG 連番を書き出す（大量のフレームや、サーバーでの書き出し向け）。
//
// 準備（初回だけ、swarm フォルダで）:
//   npm install playwright
//   npx playwright install chromium
//
// 使い方:
//   node swarm/render_headless.cjs --camera footage_camera.json --out fish_png
//   node swarm/render_headless.cjs --camera footage_camera.json --out fish_png --settings swarm-settings.json --frames 1-48
//   node swarm/render_headless.cjs --out fish_png --settings swarm-settings.json   # 固定カメラのカット
//
//   --settings  ブラウザの「設定を保存」で作った JSON（なければ config.js のまま）
//   --frames    書き出す範囲（例 1-48）。省略で全部
//   --software  GPU を使わずに描く（GPU のないサーバー用。遅い）
//   --bake      PNG の代わりに、Blender 用の swarm_bake.json と swarm_forms.glb を --out のフォルダに書き出す
//               （swarm/blender_import.py で読み込む）

const fs = require('fs');
const http = require('http');
const path = require('path');

const HERE = __dirname;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary',
  '.webp': 'image/webp', '.png': 'image/png', '.wasm': 'application/wasm' };

function parseArgs(argv) {
  const a = { out: 'fish_png', software: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--software') a.software = true;
    else if (k === '--bake') a.bake = true;
    else if (k.startsWith('--')) a[k.slice(2)] = argv[++i];
  }
  if (!a.camera && !a.settings) {
    console.error('使い方: node swarm/render_headless.cjs --camera camera.json --out fish_png [--settings s.json] [--frames 1-48]\n'
      + '        固定カメラ（設定の fixedCamera.enabled）なら --camera は不要');
    process.exit(2);
  }
  return a;
}

function serve(extra) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = extra[url] ?? path.join(HERE, url === '/' ? 'index.html' : url);
    if (!extra[url] && !path.resolve(file).startsWith(HERE)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    console.error('playwright がありません。swarm フォルダで  npm install playwright && npx playwright install chromium  を実行してください');
    process.exit(1);
  }
  const extra = {};
  if (args.camera) extra['/__camera.json'] = path.resolve(args.camera);
  if (args.settings) extra['/__settings.json'] = path.resolve(args.settings);
  const server = await serve(extra);
  const port = server.address().port;

  const flags = ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
  if (args.software) flags.push('--use-angle=swiftshader');
  const browser = await chromium.launch({ args: flags });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.error('[page]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text()); });

  let q = '?headless';
  if (args.camera) q += '&camera=/__camera.json';
  if (args.settings) q += '&settings=/__settings.json';
  await page.goto(`http://127.0.0.1:${port}/${q}`);
  await page.waitForFunction(() => window.swarmReady && (window.swarmApp.info().fish > 0 || window.swarmApp.error()),
    null, { timeout: 300000 });
  const err = await page.evaluate(() => window.swarmApp.error());
  if (err) throw new Error(err);
  const info = await page.evaluate(() => window.swarmApp.info());
  let [from, to] = [info.start, info.end];
  if (args.frames) [from, to] = args.frames.split('-').map(Number);
  to = to || from;
  console.log(`魚 ${info.fish} 匹, ${info.width}x${info.height}, フレーム ${from}-${to} → ${args.out}/`);

  fs.mkdirSync(args.out, { recursive: true });
  if (args.bake) {
    const { json, glb } = await page.evaluate(([a, b]) => window.swarmApp.bake(a, b), [from, to]);
    fs.writeFileSync(path.join(args.out, 'swarm_bake.json'), json);
    if (glb) fs.writeFileSync(path.join(args.out, 'swarm_forms.glb'), Buffer.from(glb, 'base64'));
    console.log(`完了: ${path.join(args.out, 'swarm_bake.json')}${glb ? ' / swarm_forms.glb' : ''}`);
    await browser.close();
    server.close();
    return;
  }
  const t0 = Date.now();
  for (let f = from; f <= to; f++) {
    const files = await page.evaluate((fr) => window.swarmApp.exportFrame(fr), f);
    for (const [name, b64] of Object.entries(files)) {
      fs.writeFileSync(path.join(args.out, name), Buffer.from(b64, 'base64'));
    }
    const done = f - from + 1;
    const eta = ((Date.now() - t0) / done) * (to - f) / 1000;
    process.stdout.write(`\r${done}/${to - from + 1} フレーム（残り 約 ${Math.ceil(eta)} 秒）   `);
  }
  console.log('\n完了');
  await browser.close();
  server.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
