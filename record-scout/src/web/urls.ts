import { randomBytes } from "node:crypto";
import type { NetworkInterfaceInfo } from "node:os";

/** 家の Wi-Fi で使われるプライベート IPv4（192.168.x.x / 10.x.x.x / 172.16〜31.x.x） */
export function isPrivateIPv4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** スマホから開ける PC の IP アドレス（プライベートなものを先に） */
export function lanAddresses(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  const ips = Object.values(ifaces)
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
    .map((a) => a.address);
  return [...ips.filter(isPrivateIPv4), ...ips.filter((ip) => !isPrivateIPv4(ip))];
}

/** 画面の URL（合言葉があれば ?token= を付ける） */
export function pageUrl(base: string, token: string): string {
  const url = new URL(base);
  if (token) url.searchParams.set("token", token);
  return url.toString();
}

/** ネットに公開するのに合言葉が無いときに使う、推測されにくい合言葉 */
export function randomToken(): string {
  return randomBytes(12).toString("base64url");
}
