import assert from "node:assert/strict";
import { test } from "node:test";
import { appraise, type AppraiseDeps } from "../src/appraise.js";
import { AppraisalError } from "../src/claude.js";
import type { ProgressEvent } from "../src/types.js";
import { market, rec } from "./fixtures.js";

const img = { data: "", mediaType: "image/jpeg" as const, width: 1, height: 1 };
const deps = (o: Partial<AppraiseDeps> = {}): Partial<AppraiseDeps> => ({
  prepare: async () => img,
  thumbnail: async () => "data:image/jpeg;base64,xx",
  recognize: async () => rec(),
  discogs: async () => null,
  research: async () => ({ report: market(), searches: 3 }),
  ...o,
});

test("読み取り → 調査 → 判定の順に進捗が出る", async () => {
  const events: ProgressEvent["stage"][] = [];
  const a = await appraise(Buffer.from("x"), (e) => events.push(e.stage), deps());
  assert.deepEqual(events, ["recognizing", "recognized", "researching", "done"]);
  assert.equal(a.market?.typical, 5200);
  assert.equal(a.verdict.level, "steal");
  assert.equal(a.thumbnail, "data:image/jpeg;base64,xx");
});

test("レコードが無ければ調査しない", async () => {
  let researched = false;
  const a = await appraise(Buffer.from("x"), undefined, deps({
    recognize: async () => rec({ found: false }),
    research: async () => { researched = true; return { report: market(), searches: 0 }; },
  }));
  assert.equal(researched, false);
  assert.equal(a.market, null);
  assert.match(a.verdict.note, /見つかりません/);
});

test("相場調査が失敗しても読み取り結果は返す", async () => {
  const a = await appraise(Buffer.from("x"), undefined, deps({
    research: async () => { throw new AppraisalError("x", "相場をまとめられませんでした"); },
  }));
  assert.equal(a.market, null);
  assert.equal(a.error, "相場をまとめられませんでした");
  assert.equal(a.recognition.title, "Solid State Survivor");
});

test("Discogs の失敗は無視して続ける", async () => {
  let gotDiscogs: unknown = "unset";
  await appraise(Buffer.from("x"), undefined, deps({
    discogs: async () => { throw new Error("HTTP 500"); },
    research: async (_r, d) => { gotDiscogs = d; return { report: market(), searches: 1 }; },
  }));
  assert.equal(gotDiscogs, null);
});

test("読み取りの失敗は例外", async () => {
  await assert.rejects(
    appraise(Buffer.from("x"), undefined, deps({ recognize: async () => { throw new Error("boom"); } })),
    /boom/,
  );
});
