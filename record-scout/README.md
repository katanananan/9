# Record Scout — レコードを見るだけで相場がわかる AI グラスアプリ

中古レコード店でレコードを手に取り、グラスのボタンを押すか「**査定**」「**これいくら？**」と言うと、

1. グラスのカメラで撮影
2. **タイトル・アーティスト・品番・帯の有無・値札の価格**を Claude が読み取る
3. **ヤフオク落札相場・Discogs・メルカリ・eBay・ディスクユニオン**などを Web 検索して相場を調べる
4. 店頭価格と比べて「**激安 / お買い得 / 相場並み / やや高い / 割高**」を判定

して、グラスに表示（画面のないグラスは読み上げ）します。

```
ボタン or「査定」 ─▶ 撮影 ─▶ ① 読み取り（数秒） ─▶ ② 相場調査（Web 検索 30 秒〜1 分） ─▶ 判定・表示
                              タイトル・品番・値札        落札価格を優先して中央値を出す
```

### グラスの表示

```
FOR YOU                              ← 読み取り直後
山下達郎 LP 日本盤 帯付 RAL-8801
店頭 ¥6,800
相場を調べています…
```

```
FOR YOU                              ← 結果
山下達郎 LP 日本盤 帯付 RAL-8801
相場 ¥5,000〜¥11,000（中 ¥7,500）
店頭 ¥6,800 → 相場並み ○
差額 +¥700・確度 中
```

読み上げ（画面のないグラス）: 「相場はおよそ7500円。店頭6800円なので、相場並みです。」

スマホ側の画面（MentraOS アプリの Webview、または `npm run web`）では、根拠にした落札・出品のリンク、
再発盤との混同などの注意点、査定履歴が見られます。

<img src="docs/phone-screen-sample.png" width="320" alt="スマホ画面の例（サンプルデータ）">

---

## 対応するグラス

