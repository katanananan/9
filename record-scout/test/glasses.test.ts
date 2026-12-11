import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppSession } from "@mentra/sdk";
import type { AppraiseDeps } from "../src/appraise.js";
import { config } from "../src/config.js";
import { DigSession, GlassesOutput, matchesTrigger, parseVoiceCommand } from "../src/glasses.js";
import { Services } from "../src/services.js";
import type { Recognition } from "../src/types.js";
import { market, rec } from "./fixtures.js";

test("きっかけ語の判定", () => {
  const triggers = ["査定", "いくら", "相場"];
  assert.ok(matchesTrigger("これ いくら？", triggers));
  assert.ok(matchesTrigger("査定して", triggers));
  assert.ok(!matchesTrigger("こんにちは", triggers));
});

test("音声コマンド", () => {
  assert.equal(parseVoiceCommand("ディグ開始"), "dig-start");
  assert.equal(parseVoiceCommand("ストップ"), "dig-stop");
  assert.equal(parseVoiceCommand("これ買った"), "bought");
  assert.equal(parseVoiceCommand("もう一回"), "repeat");
  assert.equal(parseVoiceCommand("これいくら"), "scan");
  assert.equal(parseVoiceCommand("いい天気"), null);
});

type Caps = { hasDisplay: boolean; hasSpeaker: boolean; hasCamera: boolean } | null;

function fakeSession(caps: Caps, opts: { photo?: () => Promise<{ buffer: Buffer }> } = {}) {
  const shown: string[] = [];
  const spoken: string[] = [];
  let release: () => void = () => {};
  const noop = () => {};
  const session = {
    capabilities: caps,
    layouts: { showTextWall: (t: string) => shown.push(t) },
    audio: {
      speak: (t: string) => {
        spoken.push(t);
        return new Promise<void>((r) => { release = r; });
      },
    },
    camera: { requestPhoto: opts.photo ?? (async () => ({ buffer: Buffer.from("jpeg") })) },
    logger: { warn: noop, info: noop, error: noop },
  } as unknown as AppSession;
  return { session, shown, spoken, finishSpeaking: () => release() };
}

test("画面のあるグラスは表示のみ（既定）", () => {
  const f = fakeSession({ hasDisplay: true, hasSpeaker: true, hasCamera: true });
  new GlassesOutput(f.session).present("表示", "読み上げ");
  assert.deepEqual(f.shown, ["表示"]);
  assert.deepEqual(f.spoken, []);
});

test("「買い」の知らせは画面のあるグラスでも声で", () => {
  const f = fakeSession({ hasDisplay: true, hasSpeaker: true, hasCamera: true });
  new GlassesOutput(f.session).present("表示", "買いです", { important: true });
  assert.deepEqual(f.spoken, ["買いです"]);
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

// ── ディグ ──

const DISPLAY: Caps = { hasDisplay: true, hasSpeaker: true, hasCamera: true };

function dig(recognize: () => Promise<Recognition>, caps: Caps = DISPLAY, research?: AppraiseDeps["research"]) {
  let researched = 0;
  const services = new Services(null, {
    appraise: {
      prepare: async () => ({ data: "", mediaType: "image/jpeg", width: 1, height: 1 }),
      thumbnail: async () => "",
      recognize,
      discogs: async () => null,
      research: research ?? (async () => { researched++; return { report: market({ typical: 6000 }), searches: 1 }; }),
    },
  });
  const f = fakeSession(caps);
  const d = new DigSession(f.session, "u1", services, new GlassesOutput(f.session));
  return { d, f, services, researched: () => researched };
}

test("1 枚査定: 撮影中 → 速報 → 結果。「買い」は声でも知らせる", async () => {
  const { d, f } = dig(async () => rec({ shop_price: 2000, quick_estimate: 5000 }));
  await d.scan();
  assert.equal(f.shown.length, 3, f.shown.join("\n---\n"));
  assert.match(f.shown[0], /^#1 /);
  assert.match(f.shown[1], /速報: 買い候補？/);
  assert.match(f.shown[2], /^#1 買い ◎ \+¥3,250/);
  assert.match(f.spoken.at(-1) ?? "", /^買いです！/);
});

test("「買った」で直近の「買い」の盤を在庫に入れる", async () => {
  const { d, f, services } = dig(async () => rec({ shop_price: 2000, quick_estimate: 5000 }));
  await d.scan();
  await d.markBought();
  const stock = await services.inventory.list("u1", "stock");
  assert.equal(stock.length, 1);
  assert.equal(stock[0].purchasePrice, 2000);
  assert.match(f.shown.at(-1) ?? "", /仕入れ/);
  await d.markBought();
  assert.equal((await services.inventory.list("u1")).length, 1, "二重登録しない");
});

test("スキャンが無いときの「買った」", async () => {
  const { d, f } = dig(async () => rec());
  await d.markBought();
  assert.match(f.shown.at(-1) ?? "", /直近のスキャンがありません/);
});

test("連続スキャンでは同じ盤を何度も調べない", async () => {
  const { d, services, researched } = dig(async () => rec({ shop_price: 2000, quick_estimate: 5000 }));
  await d.scan(true);
  await d.scan(true);
  assert.equal(researched(), 1);
  assert.equal((await services.listScans("u1")).length, 1);
});

test("連続スキャンではレコードが写っていなくても黙っている", async () => {
  const { d, f } = dig(async () => rec({ found: false }));
  await d.scan(true);
  assert.deepEqual(f.shown, []);
  await d.scan(false);
  assert.match(f.shown.at(-1) ?? "", /見つかりません/);
});

test("見込みの無い盤は Web で調べず速報で判定", async () => {
  const { d, f, researched } = dig(async () => rec({ shop_price: 9000, quick_estimate: 3000 }));
  await d.scan();
  assert.equal(researched(), 0);
  assert.match(f.shown[1], /速報: 見送り？/);
  assert.doesNotMatch(f.shown[1], /調査中/);
  assert.match(f.shown.at(-1) ?? "", /速報で判定/);
});

test("カメラの無いグラスでは案内だけ", async () => {
  const { d, f } = dig(async () => rec(), { hasDisplay: true, hasSpeaker: false, hasCamera: false });
  await d.scan();
  assert.match(f.shown.at(-1) ?? "", /カメラ/);
});

test("古い盤の結果は、新しい盤の表示を上書きしない（「買い」以外）", async () => {
  let n = 0;
  let releaseFirst: () => void = () => {};
  const gate = new Promise<void>((r) => { releaseFirst = r; });
  const { d, f } = dig(
    async () => (++n === 1 ? rec({ title: "First", catalog_number: "AAA-1", shop_price: 5000 }) : rec({ title: "Second", catalog_number: "BBB-2", shop_price: 5000 })),
    DISPLAY,
    async (r) => {
      if (r.title === "First") await gate;
      return { report: market({ typical: 5500 }), searches: 1 };
    },
  );
  const first = d.scan();
  await new Promise((r) => setTimeout(r, 10));
  await d.scan();
  const shownBefore = f.shown.length;
  releaseFirst();
  await first;
  assert.equal(f.shown.length, shownBefore, f.shown.slice(shownBefore).join("\n"));
  assert.match(f.shown.at(-1) ?? "", /Second/);
});

test("連続スキャンの開始と停止", () => {
  const { d, f } = dig(async () => rec());
  d.startDig();
  assert.equal(d.digging, true);
  d.stopDig();
  assert.equal(d.digging, false);
  assert.match(f.shown[0], /連続スキャン開始/);
  assert.match(f.shown[1], /0/);
  assert.ok(config.digIntervalMs >= 1000);
});
