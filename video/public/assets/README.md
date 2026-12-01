# 差し替え素材の置き場所（Git 管理外）

このフォルダの中身は `.gitignore` で除外しています（リポジトリが public のため、元素材・お客様のジュエリー写真は絶対にコミットしない）。

```
assets/
  cuts/   … 実写の指輪の切り抜き（透過PNG）例: s1_ring.png, s2_ring.png
  bg/     … AI生成などの新しい背景  例: s1_drawer.png, s4_plinth.png
  real/   … 20–26秒の実写（写真 or 動画） 例: 01.jpg, 02.jpg, 03.mp4
  logo.png … SAY JEWELRY 正式ロゴ（透過）
```

置いたら `video/src/assets.ts` にパスを書くだけで反映されます。使用した元素材は `materials/usage-ledger.csv` に記録してください。
