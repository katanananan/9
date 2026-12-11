import { AppServer, type AppSession } from "@mentra/sdk";
import { describeError } from "./claude.js";
import { config } from "./config.js";
import { worthResearching } from "./deal.js";
import { glassesText, speechText } from "./format.js";
import { Limiter } from "./limiter.js";
import { priceKey } from "./priceCache.js";
import type { ScanEntry, Services } from "./services.js";
import type { Appraisal, ProgressEvent } from "./types.js";

/** 読み上げの直後はマイクが自分の声を拾うので、しばらく音声コマンドを無視する */
const MIC_COOLDOWN_MS = 2500;
/** 連続スキャンで同じ盤を続けて撮ったとみなす時間 */
const DUPLICATE_WINDOW_MS = 60_000;
/** 「買った」で対象にする、直近の「買い」判定の有効時間 */
const BOUGHT_LOOKBACK_MS = 15 * 60_000;

/** 文に査定のきっかけ語が含まれるか（「これいくら？」→ いくら） */
export function matchesTrigger(text: string, triggers: string[]): boolean {
  const t = text.toLowerCase().replace(/\s+/g, "");
  return triggers.some((w) => t.includes(w.replace(/\s+/g, "")));
}

export type VoiceCommand = "dig-stop" | "dig-start" | "bought" | "repeat" | "scan" | null;

/** 音声コマンドの判定（止める系を最優先） */
export function parseVoiceCommand(text: string, c = config): VoiceCommand {
  if (matchesTrigger(text, c.digStopTriggers)) return "dig-stop";
  if (matchesTrigger(text, c.digStartTriggers)) return "dig-start";
  if (matchesTrigger(text, c.boughtTriggers)) return "bought";
  if (matchesTrigger(text, c.repeatTriggers)) return "repeat";
  if (matchesTrigger(text, c.voiceTriggers)) return "scan";
  return null;
}

/** グラスの種類に合わせて、画面表示と読み上げを出し分ける */
export class GlassesOutput {
  private speaking = 0;
  private quietAt = 0;

  constructor(private readonly session: AppSession) {}

  get hasDisplay(): boolean {
    // capabilities が来る前は「画面あり」とみなす
    return this.session.capabilities?.hasDisplay ?? true;
  }

  get hasCamera(): boolean {
    return this.session.capabilities?.hasCamera ?? true;
  }

  private get hasSpeaker(): boolean {
    return this.session.capabilities?.hasSpeaker ?? false;
  }

  /** 通常の読み上げをするか（auto なら画面のないグラスだけ） */
  get speaksAll(): boolean {
    if (config.speak === "never" || !this.hasSpeaker) return false;
    return config.speak === "always" || !this.hasDisplay;
  }

  /** 自分の読み上げ中・直後か（音声コマンドを無視する） */
  get micMuted(): boolean {
    return this.speaking > 0 || Date.now() < this.quietAt;
  }

  show(text: string, durationMs?: number): void {
    if (this.hasDisplay) {
      this.session.layouts.showTextWall(text, durationMs ? { durationMs } : undefined);
    }
  }

  /** important: 画面のあるグラスでも声で知らせる（「買い」の通知） */
  async say(text: string, important = false): Promise<void> {
    const allowed =
      this.speaksAll || (important && config.alertSpeak && config.speak !== "never" && this.hasSpeaker);
    if (!allowed) return;
    this.speaking++;
    try {
      await this.session.audio.speak(text);
    } catch (err) {
      this.session.logger.warn({ err }, "speak failed");
    } finally {
      this.speaking--;
      this.quietAt = Date.now() + MIC_COOLDOWN_MS;
    }
  }

  /** 表示しつつ読み上げる（読み上げの完了は待たない） */
  present(display: string, speech?: string | null, opts: { durationMs?: number; important?: boolean } = {}): void {
    this.show(display, opts.durationMs);
    if (speech) void this.say(speech, opts.important);
  }
}

/** 連続スキャンで、直前と同じ盤だったときに査定を打ち切るための目印 */
class DuplicateScan extends Error {}

/**
 * グラス 1 台分のディグの状態。
 * 撮影は 1 枚ずつ、査定は CONCURRENCY 枚まで同時に進めるので、結果を待たずに次の盤を撮れる。
 * 画面には一番新しい盤の経過を出し、「買い」の盤だけは古い盤でも割り込んで知らせる。
 */
export class DigSession {
  private counter = 0;
  private latest = 0;
  private scanned = 0;
  private buys = 0;
  private digTimer: NodeJS.Timeout | null = null;
  private readonly camera = new Limiter(1);
  private readonly analysis = new Limiter(config.concurrency);
  private readonly recent = new Map<string, number>();
  private lastResult: Appraisal | null = null;

  constructor(
    private readonly session: AppSession,
    private readonly userId: string,
    private readonly services: Services,
    readonly out: GlassesOutput,
  ) {}

  get digging(): boolean {
    return this.digTimer != null;
  }

  /** 1 枚撮って査定する。auto=true は連続スキャン（見つからない・重複は黙って捨てる） */
  async scan(auto = false): Promise<void> {
    if (!this.out.hasCamera) {
      this.out.present(glassesText.noCamera(), speechText.noCamera());
      return;
    }
    const n = ++this.counter;
    this.latest = n;
    if (!auto) this.out.show(glassesText.scanning(n));

    try {
      const photo = await this.camera.run(() =>
        this.session.camera.requestPhoto({ size: config.photoSize }),
      );
      await this.analysis.run(() =>
        this.services.scan(this.userId, photo.buffer, (e) => this.onProgress(n, e, auto)),
      ).then((a) => this.onDone(n, a, auto));
    } catch (err) {
      if (err instanceof DuplicateScan) return;
      this.session.logger.error({ err }, "scan failed");
      if (n === this.latest) {
        const message = describeError(err);
        this.out.present(glassesText.error(message), speechText.error(message), { durationMs: 8000 });
      }
    }
  }

