# Fish Swarm — 実写に「いろんな魚の大群」を合成する

トラッキングした実写のカメラの動きに合わせて、three.js で魚の大群を泳がせ、
**背景が透明な PNG 連番**として書き出します。それを実写に重ねれば、魚が実写の空間を泳いでいるように見えます。

魚のモデルと泳ぎ（体のうねり・ひれ・口・えら）は
[Fish Kit（なちゃっと水族館）](https://cda-social.github.io/aquarium/models-gallery.html) を使っています。
**CC0 1.0（パブリックドメイン）なので、MV など商用でも許可・クレジットなしで使えます。**
three.js は MIT ライセンスです。

```
 実写 ─▶ Blender でトラッキング ─▶ camera.json ─▶ このページで魚の群れ ─▶ 透過PNG連番 ─▶ 実写に重ねる
        (tracking_composite.py)                      (three.js + Fish Kit)
```

## なぜ three.js？

Fish Kit の魚は、泳ぎを **three.js のプログラム（頂点シェーダー）** で動かしています。
モデルファイル（.glb）だけを Blender に読み込むと、魚は固まったまま泳ぎません。
そこで「カメラ合わせは Blender、魚は three.js」と分担しています。

- 何百匹でも軽い（300 匹でもブラウザでそのまま再生できる）
- 群れの動き（ぶつからない・向きをそろえる・同じ種類で固まる）をプログラムで作れる
- 毎回まったく同じ結果になる（シード固定）ので、書き出し直しても動きが変わらない

## 1. 準備（初回だけ）

```bash
python swarm/setup.py          # three.js と、おすすめの魚 43 種類（約 50MB）をダウンロード
python swarm/setup.py --all    # 全 177 種類にしたいとき（約 150MB）
python swarm/setup.py --list   # 魚の ID 一覧
```

## 2. カメラを用意する

実写を Blender でトラッキングして、カメラの動きを JSON に書き出します（[../README.md](../README.md) を参照）。

- コマンドライン: `blender -b --python tracking_composite.py -- footage.mp4 --no-render`
  → `footage_camera.json` ができる
- アドオン: Track Comp パネルの **three.js 用カメラを書き出し**

カメラがなくても、デモ用のカメラで群れを試せます。

### 三脚で固定したカット（トラッキングしない）

カメラが動かないカットは、トラッキングでカメラを求められません（動きがないので計算できない）。
代わりにページの **固定カメラ（三脚のカット）** で合わせます。カメラが動かないので、多少ずれていても見た目には分かりません。

1. **固定カメラを使う** をオン → **実写（プレビュー用）** で動画を開く（解像度と長さは自動で合う）
2. **身長 1.7m の目安**（ピンク）をオン
3. ピンクの目安が実写の人と同じ位置・大きさになるように、**人までの距離**・**焦点距離**・**カメラの高さ**・**下向きの角度** を動かす
   - 足元の位置がずれる → 下向きの角度
   - 大きさが違う → 人までの距離（または焦点距離）
   - 奥行き感（遠くの物の小さくなり方）が違う → 焦点距離とカメラの高さ
4. **フレームレート** を実写と同じにする

原点（渦の中心や川の通り道）は、ピンクの真ん中の目安が立っている位置です。

## 3. ページを開いて群れを作る

```bash
cd swarm
python -m http.server 8000
```

**Chrome か Edge** で http://localhost:8000/ を開きます（書き出しのフォルダ選択がこの 2 つで動くため）。

1. **カメラ JSON を開く** → `footage_camera.json`
2. **実写（プレビュー用）** → 元の動画。魚が実写に重なって見える
3. 黄色の点（追跡点）と床のグリッドが実写の床に合っていれば OK
4. 左のパネルで群れを調整して **▶ 再生** で確認

| 設定 | 内容 |
| --- | --- |
| 群れの形 | **空間を流れる**: カメラのすぐ横を抜けて奥へ泳ぎ、人の後ろを回り込んで、反対側から手前へ戻ってくる大きな輪（下の図）。手前の大きな魚から奥の小さな魚まで、空間全体を使う<br>**川**: 画面を横切って流れ続ける（画面の外でループするので、長いカットでも途切れない）<br>**渦**: 1 点のまわりをぐるぐる回るトルネード（人のまわりを回らせるなど） |
| 高さ・幅・半径 | 群れの位置と大きさ（メートル）。原点は「画面の中央やや下に映っている床」 |
| 速さ | 泳ぐ速さ (m/s) |
| 大きさ / いちばん小さい魚・大きい魚 | 実物の大きさ（3cm〜2m）をこの範囲に縮めて、大小の差は残す |
| 小さい魚を多めに | 0 ならどの種類も同じ数。大きいほど、イワシやテトラのような小さい魚が多くなる |
| 同じ種類で固まる | 大きいほど、同じ種類どうしで小さな群れを作る |
| 使う魚 | チェックした種類だけ使う |
| 太陽の向き・高さ | **実写の太陽（影の向き）に合わせる**。0 = カメラ側から（順光）、180 = 奥から（逆光） |
| 床に影を落とす | 魚が床の近くを泳ぐときに |
| 空気の霞み | 遠くの魚ほど霞の色に溶ける。色は実写の遠景（空・遠くの芝や木）からスポイトで取る |
| ピントのボケ | カメラの近くを通る魚をぼかす（実写のカメラと同じボケ方）。F 値は 35mm 換算で、実写のレンズに合わせる |
| モーションブラー | 書き出し時のブレ。実写がブレているなら 4〜8 |

**空間を流れる** の輪（上から見た図）:

```
            ・・・奥（人の後ろ）・・・
          ↙                      ↖
        ↓      人   人   人        ↑      ← 人の横を通る距離
        ↓                          ↑
          ↘                      ↗
     奥へ泳いでいく              手前へ向かってくる
            ↘                  ↗          ← カメラにいちばん近づく距離
               ↘   [カメラ]  ↗
                 ← ← ← ← ←               ← カメラの後ろで折り返す（画面の外）
```

- 魚を **もっと手前に** 来させたい → 「カメラにいちばん近づく距離」を小さく、「画面のどこを通るか」を真ん中寄りに
- **人のすぐそば** を通したい → 「人の横を通る距離」を小さく
- **奥行き** を深くしたい → 「どこまで奥へ行くか」を大きく、「群れの太さ」を太く、魚の数を増やす

調整した設定は自動で保存されます。**設定を保存** で JSON にしておくと、あとで同じ群れを再現できます。

もっと細かい設定（ボイドの力の強さ、速さの変化など）は [`config.js`](config.js) を直接書き換えます。
たとえば曲のビートに合わせて速くするなら:

```js
speedKeys: [[1, 1.0], [96, 1.0], [100, 2.5], [130, 1.0]],   // フレーム 96〜100 で 2.5 倍に加速して戻る
```

## 4. 書き出す

**PNG 連番を書き出す** → 保存先のフォルダを選ぶ → `fish_0001.png`, `fish_0002.png`, …
（番号は Blender のフレーム番号と同じ）

たくさんのフレームを書き出すなら、ブラウザを開かずに書き出すこともできます（Node.js が必要）:

```bash
cd swarm
npm install            # 初回だけ（playwright）
npx playwright install chromium
node render_headless.cjs --camera ../footage_camera.json --out ../fish_png --settings swarm-settings.json
# 固定カメラのカットは、固定カメラをオンにして保存した設定だけで OK
node render_headless.cjs --out ../fish_png --settings swarm-settings.json
```

### 人のまわりを回らせる（手前と奥に分けて書き出す）

**手前と奥に分けて書き出す** をオンにすると、人の位置（原点）より手前の魚と奥の魚を別々に書き出します。

- `fish_front_0001.png` …: 人より手前を泳ぐ魚
- `fish_back_0001.png` …: 人より奥を泳ぐ魚

重ねる順番（下から）:

```
4. fish_front（手前の魚）       ← いちばん上
3. 人の切り抜き（実写から人だけ）
2. fish_back（奥の魚）
1. 実写                          ← いちばん下
```

人の切り抜きは、DaVinci Resolve の **マジックマスク**（人物）や After Effects の **ロトブラシ** で作ります。
こうすると、奥を回る魚は人の後ろに隠れ、手前の魚は人の前を横切ります。

## 背景と地面を差し替える（海の中にする）

実写の人だけを切り抜いて、three.js で作った海の中（砂の地面・岩・海藻・上から差す光・漂う粒）に立たせます。
カメラは魚と同じ（トラッキング or 固定カメラ）なので、地面の遠近や足元の位置が実写とそろいます。

1. まず **背景をオフ** のまま、実写を見ながらカメラを合わせる（固定カメラならピンクの目安で）
2. **背景を差し替える** をオン → **雰囲気** を選ぶ（明るい浅瀬 / 深い海 / 夕方の海）。色や光は個別に変えられる
3. **人の立ち位置** に、実写の人が立っている位置 `[[x, z], …]`（メートル）を入れると足元に影が落ちる。
   固定カメラなら、ピンクの目安の位置が `[[-1.5, 0], [0, 0], [1.5, 0]]`
4. **手前と奥に分けて書き出す** をオンにして書き出す

人のまわり（**人のまわりの空き**）と、カメラと人のあいだには岩や海藻を置きません。
置くと、人より手前にあるはずの物が人の後ろに描かれてしまうためです。

書き出されるファイルと重ねる順番（下から）:

```
5. fish_front_####.png   手前の魚・手前の漂う粒             ← いちばん上
4. 人（実写から切り抜き）  色を水の色に寄せ、light_####.png を「スクリーン」で重ねる
3. fish_back_####.png    奥の魚
2. bg_####.png           海の背景（水・地面・岩・海藻・光の筋・奥の漂う粒）
```

`light_####.png` は、水面からのゆらめく光（黒地に白）です。人のレイヤーに「スクリーン」で 30% くらい重ねると、
人にも光がゆらめいて、水の中にいるように見えます。

### 人の切り抜き（マット）を自動で作る

```bash
pip install mediapipe opencv-python-headless numpy                  # 初回だけ
python tools/person_matte.py footage.mp4 --out matte                  # → matte/matte_0001.png …（白 = 人）
python tools/person_matte.py footage.mp4 --out matte --preview check.mp4   # 確認用の動画も作る
```

人が小さく映っているカットは `--tiles 2` を付けます（遅くなる）。髪の毛や指先は苦手なので、
アップのカットや大事なカットは DaVinci Resolve のマジックマスクや After Effects のロトブラシで仕上げてください。

### 重ねて確認する

編集ソフトを開かずに、重なり具合を動画で確認できます（numpy, Pillow, ffmpeg が必要）:

```bash
python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4
# 深い海なら人を少し暗く、水の色も背景に合わせる
python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4 --water "#1f5a78" --exposure 0.75
```

`fish_png` に `bg_####.png` があれば背景を差し替え、なければ実写の上に魚だけを重ねます。

## 世界観: 魚を惑星・骨・仮面に変える／画面いっぱいのトランジション

**変身** の欄で、群れの魚をフレームごとに別の形に変えられます。形はすべてこのページの中で作ったもの（実在の仮面などの写しではありません）。

| 形 | 内容 |
| --- | --- |
| 魚 `fish` | Fish Kit の魚（元の姿） |
| 惑星 `planet` | 地球型・月・水星・火星・木星・土星・天王星・海王星・金星・氷の星・火山の星・溶岩の星・太陽の 13 種類。雲・大気のふち・クレーター・ガスの渦・輪。ゆっくり自転し、夜側は暗く沈む |
| 骨 `bone` | 魚の骨格（頭・背骨・肋骨・ひれ）。泳ぐ向きのまま首を振る |
| 仮面 `mask` | 木を彫った民族の仮面ふうの面 7 種類と青銅の面 1 種類。顔に沿って丸く巻き、角やくちばしは丸い立体。縁は面取り、裏はくり抜き。ノミ跡・木目・剥げた顔料・ひび・汚れ。いつもカメラの方を向いて、少し揺れる |
| Forma の立体 `forma` | [Forma（いまの名前は Sculta）](https://github.com/wrong-nebula/sculta)で作った立体。太陽の円盤・天球儀・結晶・隕石・星・彗星の 6 種類（`forma/` のスクリプトで足せる）。ゆっくり回る。彗星は頭を進む向きに向ける |
| いろいろ `mix` | 上の形が魚ごとに混ざる（`morph.mix` に入れた形から選ぶ。初期値は魚と惑星だけ） |

| 設定 | 内容 |
| --- | --- |
| 変身のキー | `[[フレーム, 形], …]`。例 `[[18,"planet"],[48,"fish"],[70,"planet"],[88,"mix"]]` = 18 で惑星、48 で魚に戻り、70 でまた惑星、88 で魚と惑星が混ざる |
| 「いろいろ」に混ぜる形 | 例 `["fish","planet"]`。`"bone"`（骨）・`"mask"`（仮面）も入れられる。同じ形を 2 回書くと多めに出る |
| 変身が進む向き | 左から・手前から・ばらばら など。画面の端から波のように変わっていく |
| 全体に広がるまで | 端から端まで変わり終わるまでのフレーム数（0 = いっせい） |
| 変わる前にバラバラに入れ替わる | 変わる直前の数フレーム、形がコマごとにランダムに入れ替わる（コマ送りの「チラつき」） |
| 形の入れ替わり（何コマ打ち） | チラつきで形が変わる間隔。2 = 2 コマに 1 回 |
| 動きのコマ打ち | 群れの動きを N コマごとに止める（ストップモーション風）。カメラは毎フレーム実写に合わせる。2 以上ではモーションブラーなし |
| 「いろいろ」で飛んでくる物 | トランジションの物。例 `["planet","planet","fish"]` = 惑星を多めに、魚も混ぜる |

### 惑星と仮面を実写寄りにする（`forms/`）

惑星と仮面の質感（色・凹凸・ツヤ・光る所）は、`forms/` フォルダの画像から作ります。
このフォルダはリポジトリに入っているので、そのまま使えます。作り直すとき（大きさや種類を変えるとき）は:

```bash
python tools/make_forms.py                    # 全部（数分。numpy と Pillow が要る）
python tools/make_forms.py --only masks       # 仮面だけ
python tools/make_forms.py --only planets --names terra,mars --size 4096   # 一部だけ、もっと細かく
python tools/make_forms.py --preview          # swarm/preview_planets.png・preview_masks.png に一覧を出す
```

どれもプログラムで作った模様で、天体写真や実在の仮面の写しではありません。
`forms/` がないときは、以前の簡単な形で動きます。

**トランジション** をオンにすると、「画面が埋まるフレーム」に向けて惑星・仮面・骨・魚が奥から押し寄せ、
画面を埋めてからカメラの横を抜けていきます。カット替えをこの陰に隠せます。

書き出しには `wave_####.png`（飛んでくる物だけ）が加わります。これを使って、物が **通ったところだけ** 次のカットに
変わるワイプを作れます（すき間は数フレームで広がって埋まるので、切り替わりがいつも物の陰で起きる）:

```bash
# shotA の上で群れを書き出し → 次のカット shotB へ。wipe/wipe_####.png（白 = 次のカット）も書き出す
python tools/composite.py shotA.mp4 --matte matteA --layers fish_png --out check.mp4 \
    --next shotB.mp4 --next-matte matteB --wipe-out wipe
```

Premiere / Resolve で仕上げるなら、shotA の上に shotB を置き、`wipe_####.png` を **トラックマット（輝度）** に、
いちばん上に `fish_back`（人の形で隠す）と `fish_front` を重ねます。

`presets/sundance_fish_planet.json` は、魚と惑星だけの変身・トランジション・光の初期値です。ページの **設定を読み込む** か、
`render_headless.cjs --settings` で使えます（カメラは入っていないので、カットごとにトラッキングか固定カメラで合わせる。トランジションは使うカットでオンにする）。

`config.js` に直接書くなら:

```js
morph: { keys: [[18, 'planet'], [48, 'fish'], [70, 'planet'], [88, 'mix']], mix: ['fish', 'planet'],
         sweep: 'left', sweepFrames: 12, flicker: 6, hold: 2 },
transition: { enabled: true, frame: 100, spread: 8, form: 'mix', mix: ['planet', 'planet', 'fish'],
              count: 90, size: 1.1, speed: 7 },
render: { step: 2 },     // 2 コマ打ち
```

### Forma（Sculta）で立体を作って足す（`forma/`）

[Forma](https://github.com/wrong-nebula/sculta) は、短いスクリプトから立体を作る小さな 3D エンジンです（いまは **Sculta** という名前。npm の `sculta-3d`）。
`forma/` のスクリプト（`.sculta`）を形にして `forms/forma/` に書き出すと、群れの形 `forma` として使えます。

```bash
cd swarm && npm install                       # Sculta（sculta-3d）も入る
cd .. && python tools/make_forma.py           # forma/*.sculta → forms/forma/*.glb と forma.json
python tools/make_forma.py --names star,comet --preview   # 一部だけ作り直して、swarm/preview_forma.png に一覧
```

新しい形を足すときは、`forma/` に `名前.sculta` を置いて `make_forma.py` を実行します。書き方は `npx sculta spec`、または
[Sculta の README](https://github.com/wrong-nebula/sculta)。例（光の棘の玉）:

```text
# swarm: {"size": 0.9}
_spikes = cone(0.09, 0.0, 0.42, segs=8) | rot(0, 90, 0) | move(0.3, 0, 0) | radial(8)
star = sphere(0.2, segs=32) | add(_spikes)
  | mat("star_light", color=(1.0, 0.84, 0.55), emissive=(1.0, 0.62, 0.25), emissive_strength=3.0)
```

- 先頭の `# swarm: {...}` で群れでの扱いを決める。`size` は大きさ（1 = 魚と同じくらい）。`forward` を書くと（例 `"-x"`）、その軸を進む向きに向ける。書かなければ、ゆっくり回る
- 色・金属っぽさ・ツヤ・光る所（`mat(...)`）はそのまま使われる。Blender 用の書き出しにも入る
- 使うときは、変身のキーや「いろいろ」に `"forma"` を入れる。例 `morph.mix: ["fish", "planet", "forma"]`、`transition.form: "forma"`
- `forms/forma/` がないときは、仮の形（金色の正二十面体）になる

#### HY3D 3.6 で質感付きの立体を作る

[HY3D 3.6](https://www.tencentcloud.com/document/product/1300/86390)（Tencent の Hunyuan 3D）は、写真や文から、実写に近い質感（PBR）の立体を作るサービスです。
Tencent Cloud TokenHub の「API Key Management」で API キーを作り、環境変数 `HY3D_API_KEY` に入れて使います（料金はそのアカウントにかかる）。

```bash
python tools/hy3d.py --name brass_sun --image sun_photo.jpg            # 写真から（質感が写真に近くなる。いちばん確実）
python tools/hy3d.py --name meteor_hy --prompt "布满气孔的玄武岩陨石，粗糙表面，真实质感"   # 文から（中国語が推奨）
python tools/make_forma.py                                              # 群れに入れる
```

- できた立体は `forma/<名前>.glb` と設定の `forma/<名前>.json`（`size`・`forward`）に保存され、Sculta の立体と同じ `forma` の形として使える
- 群れなら面数は数万（既定 `--faces 40000`）、テクスチャは 2k（既定）で十分。画面いっぱいの寄りは `--faces 200000 --tex 4k`
- 写真の光と影は、既定ではテクスチャから抜く（どの照明にも合う）。残すなら `--bake-lighting`
- 前・後ろ・横の写真があると形がより正確になる（`--view back=URL` など。写真は URL で渡す）
- 一度に動かせるのは 3 件まで。途中で止めても、表示された id を `--job` に渡せば結果を取りに行ける（24 時間）
- ほかのソフトで作った `.glb` も、`forma/` に置けば同じように使える（設定は同じ名前の `.json`）

Claude Code から Sculta を直接使う（形を作りながら確かめる）なら、リポジトリのフォルダで次を 1 回実行して MCP サーバーを足します:

```bash
claude mcp add sculta -- npx -y -p sculta-3d@0.4.6 sculta-mcp
```

### 演奏シーンの背景に混ぜる

赤・オレンジの照明の演奏シーン（歌・ギターのアップ）の奥に、魚と惑星をぼかして漂わせる例です。
`presets/sundance_performance_bg.json` が見た目の初期値（数 90・奥を左へ流れる川・f2.8 で奥をぼかす・赤い太陽と霞・惑星 → 魚 → 混ざる）。

1. カメラを合わせる。三脚のアップなら **固定カメラ**（高さ 1.5 m・傾き 0・焦点距離はレンズに合わせる・距離 1.3 m くらい）。動くカットはトラッキング
2. プリセットを読み込み、太陽の色・強さと霞の色をそのカットの照明に寄せて、`fish_####.png` を書き出す（重なりを分けない）
3. 人・マイク・楽器のマットを作る（アップは `person_matte.py` より Resolve のマジックマスクなどが確実）
4. 重ねる:

```bash
python tools/composite.py perf.mp4 --layers fish_png --matte matte --behind \
    --match 0.8 --soften 1.2 --grain 0.02 --out check.mp4
```

| オプション | 内容 |
| --- | --- |
| `--behind` | 群れを全部、マットの白い所（人・楽器）の後ろに回す |
| `--match 0〜1` | 群れの色味と黒の浮きを、そのフレームの実写に寄せる（照明の色が強いカットは 0.6〜0.9） |
| `--soften` | 群れを実写の柔らかさに合わせてぼかす（ピクセル） |
| `--grain` | 群れに実写のような粒を足す（0.01〜0.03） |
| `--luma-key 下,上` | 実写の明るい所を手前とみなして隠す。背景が真っ暗なカット向け（背景のカーテンや壁が照明で明るいと、そこでも隠れてしまう） |

## Blender で仕上げる（演奏シーンなど）

ページで作った群れ・変身・トランジションを、そのまま Blender のシーンに持っていけます。
Cycles の本物の影・映り込み・ピントのボケ・モーションブラーで仕上げたいカット（演奏シーンのアップなど）に。

1. 実写を `tracking_composite.py` でトラッキングして、カメラの JSON を書き出す（[README](../README.md)）
2. このページでそのカメラを読み込み、群れ・変身・トランジションを作る
3. **Blender 用に書き出す** → `swarm_bake.json` と `swarm_forms.glb`（同じフォルダに置く）
4. トラッキングした .blend に読み込む:

```bash
# 読み込んで保存（カメラはトラッキングしたものをそのまま使う）
blender shot.blend --background --python swarm/blender_import.py -- swarm_bake.json --save shot_swarm.blend

# 演奏者の後ろを回らせる: 人のマットで、人より奥の物を隠す
python tools/person_matte.py shot.mp4 --out matte
blender shot.blend --background --python swarm/blender_import.py -- swarm_bake.json --matte matte --save shot_swarm.blend

# そのまま透明背景の PNG 連番（fish_####.png）までレンダリング → tools/composite.py の --layers に使える
blender shot.blend --background --python swarm/blender_import.py -- swarm_bake.json --matte matte --render fish_png/
```

ブラウザを開かずに書き出すなら: `node render_headless.cjs --camera camera.json --settings swarm-settings.json --out bake --bake`

Blender の画面から使うなら、`blender_import.py` を **編集 > プリファレンス > アドオン > ディスクからインストール** で入れて、
**ファイル > インポート > Fish Swarm (.json)**。

| 読み込まれる物 | 内容 |
| --- | --- |
| 魚 | Fish Kit の形（`kit/fish/*.glb`）に、泳ぐくねり（ジオメトリノード「Swarm Swim」）。ページと同じ動き |
| 惑星・骨・仮面 | ページと同じ形・模様。形が切り替わるフレーム、コマ打ちもそのまま |
| カメラ | シーンにカメラがなければ作る（固定カメラのカット用。ページのピントのボケも） |
| 太陽・空 | シーンに光がなければ、ページの太陽の向き・空の色で作る |
| 人の後ろに回す板（`--matte`） | カメラに貼り付いた見えない板。人のマットが白いところで、板より奥の物を隠す |

- 魚の数 × 使った形の数だけオブジェクトができます（500 匹で 4 つの形なら約 2,000 個）。形どうしはメッシュを共有するので軽い
- 霞（遠くが色に溶ける）はページだけの効果です。Blender ではワールドの「ミスト」やボリュームで足してください
- 光は実写に合わせて調整を。トラッキングしたシーンの太陽・影を受ける床（シャドウキャッチャー）はそのまま使われます

## 5. 実写に重ねる

**ffmpeg**（元の音声もそのまま残す。`-framerate` は実写と同じにする。29.97fps なら `30000/1001`）:

```bash
ffmpeg -i footage.mp4 -framerate 30 -start_number 1 -i fish_png/fish_%04d.png \
  -filter_complex "[0:v][1:v]overlay=format=auto:shortest=1,format=yuv420p[v]" \
  -map "[v]" -map 0:a? -c:v libx264 -crf 16 -preset slow -c:a copy footage_fish.mp4
```

**DaVinci Resolve / After Effects / Premiere**: 実写の上のトラックに PNG 連番を置くだけ（アルファ付きで読み込まれる）。
色合わせ・ボケ・グレインを足すならこちらが便利です。

## MV で本物っぽく見せるコツ

- **人の前を魚が横切る／人の後ろを魚が通る**: 魚は常に実写より手前に描かれます。
  人の後ろを通らせたいときは **手前と奥に分けて書き出す** をオンにして、奥の魚だけを人の切り抜きで隠します（4. の「人のまわりを回らせる」）
- **ピント**: 「ピントのボケ」で、カメラの近くの魚は自動でボケます。実写の背景もボケているなら、F 値を小さくすると奥の魚も少しボケる
- **色**: 魚が実写より鮮やかすぎることが多いので、魚のレイヤーだけ彩度とコントラストを少し下げる
- **光の向き**: 実写の影の向きに太陽を合わせるだけで、なじみ方が大きく変わる
- **ノイズ**: 実写にノイズがあれば、魚のレイヤーにも同じくらいのグレインを足す

## ファイル

| ファイル | 内容 |
| --- | --- |
| `index.html` | プレビュー・調整・書き出しのページ |
| `swarm.js` | カメラの読み込み、群れのシミュレーション、描画 |
| `config.js` | 設定の初期値 |
| `environment.js` | 背景の差し替え（海の中: 水・砂・岩・海藻・光・漂う粒） |
| `forms.js` | 変身の形（惑星・骨・仮面・Forma の立体）。`forms/` の質感と `forms/forma/` の立体を読み込む |
| `forms/` | 惑星と仮面の質感（`tools/make_forms.py` で作る） |
| `forma/` | Forma（Sculta）のスクリプトと、HY3D などで作った `.glb`（`tools/make_forma.py` で `forms/forma/` にまとめる） |
| `bake.js` | Blender 用の書き出し（動き・形・カメラ） |
| `blender_import.py` | Blender への読み込み（アドオン兼コマンドライン） |
| `setup.py` | three.js と Fish Kit の魚をダウンロード（`vendor/`・`kit/` に入る） |
| `render_headless.cjs` | ブラウザを開かずに PNG 連番を書き出す |
