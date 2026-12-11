import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Limiter } from "../src/limiter.js";
import { Collection, KeyValue } from "../src/store.js";

const dirs: string[] = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });
const tempDir = async () => { const d = await mkdtemp(path.join(tmpdir(), "rs-")); dirs.push(d); return d; };

type Row = { id: string; userId: string; n: number };

test("ファイルに保存して、作り直しても読める", async () => {
  const file = path.join(await tempDir(), "sub", "rows.json");
  const a = new Collection<Row>(file);
  await a.insert({ id: "1", userId: "u", n: 1 });
  await a.insert({ id: "2", userId: "u", n: 2 });
  await a.update("u", "1", (r) => ({ ...r, n: 10 }));
  const b = new Collection<Row>(file);
  assert.deepEqual((await b.list("u")).map((r) => [r.id, r.n]), [["2", 2], ["1", 10]]);
  assert.ok(JSON.parse(await readFile(file, "utf8")));
});

test("ユーザーごとに分かれ、上限を超えたら古いものから消える", async () => {
  const c = new Collection<Row>(null, 2);
  for (let i = 1; i <= 3; i++) await c.insert({ id: `a${i}`, userId: "a", n: i });
  await c.insert({ id: "b1", userId: "b", n: 1 });
  assert.deepEqual((await c.list("a")).map((r) => r.id), ["a3", "a2"]);
  assert.deepEqual((await c.list("b")).map((r) => r.id), ["b1"]);
  assert.equal(await c.get("b", "a3"), undefined, "他人の行は取れない");
  assert.equal(await c.update("b", "a3", (r) => r), undefined);
  assert.equal(await c.remove("b", "a3"), false);
  assert.equal(await c.remove("a", "a3"), true);
});

test("同時に書いてもファイルが壊れない", async () => {
  const file = path.join(await tempDir(), "kv.json");
  const kv = new KeyValue<number>(file);
  await Promise.all(Array.from({ length: 20 }, (_, i) => kv.set(`k${i}`, i)));
  const again = new KeyValue<number>(file);
  assert.equal(await again.get("k19"), 19);
  assert.equal(await again.get("toString"), undefined, "プロトタイプのキーは拾わない");
  await again.delete("k19");
  assert.equal(await again.get("k19"), undefined);
});

test("Limiter は同時実行数を守る", async () => {
  const lim = new Limiter(2);
  let running = 0;
  let peak = 0;
  const order: number[] = [];
  const task = (i: number) => lim.run(async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    order.push(i);
    running--;
    return i;
  });
  const results = await Promise.all([1, 2, 3, 4, 5].map(task));
  assert.deepEqual(results, [1, 2, 3, 4, 5]);
  assert.equal(peak, 2);
  assert.equal(lim.running, 0);
  assert.equal(lim.queued, 0);
});

test("Limiter: 失敗しても枠は空く", async () => {
  const lim = new Limiter(1);
  await assert.rejects(lim.run(async () => { throw new Error("x"); }));
  assert.equal(await lim.run(async () => 7), 7);
});
