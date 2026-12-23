# record-world

レコードの録音を解析し、場面ごとのプロンプトと画像を作り、再生中に動き回れる世界にする。

```
pip install librosa soundfile pillow
python tools/analyze.py 録音.wav --title "曲名" --words "思い浮かぶ言葉"   # → world.json
python tools/make_images.py world.json --dry                               # プロンプトの確認
python tools/make_images.py world.json                                     # GPTで画像を生成(有料) → img/
```

`world.json` には、場面(開始・終了・プロンプト・動きの量)、拍の時刻、約0.1秒ごとの音量・明るさ・低音のカーブが入る。時刻は録音ファイルの先頭から。`curves` だけは `needle_down` が先頭。

3Dの世界はこれから。
