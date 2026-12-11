import express from "express";
import { networkInterfaces } from "node:os";
import { config } from "./config.js";
import { Services } from "./services.js";
import { mountWebRoutes, tokenAuthorizer } from "./web/routes.js";

// グラスなしで試す: スマホのブラウザで撮影 → 査定 → 在庫 → 販売
const app = express();
mountWebRoutes(app, {
  services: new Services(config.dataDir),
  authorize: tokenAuthorizer(config.webAccessToken),
});

app.listen(config.port, () => {
  const query = config.webAccessToken ? `/?token=${encodeURIComponent(config.webAccessToken)}` : "/";
  console.log(`Record Scout web: http://localhost:${config.port}${query}  model=${config.model}`);
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) {
        console.log(`  同じ Wi-Fi のスマホから: http://${a.address}:${config.port}${query}`);
      }
    }
  }
  if (!config.webAccessToken) {
    console.log("  ※ インターネットに公開するときは WEB_ACCESS_TOKEN を設定してください");
  }
});
