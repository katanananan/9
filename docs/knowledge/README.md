# 知識シリーズ「保存版｜眠っているジュエリーの読み方」

撮影なし・AI生成なし（費用0円）で回せる、保存されやすい知識投稿のシリーズ。
「これから買う人の知識」ではなく、**すでに持っているジュエリーを読み解く知識**を扱う。
見た人が引き出しを開けて確かめたくなる → 保存 → 状態や素材がわかってリメイクを考える → AI見積もり、の流れをつくる。

- 第1回：[No.01 指輪の内側、読めますか？（刻印の読み方）](ep01.md)

## 型

| 項目 | ルール |
|---|---|
| 尺・構成 | リール 20〜30秒。フック（問いかけ・約3秒）→ 3〜5項目（1項目3.5〜4.5秒）→ **まとめ1枚（静止・約5秒）** |
| 1項目の見せ方 | 上：CGの窓（実物の見え方）／下：カード「刻印や名前（大）＝ 意味」＋補足1〜2行。番号「01 / 05」とヘッダーの点で進み具合を見せる |
| まとめ | 保存・スクリーンショット用の静止画面。カルーセルの最後とキャプションにも同じ内容を載せる（検索と保存のため） |
| 文字 | 40〜60代が読める大きさ：見出し 80〜132px、本文 44〜64px、補足 32〜34px、注記 26〜28px（1080幅基準） |
| 色 | パールホワイトの紙・黒・淡い金の線。色石も写真ではなく線画で描く（緑を使わない） |
| CTA | 最後に小さく「リメイクの概算は プロフィールの「AI見積もり」から」。保存の邪魔をしない |
| 表記 | 数値は一般的な目安。「※表記はお店や年代によって異なります」「※映像はCGによるイメージです」。投稿前に工房で事実確認 |
| 音 | 明るく軽いBGM（80BPM）、項目の切り替えでチェレスタと小さなクリック。ナレーション中はBGMを下げる。-14 LUFS |
| やらないこと | 料金・納期・保証／架空のお客様の声／AIで作った「事例」／顔・人物 |

## 次の回の作り方

1. `video/src/knowledge/ep01.json` をコピーして `epNN.json` を作り、フック・項目・まとめ・ナレーション（`read` は読み間違いを防ぐためかな表記）・タイミングを書く。
2. その回のCG（`EngravingScene.tsx` のように「秒 → カメラ」を決める3Dシーン）を用意する。既存の宝石・立て爪・覆輪・地金のジオメトリは `video/src/three/geometry.ts` を流用できる。
3. 音声を作る：

```bash
python audio/narration.py video/src/knowledge/epNN.json kokoro-v1.0.onnx voices-v1.0.bin audio/knowledge/epNN jf_alpha 1.0
python audio/knowledge_music.py audio/knowledge/epNN/music.mid video/src/knowledge/epNN.json
fluidsynth -ni -g 0.6 -r 48000 -o synth.reverb.room-size=0.7 -o synth.reverb.level=0.6 -o synth.chorus.active=0 \
  -F /tmp/k_music_raw.wav /usr/share/sounds/sf2/FluidR3_GM.sf2 audio/knowledge/epNN/music.mid
python audio/mix.py video/src/knowledge/epNN.json /tmp/k_music_raw.wav audio/knowledge/epNN video/public/knowledge/epNN A
```

4. `KnowledgeEp01.tsx`（リール）と `KnowledgeEp01Carousel.tsx`（カルーセル）を複製して JSON とCGを差し替え、`Root.tsx` に登録する。レイアウト・カード・まとめ・ヘッダーは `kit.tsx` の共通部品。
5. 書き出し：

```bash
cd video
npx remotion render src/index.ts KnowledgeEp01 out/knowledge_ep01.mp4
COMP=KnowledgeEp01Carousel SCALE=1 node scripts/stills.mjs out/ep01_carousel 0 1 2 3 4 5 6 7
```

## 次回以降のテーマ候補

| No. | フック | 中身 | CG |
|---|---|---|---|
| 02 | 古い立て爪、着ける前に3つチェック | 耳元で振ってカタカタ鳴らないか／ニットに引っかからないか／爪の先がすり減っていないか | 立て爪（既存） |
| 03 | 鑑定書と鑑別書、違いは？ | 鑑定書＝ダイヤの品質（4C）／鑑別書＝何の石か、天然か、処理の有無／見つけたら一緒に保管 | 書類の線画＋ダイヤ（既存） |
| 04 | Pt900とK18、どう違う？ | 色／同じ形ならプラチナのほうが重い／どちらも変色しにくい | 2本の甲丸リング（今回の型） |
| 05 | 「硬い」と「割れにくい」は別 | モース硬度（ダイヤ10・ルビー/サファイア9・真珠2.5〜4.5）／ダイヤでも欠けることがある／まとめてしまうと傷つけ合う | 宝石の線画 |
| 06 | 真珠のお手入れ・保管 | 着けたら柔らかい布で拭く／香水は着ける前に／分けて平らにしまう／糸は時々糸替え | 真珠（新規） |
| 07 | ホワイトゴールドが黄ばんできたら | 表面のロジウムめっきがすり減った状態で、めっきし直せる | 甲丸リング（色替え） |
| 08 | リングサイズは一日で変わる | 時間帯や気温で指の太さが変わるので、何度か測る | リングゲージの線画 |

どの回も数値・表現は投稿前に工房で確認する。
