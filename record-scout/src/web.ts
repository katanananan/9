import express from "express";
import { networkInterfaces } from "node:os";
import qrcode from "qrcode-terminal";
import { config } from "./config.js";
import { Services } from "./services.js";
import { mountWebRoutes, tokenAuthorizer } from "./web/routes.js";
import { lanAddresses, pageUrl, randomToken } from "./web/urls.js";

// グラスなしで試す: スマホのブラウザで撮影 → 査定 → 在庫 → 販売
const publicUrl = config.publicUrl;
// ネットに公開するのに合言葉が無ければ、その場で作る（誰でも Claude を使えてしまうのを防ぐ）
const token = config.webAccessToken || (publicUrl ? randomToken() : "");

const app = express();
mountWebRoutes(app, {
  services: new Services(config.dataDir),
  authorize: tokenAuthorizer(token),
});

app.listen(config.port, () => {
  console.log(`Record Scout web  model=${config.model}`);
  console.log(`  この PC で: ${pageUrl(`http://localhost:${config.port}/`, token)}`);
  const lan = lanAddresses(networkInterfaces()).map((ip) => pageUrl(`http://${ip}:${config.port}/`, token));
  for (const url of lan) console.log(`  同じ Wi-Fi の iPhone・スマホから: ${url}`);
  if (publicUrl) console.log(`  外から（PUBLIC_URL）: ${pageUrl(publicUrl, token)}`);

  const forPhone = publicUrl ? pageUrl(publicUrl, token) : lan[0];
  if (forPhone) {
    console.log(`\niPhone のカメラでこの QR コードを読むと開きます（${publicUrl ? "外からでも" : "同じ Wi-Fi のとき"}）:\n`);
    qrcode.generate(forPhone, { small: true });
  }
  if (publicUrl && !config.webAccessToken) {
    console.log(`合言葉を自動で作りました: ${token}（起動のたびに変わります。固定するなら .env の WEB_ACCESS_TOKEN に）`);
  }
  if (!token) {
    console.log("※ インターネットに公開するときは WEB_ACCESS_TOKEN を設定するか PUBLIC_URL を指定してください");
  }
});
