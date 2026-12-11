import type { Request } from "express";
import { config } from "./config.js";
import { RecordScoutApp } from "./glasses.js";
import { Services } from "./services.js";
import { mountWebRoutes } from "./web/routes.js";

// MentraOS 対応グラス（Mentra Live など）で動かすときの入口
if (!config.packageName || !config.mentraApiKey) {
  console.error(
    "PACKAGE_NAME と MENTRAOS_API_KEY を .env に設定してください（console.mentra.glass で発行）。\n" +
      "グラスなしでスマホから試すときは `npm run web` を使います。",
  );
  process.exit(1);
}

const services = new Services(config.dataDir);
const app = new RecordScoutApp(services);

// MentraOS アプリの Webview（スマホ側の画面）で、スキャン・在庫・収支を扱う。
// ユーザーは MentraOS の認証ミドルウェアが付ける authUserId で区別する
mountWebRoutes(app.getExpressApp(), {
  services,
  authorize: (req: Request) => (req as Request & { authUserId?: string }).authUserId ?? null,
});

await app.start();
console.log(`Record Scout (MentraOS) listening on :${config.port}  model=${config.model}`);
