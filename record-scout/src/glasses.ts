import { AppServer, type AppSession } from "@mentra/sdk";
import { appraise } from "./appraise.js";
import { describeError } from "./claude.js";
import { config } from "./config.js";
import { glassesText, speechText } from "./format.js";
import type { History } from "./history.js";

/** 読み上げの直後はマイクが自分の声を拾うので、しばらく音声コマンドを無視する */
const MIC_COOLDOWN_MS = 2500;

/** 文に査定のきっかけ語が含まれるか（「これいくら？」→ いくら） */
export function matchesTrigger(text: string, triggers: string[]): boolean {
  const t = text.toLowerCase().replace(/\s+/g, "");
  return triggers.some((w) => t.includes(w));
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

  private get shouldSpeak(): boolean {
    if (config.speak === "never") return false;
    const hasSpeaker = this.session.capabilities?.hasSpeaker ?? false;
    if (!hasSpeaker) return false;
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

  async say(text: string): Promise<void> {
    if (!this.shouldSpeak) return;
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
  present(display: string, speech?: string, durationMs?: number): void {
    this.show(display, durationMs);
    if (speech) void this.say(speech);
  }
}

export class RecordScoutApp extends AppServer {
  constructor(private readonly history: History) {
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
    const out = new GlassesOutput(session);
    let busy = false;

    const runAppraisal = async (trigger: "button" | "voice"): Promise<void> => {
      if (busy) {
        // 声で呼ばれたときは黙って無視（読み上げがまた拾われるのを防ぐ）
        if (trigger === "button") out.present(glassesText.busy(), speechText.busy(), 2000);
        return;
      }
      if (!out.hasCamera) {
        out.present("このグラスにはカメラがありません", "このグラスにはカメラがありません。");
        return;
      }
      busy = true;
      session.logger.info({ sessionId, trigger }, "appraisal started");
      try {
        out.present(glassesText.capturing(), speechText.capturing());
        const photo = await session.camera.requestPhoto({ size: config.photoSize });

        const appraisal = await appraise(photo.buffer, (e) => {
          switch (e.stage) {
            case "recognizing":
              out.show(glassesText.recognizing());
              break;
            case "recognized":
              out.present(glassesText.recognized(e.recognition), speechText.recognized(e.recognition));
              break;
          }
        });

        if (!appraisal.recognition.found) {
          out.present(glassesText.notFound(), speechText.notFound(), 6000);
          return;
        }
        out.present(glassesText.result(appraisal), speechText.result(appraisal));
        await this.history.add(userId, appraisal);
        session.logger.info(
          {
            sessionId,
            record: `${appraisal.recognition.artist} / ${appraisal.recognition.title}`,
            verdict: appraisal.verdict.level,
            timings: appraisal.timings,
          },
          "appraisal done",
        );
      } catch (err) {
        session.logger.error({ err }, "appraisal failed");
        const message = describeError(err);
        out.present(glassesText.error(message), speechText.error(message), 8000);
      } finally {
        busy = false;
      }
    };

    const repeatLast = async (): Promise<void> => {
      const last = await this.history.latest(userId);
      if (last) out.present(glassesText.result(last), speechText.result(last));
    };

    session.events.onButtonPress(() => void runAppraisal("button"));

    session.events.onTranscriptionForLanguage(config.voiceLanguage, (data) => {
      if (!data.isFinal || out.micMuted) return;
      if (matchesTrigger(data.text, config.repeatTriggers)) void repeatLast();
      else if (matchesTrigger(data.text, config.voiceTriggers)) void runAppraisal("voice");
    });

    out.present(glassesText.ready(), speechText.ready(), 5000);
  }
}
