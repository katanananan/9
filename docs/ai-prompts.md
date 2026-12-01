# AI生成プロンプト（背景のみ）

**方針**：指輪・宝石は SAY の実写素材をそのまま使い（形・石・色は不変）、AIで生成するのは**背景だけ**。生成した背景は実写の切り抜きと Remotion で合成し、光の演出を重ねます。10–20秒の新デザインは CG（または AI）で作る**イメージ**であり、画面上に常に明記します。

> **費用について**：画像生成サービスは有料プラン・クレジット消費が発生する場合があります。**生成はまだ一切行っていません。** 使用するサービス・枚数（下表の想定：背景5シーン×各4案＝約20枚、必要に応じ高解像度化）をご指定・ご承認いただいてから実行します。商用利用条件を満たすサービス（例：生成物の商用利用が規約で認められているもの）を選んでください。

共通の指定（すべてのプロンプトに付ける）

- 縦 9:16、2160×3840 以上で生成し 1080×1920 に縮小
- 色：パールホワイト・黒・淡いゴールドのみ。**緑・青緑は禁止**
- **指輪・ジュエリー・手・人物・文字・ロゴを含めない**（実写を合成するため「空の台座」にする）
- 被写界深度・光の向き・カメラ角度は、選んだ実写カットに合わせて調整（下記 `{angle}` `{light}`）

共通ネガティブ：`ring, jewelry, diamond, gemstone, hands, fingers, person, text, letters, logo, watermark, green, teal, emerald, plants, oversaturated, cartoon, illustration, CGI look, plastic`

---

## S1（0–4秒）眠っている引き出し

```
Cinematic macro photograph, inside of an antique black lacquer jewelry drawer, slightly opened,
rows of black velvet ring rolls with one empty slot in the center foreground where a ring will be placed,
a narrow band of warm light entering from the front edge of the drawer and fading into deep shadow at the back,
fine dust particles floating in the light, velvet fibers catching soft sheen,
shot from {angle: 45 degrees above, front}, 100mm macro lens, f/4, shallow depth of field focused on the empty slot,
low-key, deep warm blacks, pearl highlights, subtle pale-gold reflections on the lacquer edge,
quiet, nostalgic, high-end jewelry commercial, film grain, 9:16 vertical
```

## S2（4–10秒）記憶の光

```
Out-of-focus background plate for a jewelry close-up, warm amber and pearl-white circular bokeh,
soft afternoon window light through a sheer lace curtain, gentle light leak from the right,
an old dresser and a folded handkerchief barely recognizable in deep blur,
center area kept clean and slightly darker for a ring to be composited,
{light: strong rim light from back-right}, 85mm, f/1.4, creamy bokeh, nostalgic, emotional,
color palette: warm black, amber, pearl white, pale gold only, film grain, 9:16 vertical
```

## S4①（20–22秒）工房の背景（職人の手元カットの背景差し替え用）

```
Blurred background of a quiet jewelry atelier workbench, warm wooden bench pin, soft daylight from a tall window,
brass tools and a loupe far out of focus, pearl-white wall, pale-gold specular bokeh,
clean negative space in the center, calm and precise mood, 50mm f/2, 9:16 vertical, no people, no hands
```

## S4②（22–24秒）完成品の背景（商品写真の差し替え用）

```
Minimal luxury product background, pearl-white silk fabric with soft folds, a smooth ivory travertine stone plinth,
gentle diagonal window light with long soft shadow, pale-gold reflection card on the left,
empty top surface of the plinth for a ring to be placed, {angle: eye level, slightly above}, 100mm macro, f/5.6,
airy, refined, editorial jewelry still life, 9:16 vertical
```

## S4③（24–26秒）日常の背景（着用カット・ディテール用）

```
Soft morning light on a linen tablecloth by a window, a porcelain cup and an open book far out of focus,
pearl white and warm beige tones, a single pale-gold sunbeam crossing the frame,
clean area in the lower center, everyday elegance, 85mm f/2, 9:16 vertical, no hands
```

## 合成時の注意

1. 実写の光の向き（ハイライト位置）と背景の光の向きを合わせる。合わない場合は背景を左右反転・再生成する（指輪側は加工しない）。
2. 接地影は Remotion 側で追加（`contactShadow`）。石の中に写り込んだ元の背景色はそのまま残す（石を描き直さない）。
3. 生成した背景ファイル名・プロンプト・生成日・サービス名を `materials/usage-ledger.csv` の `notes` に記録する。

---

## （参考）10–20秒のデザインイメージを AI 動画で作る場合

現在は CG で制作済み。AI動画に置き換える場合のみ使用（費用発生のため要承認）。

```
Slow cinematic macro shot on a seamless pearl-white background: a single round brilliant diamond floats and rotates slowly,
thin pale-gold drafting lines draw circles and guides around it like a jewelry designer's sketch,
then a slim pale-gold bezel setting and a delicate band form from the lines,
soft studio light sweeping across polished gold, elegant, minimal, 9:16 vertical, 10 seconds, no text, no hands, no green
```

画面には必ず「※AIで生成したデザインイメージです。実際の制作事例ではありません。」を表示します。
