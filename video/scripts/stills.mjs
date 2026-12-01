// 指定フレームの静止画をまとめて書き出す（絵コンテ・確認用）
// usage: node scripts/stills.mjs <outDir> <frame> [frame...]
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import path from 'node:path';
import fs from 'node:fs';

const [outDir, ...frames] = process.argv.slice(2);
fs.mkdirSync(outDir, {recursive: true});
const serveUrl = await bundle({entryPoint: path.resolve('src/index.ts')});
const browserExecutable = process.env.REMOTION_BROWSER || null;
const chromiumOptions = {gl: 'swangle'};
const composition = await selectComposition({serveUrl, id: process.env.COMP || 'SayRemake', browserExecutable, chromiumOptions});
for (const f of frames.map(Number)) {
  const out = path.join(outDir, `f${String(f).padStart(3, '0')}.png`);
  await renderStill({composition, serveUrl, frame: f, output: out, browserExecutable, chromiumOptions, scale: Number(process.env.SCALE || 0.5)});
  console.log('wrote', out);
}
