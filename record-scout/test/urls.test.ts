import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrivateIPv4, lanAddresses, pageUrl, randomToken } from "../src/web/urls.js";

test("家の Wi-Fi の IP を先に", () => {
  const ifaces = {
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    utun0: [{ address: "100.64.0.2", family: "IPv4", internal: false }],
    en0: [
      { address: "fe80::1", family: "IPv6", internal: false },
      { address: "192.168.1.23", family: "IPv4", internal: false },
    ],
    bridge: [{ address: "169.254.10.1", family: "IPv4", internal: false }],
  } as unknown as Parameters<typeof lanAddresses>[0];
  assert.deepEqual(lanAddresses(ifaces), ["192.168.1.23", "100.64.0.2"]);
  assert.ok(isPrivateIPv4("10.0.0.5"));
  assert.ok(isPrivateIPv4("172.20.1.1"));
  assert.ok(!isPrivateIPv4("172.32.1.1"));
});

test("URL と合言葉", () => {
  assert.equal(pageUrl("http://192.168.1.23:3000/", ""), "http://192.168.1.23:3000/");
  assert.equal(pageUrl("https://abc.trycloudflare.com", "a b"), "https://abc.trycloudflare.com/?token=a+b");
  assert.match(randomToken(), /^[A-Za-z0-9_-]{16}$/);
  assert.notEqual(randomToken(), randomToken());
});
