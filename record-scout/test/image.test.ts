import assert from "node:assert/strict";
import { test } from "node:test";
import { Jimp } from "jimp";
import { decodeImagePayload, makeThumbnail, prepareImage } from "../src/image.js";

test("大きな写真は長辺 2000px の JPEG に縮める", async () => {
  const png = await new Jimp({ width: 3000, height: 1500, color: 0x336699ff }).getBuffer("image/png");
  const out = await prepareImage(png);
  assert.equal(out.mediaType, "image/jpeg");
  assert.equal(out.width, 2000);
  assert.equal(out.height, 1000);
  assert.ok(Buffer.from(out.data, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
});

test("小さな写真はそのままの大きさ", async () => {
  const png = await new Jimp({ width: 800, height: 600, color: 0xffffffff }).getBuffer("image/png");
  const out = await prepareImage(png);
  assert.equal(out.width, 800);
});

test("サムネイルは data URL", async () => {
  const png = await new Jimp({ width: 1000, height: 1000, color: 0xff0000ff }).getBuffer("image/png");
  assert.match(await makeThumbnail(png), /^data:image\/jpeg;base64,/);
});

test("data URL と素の base64 の両方を受ける", () => {
  assert.deepEqual(decodeImagePayload("data:image/png;base64,AQID"), Buffer.from([1, 2, 3]));
  assert.deepEqual(decodeImagePayload("AQID"), Buffer.from([1, 2, 3]));
});
