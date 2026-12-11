import express, { type Express, type Request, type Response } from "express";
import { fileURLToPath } from "node:url";
import { appraise } from "../appraise.js";
import { describeError } from "../claude.js";
import type { History } from "../history.js";
import type { ProgressEvent } from "../types.js";

const INDEX_HTML = fileURLToPath(new URL("./public/index.html", import.meta.url));

export interface WebRouteOptions {
  history: History;
  /** リクエストのユーザー ID を返す。null なら 401 */
  authorize: (req: Request) => string | null;
  /** テスト用に差し替え可能 */
  appraiseFn?: typeof appraise;
}

/**
 * スマホ用の画面と API。
 * - GET  /, /webview      画面（MentraOS アプリの Webview にも使える）
 * - GET  /api/history     査定履歴
 * - POST /api/appraise    画像（生バイナリ）を送ると、進捗を NDJSON で 1 行ずつ返す
 */
export function mountWebRoutes(
  app: Express,
  { history, authorize, appraiseFn = appraise }: WebRouteOptions,
): void {
  app.get(["/", "/webview"], (_req, res) => {
    res.sendFile(INDEX_HTML);
  });

  app.get("/api/history", async (req, res) => {
    const userId = authorize(req);
    if (!userId) return void res.status(401).json({ error: "unauthorized" });
    res.json({ items: await history.list(userId) });
  });

  // 画像は JSON ではなく生バイナリで受ける（MentraOS の AppServer が全体に掛けている
  // express.json() の 100KB 制限を避けるため）
  app.post(
    "/api/appraise",
    express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }),
    async (req: Request, res: Response) => {
      const userId = authorize(req);
      if (!userId) return void res.status(401).json({ error: "unauthorized" });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return void res.status(400).json({ error: "画像を image/jpeg などで送ってください" });
      }

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      const send = (e: ProgressEvent) => res.write(`${JSON.stringify(e)}\n`);

      try {
        const appraisal = await appraiseFn(req.body, send);
        if (appraisal.recognition.found) await history.add(userId, appraisal);
      } catch (err) {
        console.error("[web] appraisal failed:", err);
        send({ stage: "error", message: describeError(err) });
      } finally {
        res.end();
      }
    },
  );
}

/** WEB_ACCESS_TOKEN が設定されていれば、?token= か X-Access-Token ヘッダーで照合する */
export function tokenAuthorizer(token: string, userId = "web") {
  return (req: Request): string | null => {
    if (!token) return userId;
    const given = (req.query.token as string | undefined) ?? req.get("x-access-token");
    return given === token ? userId : null;
  };
}
