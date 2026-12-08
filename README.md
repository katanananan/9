# SAY JEWELRY ジュエリーリメイク 30秒縦型CM「思い出を、もう一度身につける。」

1080×1920 / 30fps / MP4。Remotion（React）＋ three.js で、字幕・映像・音楽・ナレーションを一体で書き出します。

- レビュー版動画 v2：`deliverables/say-remake-review_v2_A.mp4`（本命）／`_v2_B.mp4`（冒頭フック比較用）— 実写部分は差し替え枠、ロゴ・ナレーションは仮
- 公開前レビュー（投稿戦略 第7章のチェック）：[`docs/prepublish-review.md`](docs/prepublish-review.md)
- 絵コンテ：[`docs/storyboard.md`](docs/storyboard.md)（フレーム画像は `docs/storyboard/`）
- 素材構成・実写素材の運用：[`docs/asset-plan.md`](docs/asset-plan.md)
- AI生成プロンプト（背景のみ・費用は承認後）：[`docs/ai-prompts.md`](docs/ai-prompts.md)
- 素材使用台帳：[`materials/usage-ledger.csv`](materials/usage-ledger.csv)
- 素材スキャナ（読み取り専用・使用済みカット検出）：[`tools/material_scan.py`](tools/material_scan.py)

## 知識シリーズ「保存版｜眠っているジュエリーの読み方」

撮影なし・AI生成なし（CGのみ・費用0円）の保存されやすい知識投稿。シリーズの型と次回の作り方：[`docs/knowledge/README.md`](docs/knowledge/README.md)

- No.01「指輪の内側、読めますか？」（刻印の読み方）：台本・キャプション・工房確認項目 [`docs/knowledge/ep01.md`](docs/knowledge/ep01.md)
  - リール `deliverables/knowledge/ep01_reel_review.mp4`（1080×1920・28.5秒）
  - カルーセル `deliverables/knowledge/ep01_carousel/01.jpg`〜`08.jpg`（1080×1350）

## 構成

```
video/                 Remotion プロジェクト
  src/SayRemake.tsx    タイムライン（全レイヤーの合成）
  src/knowledge/       知識シリーズ（共通テンプレート kit.tsx、各回のJSON・CG・リール・カルーセル）
  src/three/           CG（ブリリアントカット、立て爪、覆輪、引き出し、スタジオ環境光）とカメラ
  src/components/      字幕（縦書き→横書き）、作図線、実写フレーム、ロゴ/CTA、実写切り抜き合成
  src/assets.ts        ★素材の差し替え設定（実写・背景・ロゴ・AI動画）
  src/timeline.json    ナレーションとSEのタイミング
  public/audio/mix.wav 完成ミックス（-14 LUFS）
audio/                 作曲（music.py / knowledge_music.py →MIDI）、ナレーション生成、SE合成・ミックス
tools/                 素材スキャナ
```

## 書き出し

```bash
cd video
npm install
npx remotion studio src/index.ts          # プレビュー
npx remotion render src/index.ts SayRemake out/say-remake.mp4 --crf=18        # A版
npx remotion render src/index.ts SayRemakeHookB out/say-remake-B.mp4 --crf=18  # B版（冒頭フック案1）
```

納品用は色域フラグを放送レンジに直して faststart 化します（SNS投稿時の色ずれ防止）：

```bash
ffmpeg -i out/say-remake.mp4 -vf "scale=in_range=pc:out_range=tv,format=yuv420p" -c:v libx264 -preset slow -crf 17 \
  -color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a copy -movflags +faststart say-remake.mp4
```

GPU の無い環境では `remotion.config.ts` の `swangle`（ソフトウェアWebGL）で描画します。GPU 搭載の Mac では `angle` に変えると高速です。

## 音声の再生成

```bash
# BGM（FluidSynth + FluidR3_GM）
python audio/music.py audio/music.mid
fluidsynth -ni -g 0.6 -r 48000 -o synth.reverb.room-size=0.82 -o synth.reverb.level=0.75 -o synth.chorus.active=0 \
  -F /tmp/music_raw.wav /usr/share/sounds/sf2/FluidR3_GM.sf2 audio/music.mid
# 仮ナレーション（Kokoro-82M / Apache-2.0。モデルは kokoro-onnx の GitHub リリースから取得）
python audio/narration.py video/src/timeline.json kokoro-v1.0.onnx voices-v1.0.bin audio/narration jf_alpha 0.92
# ミックス（ダッキング・ラウドネス正規化）
python audio/mix.py video/src/timeline.json /tmp/music_raw.wav audio/narration video/public/audio A
python audio/mix.py video/src/timeline.json /tmp/music_raw.wav audio/narration video/public/audio B
cp video/public/audio/narration-timing.json video/src/
```
