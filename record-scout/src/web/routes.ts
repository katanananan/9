import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { fileURLToPath } from "node:url";
import { describeError } from "../claude.js";
import { config, SELL_CHANNELS } from "../config.js";
import { DiscogsError } from "../discogs.js";
import { InventoryError, isSellChannel } from "../inventory.js";
import type { Services } from "../services.js";
import {
  DISCOGS_CONDITIONS,
  DISCOGS_SLEEVE_EXTRA,
  type ItemStatus,
  type ProgressEvent,
} from "../types.js";

const INDEX_HTML = fileURLToPath(new URL("./public/index.html", import.meta.url));

export interface WebRouteOptions {
  services: Services;
  /** リクエストのユーザー ID を返す。null なら 401 */
  authorize: (req: Request) => string | null;
}

type Handler = (req: Request, res: Response, userId: string) => Promise<unknown>;

const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number.parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/**
 * スマホ用の画面と API。
 * - GET  /, /webview                 画面（MentraOS アプリの Webview にも使える）
 * - POST /api/appraise               画像（生バイナリ）→ 進捗を NDJSON で 1 行ずつ返す
 * - GET  /api/scans                  スキャン履歴
 * - POST /api/scans/:id/research     速報だけの盤を Web で調べ直す
 * - POST /api/scans/:id/buy          仕入れに登録
 * - GET  /api/inventory              在庫（?status=stock|listed|sold）
 * - PATCH/DELETE /api/inventory/:id  状態・仕入れ値の修正、削除
 * - POST /api/inventory/:id/listing  出品データを作る
 * - POST /api/inventory/:id/discogs  Discogs に出品
 * - POST /api/inventory/:id/listed   自分で出品したことを記録
 * - POST /api/inventory/:id/sold     売れたことを記録
 * - GET  /api/stats, /api/export.csv 収支と帳簿
 * - GET/PUT /api/settings            今いる店
 */
