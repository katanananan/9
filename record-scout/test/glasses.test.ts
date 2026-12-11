import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppSession } from "@mentra/sdk";
import { GlassesOutput, matchesTrigger } from "../src/glasses.js";

test("きっかけ語の判定", () => {
  const triggers = ["査定", "いくら", "相場"];
  assert.ok(matchesTrigger("これ いくら？", triggers));
  assert.ok(matchesTrigger("査定して", triggers));
  assert.ok(!matchesTrigger("こんにちは", triggers));
});

function fakeSession(caps: { hasDisplay: boolean; hasSpeaker: boolean; hasCamera: boolean } | null) {
  const shown: string[] = [];
  const spoken: string[] = [];
  let release: () => void = () => {};
  const session = {
    capabilities: caps,
    layouts: { showTextWall: (t: string) => shown.push(t) },
    audio: {
      speak: (t: string) => {
        spoken.push(t);
        return new Promise<void>((r) => { release = r; });
      },
    },
    logger: { warn: () => {} },
  } as unknown as AppSession;
  return { session, shown, spoken, finishSpeaking: () => release() };
}

test("画面のあるグラスは表示のみ（既定）", () => {
  const f = fakeSession({ hasDisplay: true, hasSpeaker: true, hasCamera: true });
  new GlassesOutput(f.session).present("表示", "読み上げ");
  assert.deepEqual(f.shown, ["表示"]);
  assert.deepEqual(f.spoken, []);
});

test("画面のないグラス（Mentra Live など）は読み上げ、その間と直後はマイクを無視", async () => {
  const f = fakeSession({ hasDisplay: false, hasSpeaker: true, hasCamera: true });
  const out = new GlassesOutput(f.session);
  const p = out.say("相場はおよそ5200円");
  assert.deepEqual(f.spoken, ["相場はおよそ5200円"]);
  assert.equal(out.micMuted, true);
  f.finishSpeaking();
  await p;
  assert.equal(out.micMuted, true, "読み上げ直後もしばらく無視");
  assert.deepEqual(f.shown, []);
});

test("capabilities が未着なら画面ありとして扱う", () => {
  const f = fakeSession(null);
  const out = new GlassesOutput(f.session);
  out.present("表示", "読み上げ");
  assert.deepEqual(f.shown, ["表示"]);
  assert.equal(out.hasCamera, true);
});