[MentraOS](https://mentra.glass/os) の SDK で作っています。**カメラ付き**のグラスが必要です。

| グラス | カメラ | 画面 | 動き |
| --- | --- | --- | --- |
| **Mentra Live** | ○ | × | 撮影 → 結果を**読み上げ** |
| カメラ＋画面つきの MentraOS グラス | ○ | ○ | 撮影 → 結果を**表示** |
| Even Realities G1 / Vuzix Z100 | × | ○ | カメラが無いので単体では撮影できません |

グラスがなくても **スマホのブラウザで同じ査定を試せます**（下の「スマホで試す」）。

> Ray-Ban Meta など MentraOS 以外のグラスでも、そのグラスのアプリから写真を
> `POST /api/appraise` に送れば同じ査定が使えます（下の「API」）。

---

## 準備

- Node.js 20 以上
- **Claude API キー** — [console.anthropic.com](https://console.anthropic.com) で発行
- （任意）**Discogs 個人アクセストークン** — [discogs.com/settings/developers](https://www.discogs.com/settings/developers)。
  入れると Discogs の出品最安値・出品数・「欲しい人」の数も判断材料になります

```bash
cd record-scout
npm install
cp .env.example .env      # ANTHROPIC_API_KEY などを書き込む
```

## スマホで試す（グラスなし）

```bash
npm run web
```

表示された `http://192.168.x.x:3000/` を同じ Wi-Fi のスマホで開き、「撮影して査定」を押します。

> インターネットに公開する（ngrok など）ときは `.env` に `WEB_ACCESS_TOKEN=好きな合言葉` を入れ、
> `https://…/?token=合言葉` で開いてください。合言葉なしだと誰でも API キーを使えてしまいます。

## グラスで使う（MentraOS）

1. スマホに MentraOS アプリを入れてグラスをつなぐ（[mentra.glass/install](https://mentra.glass/install)）
2. [ngrok](https://ngrok.com/) で固定 URL を作る（`ngrok http --url=<固定URL> 3000`）
3. [console.mentra.glass](https://console.mentra.glass/) で **Create App**
   - Package name: 例 `com.yourname.recordscout`
   - Public URL: ngrok の固定 URL
   - **Permissions に Camera と Microphone を追加**
   - Webview URL: `/webview`（スマホで履歴と根拠を見る画面）
4. `.env` に `PACKAGE_NAME` と `MENTRAOS_API_KEY` を書く
5. 起動

```bash
npm start          # 開発中は npm run dev（保存で再起動）
```

6. MentraOS アプリで Record Scout を起動 →「Record Scout ボタン or 査定で撮影」と出たら準備完了

### 操作

| 操作 | 動き |
| --- | --- |
| グラスのボタンを押す | 撮影して査定 |
| 「査定」「いくら」「相場」「値段」「チェック」を含む言葉 | 撮影して査定 |
| 「もう一回」「もう一度」 | 直前の結果をもう一度表示・読み上げ |

コツ: **値札とジャケット（できれば帯・背の品番）が両方写る**ように、レコードを顔の正面 30〜40cm に持つ。

## 写真ファイルで試す（コマンドライン）

```bash
npm run appraise -- photo.jpg          # グラス表示・読み上げ・根拠を表示
npm run appraise -- photo.jpg --json   # 全データを JSON で
```

---

## 判定の基準

店頭価格（税抜の値札は税込に換算）を、相場の**中央値**で割った比率で判定します。

| 店頭 ÷ 相場 | 判定 |
| --- | --- |
| 0.7 以下（または相場の下限より安い） | 激安 ◎◎ |
| 0.9 以下 | お買い得 ◎ |
| 1.1 以下 | 相場並み ○ |
| 1.35 以下 | やや高い △ |
| それより上 | 割高 × |

相場の調べ方（`src/research.ts` のプロンプト）:

- **同じ盤**（品番・国・帯の有無・オリジナル／再発）の価格だけを使う。見つからないときは近い盤で推定し、確度「低」と注意書きを付ける
- **実際に売れた価格を優先**（ヤフオク落札、メルカリ売り切れ、Discogs 販売履歴、eBay sold）。次に出品中・店頭価格
- 外貨は円に換算、送料・セット売り・極端な外れ値は除く
- 「状態が良い（VG+/EX、盤B 以上）単品」の中央値を相場とする

判定のしきい値は `src/verdict.ts`、プロンプトは `src/recognize.ts` / `src/research.ts` で変えられます。

## 設定（.env）

| 変数 | 既定 | 内容 |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | Claude API キー（必須） |
| `PACKAGE_NAME` / `MENTRAOS_API_KEY` | — | MentraOS で使うとき必須 |
| `PORT` | 3000 | 待ち受けポート |
| `DISCOGS_TOKEN` | — | Discogs の個人アクセストークン（任意） |
| `CURRENCY` / `MARKET_COUNTRY` | JPY / JP | 相場の通貨と検索地域 |
| `CLAUDE_MODEL` | claude-opus-5-5 | 使う Claude モデル |
| `MAX_WEB_SEARCHES` | 6 | 1 回の査定での Web 検索の上限（多いほど正確・遅い・高い） |
| `PHOTO_SIZE` | large | グラスの撮影サイズ（small / medium / large / full） |
| `VOICE_TRIGGERS` | 査定,いくら,相場,値段,チェック | 査定を始める言葉 |
| `REPEAT_TRIGGERS` | もう一回,もう一度,もういっかい | 直前の結果を繰り返す言葉 |
| `VOICE_LANGUAGE` | ja-JP | 音声コマンドの言語 |
| `SPEAK` | auto | 読み上げ: auto（画面のないグラスだけ）/ always / never |
| `CLAUDE_FALLBACKS` | default | Claude が誤って断ったとき別モデルで自動再試行（off で無効） |
| `WEB_ACCESS_TOKEN` | — | `npm run web` を公開するときの合言葉 |
| `HISTORY_FILE` | data/history.json | 査定履歴の保存先 |

## API

`POST /api/appraise` に画像そのもの（`Content-Type: image/jpeg` など）を送ると、
進捗が 1 行 1 JSON（NDJSON）で返ってきます。

```bash
curl -N -H "Content-Type: image/jpeg" --data-binary @photo.jpg "http://localhost:3000/api/appraise?token=合言葉"
```

```
{"stage":"recognizing"}
{"stage":"recognized","recognition":{"artist":"山下達郎","title":"FOR YOU","shop_price":6800,...}}
{"stage":"researching",...}
{"stage":"done","appraisal":{"market":{"typical":7500,...},"verdict":{"label":"相場並み ○",...}}}
```

`GET /api/history` で履歴。MentraOS で動かしているときは、MentraOS の Webview からのログインで本人の履歴だけを返します。

## しくみ（ファイル）

| ファイル | 役割 |
| --- | --- |
| `src/glasses.ts` | MentraOS アプリ本体（ボタン・音声 → 撮影 → 表示／読み上げ） |
| `src/appraise.ts` | 査定の流れ（読み取り → Discogs → 相場調査 → 判定） |
| `src/recognize.ts` | 写真からレコードと値札を読む（Claude の画像認識・構造化出力） |
| `src/research.ts` | Web 検索で相場を調べ、`report_market_price` ツールで構造化して受け取る |
| `src/discogs.ts` | Discogs API（任意） |
| `src/verdict.ts` | 店頭価格と相場の比較 |
| `src/format.ts` | グラスの表示文・読み上げ文 |
| `src/web/` | スマホ画面と API |

```bash
npm test           # テスト
npm run typecheck  # 型チェック
```

## 注意

- 相場は Web 上の公開情報からの**推定**です。確度「低」のときは参考程度に。
- 値札や品番が小さい・斜め・反射していると読み違えることがあります。スマホ画面で読み取り結果を確認できます。
- 1 回の査定で Claude API（画像 1 枚＋Web 検索 数回）を使うので、その分の料金がかかります。`MAX_WEB_SEARCHES` を減らすと安く・速くなります。
- **店内での撮影はお店のルールに従ってください。** 撮影禁止のお店もあります。
