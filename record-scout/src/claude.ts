import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";

let client: Anthropic | null = null;

/** ANTHROPIC_API_KEY（または `ant auth login` のプロフィール）を読む共有クライアント */
export function getClient(): Anthropic {
  client ??= new Anthropic();
  return client;
}

/**
 * どのリクエストにも付ける共通オプション。
 * 安全分類器が誤って断った場合に、サーバー側で推奨モデルへ自動で切り替える（CLAUDE_FALLBACKS=off で無効）。
 */
export function baseParams() {
  return config.fallbacks
    ? {
        model: config.model,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default" as const,
      }
    : { model: config.model };
}

export class AppraisalError extends Error {
  constructor(
    message: string,
    /** グラスに出す短い日本語メッセージ */
    readonly userMessage: string,
  ) {
    super(message);
    this.name = "AppraisalError";
  }
}

/** Claude 呼び出しの例外を、グラスに出せる短い日本語に変換する */
export function describeError(err: unknown): string {
  if (err instanceof AppraisalError) return err.userMessage;
  if (err instanceof Anthropic.AuthenticationError) return "Claude の API キーが無効です";
  if (err instanceof Anthropic.PermissionDeniedError) return "Claude API の権限がありません";
  if (err instanceof Anthropic.RateLimitError) return "混み合っています。少し待って再試行";
  if (err instanceof Anthropic.BadRequestError) return "リクエストエラー（画像が大きすぎる等）";
  if (err instanceof Anthropic.APIConnectionError) return "通信エラー。電波を確認してください";
  if (err instanceof Anthropic.APIError) return `Claude API エラー (${err.status ?? "?"})`;
  return "エラーが発生しました";
}
