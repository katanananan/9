import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express from "express";
import { History } from "../src/history.js";
import type { Appraisal, ProgressEvent } from "../src/types.js";
import { judge } from "../src/verdict.js";
import { mountWebRoutes, tokenAuthorizer } from "../src/web/routes.js";
import { market, rec } from "./fixtures.js";

let base = "";
let server: ReturnType<express.Express["listen"]>;
const history = new History(null);

before(async () => {
  const app = express();
  mountWebRoutes(app, {
    history,
    authorize: tokenAuthorizer("secret"),
    appraiseFn: async (photo: Buffer, onProgress: (e: ProgressEvent) => void = () => {}) => {
      assert.ok(photo.length > 0);
      onProgress({ stage: "recognizing" });
      const r = rec();
      onProgress({ stage: "recognized", recognition: r });
      const a: Appraisal = {
        id: "a1", createdAt: new Date().toISOString(), recognition: r, market: market(),
        verdict: judge(r, market()), discogs: null, timings: { recognizeMs: 1, researchMs: 1 },
      };
      onProgress({ stage: "done", appraisal: a });
      return a;
    },
  });
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test("画面が返る", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Record Scout/);
});

test("合言葉がないと 401", async () => {
  assert.equal((await fetch(`${base}/api/history`)).status, 401);
  const res = await fetch(`${base}/api/appraise`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([1]) });
  assert.equal(res.status, 401);
});

test("画像を送ると進捗が NDJSON で届き、履歴に残る", async () => {
  const res = await fetch(`${base}/api/appraise?token=secret`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: new Uint8Array(200_000), // express.json の既定上限(100KB)より大きい
  });
  assert.equal(res.status, 200);
  const stages = (await res.text()).trim().split("\n").map((l) => JSON.parse(l).stage);
  assert.deepEqual(stages, ["recognizing", "recognized", "done"]);

  const hist = await (await fetch(`${base}/api/history`, { headers: { "X-Access-Token": "secret" } })).json();
  assert.equal(hist.items.length, 1);
  assert.equal(hist.items[0].userId, "web");
});

test("空のボディは 400", async () => {
  const res = await fetch(`${base}/api/appraise?token=secret`, { method: "POST", headers: { "Content-Type": "image/jpeg" } });
  assert.equal(res.status, 400);
});