export function mountWebRoutes(app: Express, { services, authorize }: WebRouteOptions): void {
  const json = express.json({ limit: "1mb" });

  /** 認証と例外処理をまとめる */
  const route =
    (handler: Handler) =>
    async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
      const userId = authorize(req);
      if (!userId) return void res.status(401).json({ error: "unauthorized" });
      try {
        const body = await handler(req, res, userId);
        if (!res.headersSent) res.json(body ?? { ok: true });
      } catch (err) {
        if (res.headersSent) return void res.end();
        if (err instanceof InventoryError) return void res.status(err.status).json({ error: err.message });
        if (err instanceof DiscogsError) {
          console.error("[web] discogs:", err.message);
          return void res.status(502).json({ error: `Discogs エラー (HTTP ${err.status})` });
        }
        console.error("[web]", req.method, req.path, err);
        res.status(500).json({ error: describeError(err) });
      }
    };

  app.get(["/", "/webview"], (_req, res) => res.sendFile(INDEX_HTML));

  // ── 設定 ──
  app.get(
    "/api/settings",
    route(async (_req, _res, userId) => ({
      ...(await services.getSettings(userId)),
      currency: config.currency,
      minProfit: config.minProfit,
      minRoi: config.minRoi,
      channels: SELL_CHANNELS,
      channelCosts: config.channelCosts,
      discogs: Boolean(config.discogsToken),
      discogsListingStatus: config.discogsListingStatus,
      conditions: DISCOGS_CONDITIONS,
      sleeveExtra: DISCOGS_SLEEVE_EXTRA,
    })),
  );
  app.put(
    "/api/settings",
    json,
    route(async (req, _res, userId) => services.setShop(userId, String(req.body?.shop ?? ""))),
  );

  // ── 査定 ──
  // 画像は JSON ではなく生バイナリで受ける（MentraOS の AppServer が全体に掛けている
  // express.json() の 100KB 制限を避けるため）
  app.post(
    "/api/appraise",
    express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }),
    route(async (req, res, userId) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new InventoryError("画像を image/jpeg などで送ってください");
      }
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      const send = (e: ProgressEvent) => res.write(`${JSON.stringify(e)}\n`);
      try {
        await services.scan(userId, req.body, send);
      } catch (err) {
        console.error("[web] appraisal failed:", err);
        send({ stage: "error", message: describeError(err) });
      } finally {
        res.end();
      }
    }),
  );

  const listScans = route(async (_req, _res, userId) => {
    const [items, bought] = await Promise.all([
      services.listScans(userId),
      services.boughtScanIds(userId),
    ]);
    return { items: items.map((s) => ({ ...s, bought: bought.has(s.id) })) };
  });
  app.get("/api/scans", listScans);
  app.get("/api/history", listScans);

  app.post(
    "/api/scans/:id/research",
    route(async (req, _res, userId) => services.research(userId, req.params.id)),
  );
  app.post(
    "/api/scans/:id/buy",
    json,
    route(async (req, _res, userId) =>
      services.buyScan(userId, req.params.id, {
        price: num(req.body?.price),
        shop: typeof req.body?.shop === "string" ? req.body.shop : undefined,
      }),
    ),
  );

  // ── 在庫 ──
  app.get(
    "/api/inventory",
    route(async (req, _res, userId) => {
      const status = String(req.query.status ?? "");
      const valid = ["stock", "listed", "sold"].includes(status) ? (status as ItemStatus) : undefined;
      return { items: await services.inventory.list(userId, valid) };
    }),
  );
  app.get(
    "/api/inventory/:id",
    route(async (req, _res, userId) => services.inventory.get(userId, req.params.id)),
  );
  app.patch(
    "/api/inventory/:id",
    json,
    route(async (req, _res, userId) => {
      const b = req.body ?? {};
      const c = b.condition ?? {};
      const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 500) : undefined);
      return services.inventory.update(userId, req.params.id, {
        condition: Object.fromEntries(
          Object.entries({ media: str(c.media), sleeve: str(c.sleeve), extras: str(c.extras), notes: str(c.notes) })
            .filter(([, v]) => v !== undefined),
        ),
        purchasePrice: num(b.purchasePrice),
        shop: str(b.shop),
        discogsReleaseId:
          b.discogsReleaseId === null ? null : num(b.discogsReleaseId) !== undefined ? Math.round(num(b.discogsReleaseId)!) : undefined,
      });
    }),
  );
  app.delete(
    "/api/inventory/:id",
    route(async (req, _res, userId) => services.inventory.remove(userId, req.params.id)),
  );
  app.post(
    "/api/inventory/:id/listing",
    route(async (req, _res, userId) => services.inventory.makeListing(userId, req.params.id)),
  );
  app.post(
    "/api/inventory/:id/discogs",
    json,
    route(async (req, _res, userId) => {
      const status = req.body?.status === "For Sale" ? "For Sale" : req.body?.status === "Draft" ? "Draft" : undefined;
      return services.inventory.listOnDiscogs(userId, req.params.id, { price: num(req.body?.price), status });
    }),
  );
  app.post(
    "/api/inventory/:id/listed",
    json,
    route(async (req, _res, userId) => {
      const channel = req.body?.channel;
      if (!isSellChannel(channel)) throw new InventoryError("販路を選んでください");
      return services.inventory.markListed(userId, req.params.id, { channel, price: num(req.body?.price) ?? 0 });
    }),
  );
  app.post(
    "/api/inventory/:id/sold",
    json,
    route(async (req, _res, userId) => {
      const channel = req.body?.channel;
      if (!isSellChannel(channel)) throw new InventoryError("販路を選んでください");
      return services.inventory.markSold(userId, req.params.id, {
        channel,
        price: num(req.body?.price) ?? 0,
        fixedCost: num(req.body?.fixedCost),
      });
    }),
  );

  // ── 収支 ──
  app.get("/api/stats", route(async (_req, _res, userId) => services.inventory.stats(userId)));
  app.get(
    "/api/export.csv",
    route(async (_req, res, userId) => {
      const csv = await services.inventory.csv(userId);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="record-scout-inventory.csv"');
      res.send(csv);
    }),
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
