import { Jimp } from "jimp";

export interface PreparedImage {
  /** base64（data: 接頭辞なし） */
  data: string;
  mediaType: "image/jpeg";
  width: number;
  height: number;
}

/**
 * Claude に送る前に画像を整える。
 * 値札の小さな文字が読める程度（長辺 2000px）に縮小し、JPEG にする。
 * 長辺 2000px なら API の画像上限（5MB・長辺 2576px）に余裕で収まる。
 */
export async function prepareImage(input: Buffer, maxEdge = 2000): Promise<PreparedImage> {
  const image = await Jimp.read(input);
  if (Math.max(image.width, image.height) > maxEdge) {
    image.scaleToFit({ w: maxEdge, h: maxEdge });
  }
  const jpeg = await image.getBuffer("image/jpeg", { quality: 85 });
  return {
    data: jpeg.toString("base64"),
    mediaType: "image/jpeg",
    width: image.width,
    height: image.height,
  };
}

/** 履歴ページ用の小さなサムネイル（data URL） */
export async function makeThumbnail(input: Buffer, edge = 320): Promise<string> {
  const image = await Jimp.read(input);
  image.scaleToFit({ w: edge, h: edge });
  const jpeg = await image.getBuffer("image/jpeg", { quality: 70 });
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/** "data:image/png;base64,...." または素の base64 を Buffer に */
export function decodeImagePayload(payload: string): Buffer {
  const comma = payload.indexOf(",");
  const b64 = payload.startsWith("data:") && comma >= 0 ? payload.slice(comma + 1) : payload;
  return Buffer.from(b64, "base64");
}