  private onProgress(n: number, e: ProgressEvent, auto: boolean): void {
    if (e.stage !== "quick") return;
    if (auto) {
      const key = priceKey(e.recognition);
      const now = Date.now();
      if (key && now - (this.recent.get(key) ?? 0) < DUPLICATE_WINDOW_MS) {
        // appraise の途中で例外を投げると、相場調査をせずにそこで止まる
        throw new DuplicateScan();
      }
      if (key) this.recent.set(key, now);
    }
    if (n !== this.latest) return;
    const researching = config.researchMode === "all" || worthResearching(e.quick);
    this.out.present(
      glassesText.quick(e.recognition, e.quick, researching, n),
      speechText.quick(e.recognition, e.quick),
    );
  }

  private onDone(n: number, a: Appraisal, auto: boolean): void {
    if (!a.recognition.found) {
      if (!auto && n === this.latest) {
        this.out.present(glassesText.notFound(), speechText.notFound(), { durationMs: 5000 });
      }
      return;
    }
    this.scanned++;
    this.lastResult = a;
    this.session.logger.info(
      { n, record: `${a.recognition.artist} / ${a.recognition.title}`, deal: a.deal.decision, timings: a.timings },
      "scan done",
    );
    if (a.deal.decision === "buy") {
      this.buys++;
      // 「買い」は古い盤でも割り込んで、声でも知らせる
      this.out.present(glassesText.result(a, n), speechText.result(a), { durationMs: 20000, important: true });
    } else if (n === this.latest) {
      this.out.present(glassesText.result(a, n), speechText.result(a));
    }
  }

  startDig(): void {
    if (this.digTimer) return;
    this.scanned = 0;
    this.buys = 0;
    this.out.present(glassesText.digStarted(Math.round(config.digIntervalMs / 1000)), speechText.digStarted(), {
      durationMs: 4000,
    });
    this.digTimer = setInterval(() => {
      // 査定が詰まっているときは撮らない（API を叩きすぎない）
      if (this.analysis.running + this.analysis.queued >= config.concurrency) return;
      if (this.out.micMuted) return;
      void this.scan(true);
    }, config.digIntervalMs);
  }

  stopDig(announce = true): void {
    if (!this.digTimer) return;
    clearInterval(this.digTimer);
    this.digTimer = null;
    if (announce) {
      this.out.present(glassesText.digStopped(this.scanned, this.buys), speechText.digStopped(this.scanned, this.buys), {
        durationMs: 6000,
      });
    }
  }

  /** 「買った」: 直近の「買い」の盤（無ければ直近の盤）を仕入れに登録 */
  async markBought(): Promise<void> {
    const since = Date.now() - BOUGHT_LOOKBACK_MS;
    const recent = (s: ScanEntry) => Date.parse(s.createdAt) >= since;
    const target =
      (await this.services.latestScan(this.userId, (s) => recent(s) && s.deal.decision === "buy")) ??
      (await this.services.latestScan(this.userId, recent));
    if (!target) {
      this.out.present("直近のスキャンがありません", "直近のスキャンがありません。");
      return;
    }
    try {
      const item = await this.services.buyScan(this.userId, target.id);
      const stock = (await this.services.inventory.list(this.userId, "stock")).length;
      this.out.present(glassesText.bought(item, stock), speechText.bought(item), { durationMs: 6000 });
    } catch (err) {
      const message = err instanceof Error ? err.message : describeError(err);
      this.out.present(glassesText.error(message), speechText.error(message), { durationMs: 6000 });
    }
  }

  repeatLast(): void {
    if (this.lastResult) {
      this.out.present(glassesText.result(this.lastResult), speechText.result(this.lastResult));
    }
  }
}

export class RecordScoutApp extends AppServer {
  private readonly digs = new Map<string, DigSession>();

  constructor(private readonly services: Services) {
    super({
      packageName: config.packageName,
      apiKey: config.mentraApiKey,
      port: config.port,
      publicDir: false,
    });
  }

  protected override async onSession(
    session: AppSession,
    sessionId: string,
    userId: string,
  ): Promise<void> {
    const dig = new DigSession(session, userId, this.services, new GlassesOutput(session));
    this.digs.set(sessionId, dig);

    // 短押し: 1 枚査定 / 長押し: 連続スキャンの開始・停止
    session.events.onButtonPress((data) => {
      if (data.pressType === "long") return dig.digging ? dig.stopDig() : dig.startDig();
      void dig.scan();
    });

    session.events.onTranscriptionForLanguage(config.voiceLanguage, (data) => {
      if (!data.isFinal || dig.out.micMuted) return;
      switch (parseVoiceCommand(data.text)) {
        case "dig-stop":
          return dig.stopDig();
        case "dig-start":
          return dig.startDig();
        case "bought":
          return void dig.markBought();
        case "repeat":
          return dig.repeatLast();
        case "scan":
          return void dig.scan();
      }
    });

    dig.out.present(glassesText.ready(), speechText.ready(), { durationMs: 6000 });
  }

  protected override async onStop(sessionId: string, userId: string, reason: string): Promise<void> {
    this.digs.get(sessionId)?.stopDig(false);
    this.digs.delete(sessionId);
    await super.onStop(sessionId, userId, reason);
  }
}
