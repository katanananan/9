# Record Scout — ディグしながら一瞬で相場チェック、仕入れから販売まで

中古レコード店でエサ箱を掘りながら、AI グラスでレコードを見ると

1. **一瞬で速報** — Claude がタイトル・品番・帯・値札を読み、知識と Discogs から相場の見当を出す（数秒）
2. **相場を確定** — 見込みのある盤だけ、ヤフオク落札・メルカリ・Discogs・eBay を Web 検索で調べる（同じ盤は保存済みの相場で即答）
3. **買うか判定** — 販路ごとに「売値 − 手数料 − 送料 − 仕入れ値」を出し、**買い ◎ / 要確認 △ / 見送り ×**
4. **「買った」で在庫へ** — そのまま仕入れ記録
5. **販売まで** — 出品文（ヤフオク・メルカリ・eBay 用）を作り、Discogs に出品、売れたら利益を記録して収支・帳簿 CSV

結果を待たずに次々スキャンできます（同時に 3 枚まで査定）。「ディグ開始」で数秒ごとに自動で撮り続けることもできます。

```
 ボタン/「査定」/ 連続スキャン
        │
        ▼
 ① 読み取り＋速報（数秒） ──▶ グラスに「速報: 買い候補？ +¥2,450」
        │                       明らかに儲からない盤はここで終了（見送り？）
        ▼
 ② 相場の確定（保存済みなら即、無ければ Web 検索 30 秒〜1 分）
        │
        ▼
 ③ 販路ごとの利益 → 買い ◎ なら古い盤でも割り込んで表示＋声で通知
        │
        ▼
 「買った」→ 在庫 → 出品文・Discogs 出品 → 売れた → 収支 / CSV
```

### グラスの表示

```
#7 Solid State Survivor                     ← 速報（数秒）
Yellow Magic Orchestra LP…
店頭 ¥2,800 速報~¥6,000
速報: 買い候補？ +¥2,450 相場を調査中…
```

```
#7 買い ◎ +¥5,132                            ← 確定
Solid State Survivor
Yellow Magic Orchestra LP…
店頭¥2,800→eBay¥9,800
利益率183%・確度高・売れ行き速い
```

```
#8 見送り？ −¥2,450                          ← 見込みなし（Web 検索は省略）
FOR YOU
山下達郎 LP 日本盤 帯付 RAL-8801
店頭¥6,800→ヤフオク¥5,000
利益率−36%・速報で判定
```

読み上げ（画面のないグラス、または「買い」のとき）: 「買いです！Solid State Survivor、eBayで利益およそ5132円。」

### スマホの画面

MentraOS アプリの Webview、または `npm run web` で開く画面です。

- **ディグ** — スキャン結果が速報 → 確定の順に流れてくる。販路別の利益表、根拠（落札・出品のリンク）、「買った」「詳しく調べる」
- **在庫** — 盤の状態（Discogs の等級）・メモ・仕入れ値の修正、**出品文を作る**（コピーボタン付き）、**Discogs に出品**、「出品した」「売れた」の記録
- **収支** — 確定利益・売上・利益率・平均販売日数、在庫の見込み利益、販路別の実績、**帳簿 CSV**（Excel 用）

<img src="docs/phone-screen-sample.png" width="320" alt="スマホ画面の例（サンプルデータ）">

---

## 対応するグラス

[MentraOS](https://mentra.glass/os) の SDK で作っています。**カメラ付き**のグラスが必要です。

| グラス | カメラ | 画面 | 動き |
| --- | --- | --- | --- |
| **Mentra Live** | ○ | × | 撮影 → 結果を**読み上げ** |
| カメラ＋画面つきの MentraOS グラス | ○ | ○ | 撮影 → 結果を**表示**（「買い」は声でも） |
| Even Realities G1 / Vuzix Z100 | × | ○ | カメラが無いので単体では撮影できません |

グラスがなくても **iPhone などのスマホのブラウザで同じことができます**（下の「iPhone で使う」）。

---

## 準備

- Node.js 20 以上
- **Claude の認証**（どちらか）
  - 自分の PC で動かすなら: `ant auth login`（ブラウザで Claude Console にサインイン。API キーの発行は不要）
  - サーバーで動かすなら: [console.anthropic.com](https://console.anthropic.com) で API キーを発行し `.env` の `ANTHROPIC_API_KEY` に
- （任意）**Discogs 個人アクセストークン** — [discogs.com/settings/developers](https://www.discogs.com/settings/developers)。
  Discogs の出品最安値を速報に使い、在庫から Discogs に出品できるようになります

```bash
cd record-scout
npm install
cp .env.example .env      # 必要な値を書き込む
ant auth login            # または .env に ANTHROPIC_API_KEY
```

> Claude Code の中で `ant auth login` を実行する場合: Claude Code が自分の `/login` の期限切れを警告していたら、
> 先に `/login` をやり直してください。そのままだと Claude Code がこのサインインに切り替わり、
> それまでの会話が Console の組織に送られて課金されることがあります。

## iPhone で使う（グラスなし）

iPhone だけでは動かないので、**Mac か PC でサーバーを動かし、iPhone の Safari で開きます**。

### 1. Mac / PC で起動

```bash
npm run web
```

ターミナルに **QR コード** が出るので、iPhone の標準カメラで読み取って Safari で開きます
（iPhone と Mac/PC は**同じ Wi-Fi** に）。初回に Mac が「受信接続を許可しますか？」と聞いてきたら「許可」。

開けないとき: ゲスト Wi-Fi や VPN だと端末どうしがつながらないことがあります。表示された `http://192.168.x.x:3000/` を直接入力しても同じです。

### 2. 使い方

1. 上の「店」に今いる店名を入れる（任意）
2. 「📷 撮って査定」→ カメラが開くので、**値札とジャケットが両方写るように**撮る
3. 数秒で速報、30 秒〜1 分で確定。待たずに次の盤を撮って OK
4. 「買い ◎」なら「買った」→ 在庫タブで出品文づくり・売却の記録

Safari の共有ボタン →「ホーム画面に追加」で、アプリのように全画面で開けます。

### 3. お店で使う（家の Wi-Fi の外から）

家の Mac/PC を起動したまま、[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) で外から開けるようにします（アカウント不要）。

```bash
brew install cloudflared                          # Windows: winget install --id Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:3000    # https://○○○.trycloudflare.com が表示される
```

別のターミナルで、表示された URL を `PUBLIC_URL` に入れて起動します。

```bash
PUBLIC_URL=https://○○○.trycloudflare.com npm run web
```

**合言葉（token）が自動で作られ、QR コードに入ります**。QR を読んで開けば、そのまま外でも使えます（合言葉なしの人は使えません）。

- トンネルの URL と自動の合言葉は起動のたびに変わります。合言葉を固定したいときは `.env` に `WEB_ACCESS_TOKEN=好きな合言葉`
- Mac/PC がスリープすると止まります
- ngrok など他のトンネルでも同じです（`PUBLIC_URL` にその URL を）

## グラスで使う（MentraOS）

1. スマホに MentraOS アプリを入れてグラスをつなぐ（[mentra.glass/install](https://mentra.glass/install)）
2. [ngrok](https://ngrok.com/) で固定 URL を作る（`ngrok http --url=<固定URL> 3000`）
3. [console.mentra.glass](https://console.mentra.glass/) で **Create App**
   - Package name: 例 `com.yourname.recordscout`
   - Public URL: ngrok の固定 URL
   - **Permissions に Camera と Microphone を追加**
   - Webview URL: `/webview`（スマホの ディグ / 在庫 / 収支 画面）
4. `.env` に `PACKAGE_NAME` と `MENTRAOS_API_KEY` を書く
5. 起動

```bash
npm start          # 開発中は npm run dev（保存で再起動）
```

6. MentraOS アプリで Record Scout を起動 → 準備完了の表示が出たらディグ開始

### 操作

| 操作 | 動き |
| --- | --- |
| ボタン（短押し） | 1 枚撮って査定 |
| ボタン（長押し） | 連続スキャンの開始 / 停止 |
| 「査定」「いくら」「相場」「値段」「チェック」 | 1 枚撮って査定 |
| 「ディグ開始」「連続スキャン」 | 数秒ごとに自動で撮影・査定（同じ盤は 1 分間は調べ直さない、レコードが写っていなければ黙っている） |
| 「ストップ」「ディグ終了」 | 連続スキャンを止めて、枚数と「買い」の数を表示 |
| 「買った」「購入」「仕入れ」 | 直近 15 分の「買い」の盤（無ければ直近 15 分で最後に撮った盤）を在庫に登録 |
| 「もう一回」「もう一度」 | 直前の結果をもう一度表示・読み上げ |

コツ:

- **値札とジャケット（できれば帯・背の品番）が両方写る**ように、顔の正面 30〜40cm に持つ
- 店名はスマホ画面の「店」に入れておくと、スキャンと仕入れ記録に残ります
- 撮った盤は結果を待たずに次へ。画面には一番新しい盤が出て、**「買い」だけは古い盤でも割り込んで知らせます**

## 写真ファイルで試す（コマンドライン）

```bash
npm run appraise -- photo1.jpg photo2.jpg   # 判定・販路別の利益・根拠を表示
npm run appraise -- photo.jpg --json        # 全データを JSON で
```

---

## 仕入れ判定（安いなら買い）

販路ごとに

```
利益 = 売値（その販路の相場の中央値） − 手数料（売値 × 手数料率） − 送料など − 仕入れ値（税抜の値札は税込に換算）
利益率 = 利益 ÷ 仕入れ値
```

を出し、一番儲かる販路で判定します。

| 判定 | 条件（既定） |
| --- | --- |
| **買い ◎** | 利益 ≥ `MIN_PROFIT`（1,500 円）かつ 利益率 ≥ `MIN_ROI`（30%）、相場の確度が「低」でなく、売れ行きが「遅い」でない |
| **要確認 △** | 利益が目標の半分以上（確度が低い・売れ行きが遅い「買い」もここ） |
| **見送り ×** | それ以外 |

相場の下限で売れたときの利益（下振れ）も表示します。

### 販路ごとのコスト（既定値・目安）

| 販路 | 手数料率 | 送料など | 想定 |
| --- | --- | --- | --- |
| ヤフオク | 10% | 150 円 | 送料は落札者負担、梱包材のみ |
| メルカリ | 10% | 900 円 | 送料込みで出品 |
| Discogs | 12% | 150 円 | 販売手数料＋決済手数料、送料は購入者負担 |
| eBay | 16% | 300 円 | 各種手数料の合計、送料は購入者負担 |

**手数料は会員種別・カテゴリ・時期で変わります。** 必ず各サービスの最新の料金を確認して
`.env` の `CHANNEL_COSTS=yahoo:0.10:150,mercari:0.10:900,...`（販路:手数料率:固定費）で直してください。

### 速報と確定

| | 速報 | 確定 |
| --- | --- | --- |
| 根拠 | Claude の知識による見当＋Discogs 出品最安値 | Web 検索（落札・売り切れ価格を優先）による中央値と販路別の相場 |
| 時間 | 数秒 | 30 秒〜1 分（同じ盤を 14 日以内に調べていれば即） |
| 表示 | 買い候補？ / 微妙 / 見送り？ | 買い ◎ / 要確認 △ / 見送り × |

`RESEARCH_MODE=promising`（既定）では、**相場の見当を 1.5 倍に甘く見ても目標利益（`MIN_PROFIT`）に届かない盤は Web 検索を省きます**。
速くて Claude の利用料も抑えられますが、Claude の見当が外れているレア盤を見逃すことがあります。
気になる盤はスマホの「詳しく調べる」で後から調べられます。全部調べたいときは `RESEARCH_MODE=all`。

相場の調べ方（`src/research.ts`）:

- **同じ盤**（品番・国・帯の有無・オリジナル／再発）の価格だけを使う。見つからないときは近い盤で推定し、確度「低」と注意書き
- **実際に売れた価格を優先**（ヤフオク落札、メルカリ売り切れ、Discogs 販売履歴、eBay sold）
- 販路ごとの相場（帯付き日本盤は eBay・Discogs で高く売れることが多い）と売れ行きの速さ
- 外貨は円に換算、送料・セット売り・極端な外れ値は除く

## 販売まで

1. **買った** — グラスで「買った」、またはスマホのディグ画面の「買った」。値札が読めなかった盤は仕入れ値を入力
2. **状態を入れる** — 在庫 → 盤・ジャケットの状態（Discogs の等級 M〜P）、帯・インサート、キズや試聴の有無のメモ
3. **出品文を作る** — Claude が販路ごとの出品価格（相場の中央値付近、オークションは開始価格も）、
   ヤフオク（65 文字）・メルカリ（40 文字）のタイトル、日本語の説明文、ハッシュタグ、eBay 用の英語タイトル・説明、
   Discogs のコメント、撮るべき写真、発送のメモを作ります。メモに無いこと（再生確認済みなど）は書きません
4. **出品**
   - **Discogs**: 在庫画面から直接出品（`DISCOGS_TOKEN` が必要）。**既定は下書き（Draft）** なので、Discogs の出品管理で確認してから公開してください。
     リリース ID は査定時に Discogs で見つけたもの。違う盤なら在庫画面で直してから出品
   - **ヤフオク・メルカリ・eBay**: 出品文をコピーして各アプリで出品し、「出品を記録」
5. **売れた** — 販路と売値（送料などの実費も直せる）を入れると、手数料を引いた利益が確定
6. **収支** — 確定利益・利益率・平均販売日数・販路別の実績。**帳簿 CSV** は仕入日・仕入先・品番・仕入値・売値・手数料・利益の一覧（Excel で開ける BOM 付き）

データは `DATA_DIR`（既定 `data/`）に JSON で保存されます（`scans.json` / `inventory.json` / `price-cache.json` / `settings.json`）。

## 設定（.env）

| 変数 | 既定 | 内容 |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | Claude API キー（`ant auth login` 済みなら不要） |
| `PACKAGE_NAME` / `MENTRAOS_API_KEY` | — | MentraOS で使うとき必須 |
| `PORT` | 3000 | 待ち受けポート |
| `MIN_PROFIT` / `MIN_ROI` | 1500 / 0.3 | 「買い」にする最低利益と最低利益率 |
| `CHANNEL_COSTS` | 上の表 | 販路ごとの `販路:手数料率:固定費`（カンマ区切り） |
| `RESEARCH_MODE` | promising | promising: 見込みのある盤だけ Web で調べる / all: 全部 |
| `PRICE_CACHE_DAYS` | 14 | 同じ盤の相場を使い回す日数（0 で使い回さない） |
| `DISCOGS_TOKEN` | — | Discogs の個人アクセストークン（任意） |
| `DISCOGS_LISTING_STATUS` | Draft | Discogs 出品の既定: Draft（下書き）/ For Sale（すぐ販売） |
| `CURRENCY` / `MARKET_COUNTRY` | JPY / JP | 相場の通貨と検索地域 |
| `CLAUDE_MODEL` | claude-opus-5-5 | 使う Claude モデル |
| `CLAUDE_FALLBACKS` | default | Claude が誤って断ったとき別モデルで自動再試行（off で無効） |
| `MAX_WEB_SEARCHES` | 6 | 1 回の相場調査での Web 検索の上限（多いほど正確・遅い・高い） |
| `PHOTO_SIZE` | large | グラスの撮影サイズ（small / medium / large / full） |
| `CONCURRENCY` | 3 | 同時に査定する枚数 |
| `DIG_INTERVAL_MS` | 5000 | 連続スキャンの撮影間隔（ミリ秒） |
| `SPEAK` | auto | 読み上げ: auto（画面のないグラスだけ）/ always / never |
| `ALERT_SPEAK` | on | 画面のあるグラスでも「買い」は声で知らせる |
| `VOICE_LANGUAGE` | ja-JP | 音声コマンドの言語 |
| `VOICE_TRIGGERS` ほか | 上の「操作」 | 音声コマンド（`REPEAT_` / `BOUGHT_` / `DIG_START_` / `DIG_STOP_TRIGGERS`） |
| `DATA_DIR` | data | 履歴・在庫・相場キャッシュの保存先 |
| `WEB_ACCESS_TOKEN` | — | `npm run web` を公開するときの合言葉 |
| `PUBLIC_URL` | — | トンネルで外に出すときの URL（QR コードに使い、合言葉が無ければ自動で作る） |

## API

スマホ画面が使っている API です。`npm run web` では `?token=合言葉` か `X-Access-Token` ヘッダー、
MentraOS で動かしているときは Webview のログインで本人のデータだけを扱います。

| メソッド・パス | 内容 |
| --- | --- |
| `POST /api/appraise` | 画像そのもの（`Content-Type: image/jpeg` など）を送ると、進捗を NDJSON で返す |
| `GET /api/scans` | スキャン履歴（仕入れ済みかどうか付き） |
| `POST /api/scans/:id/research` | 速報だけの盤を Web で調べ直す |
| `POST /api/scans/:id/buy` | 仕入れに登録（`{"price": 2800}` で仕入れ値を指定） |
| `GET /api/inventory?status=stock\|listed\|sold` | 在庫一覧 |
| `GET` / `PATCH` / `DELETE /api/inventory/:id` | 在庫の取得・状態や仕入れ値の修正・削除 |
| `POST /api/inventory/:id/listing` | 出品文を作る |
| `POST /api/inventory/:id/discogs` | Discogs に出品（`{"price": 8800, "status": "Draft"}`） |
| `POST /api/inventory/:id/listed` | 自分で出品したことを記録（`{"channel": "yahoo", "price": 7500}`） |
| `POST /api/inventory/:id/sold` | 売れたことを記録（`{"channel": "ebay", "price": 9800, "fixedCost": 300}`） |
| `GET /api/stats` / `GET /api/export.csv` | 収支 / 帳簿 CSV |
| `GET` / `PUT /api/settings` | 今いる店（`{"shop": "下北沢 A店"}`）と判定の設定 |

```bash
curl -N -H "Content-Type: image/jpeg" --data-binary @photo.jpg "http://localhost:3000/api/appraise?token=合言葉"
```

```
{"stage":"recognizing"}
{"stage":"quick","recognition":{"title":"Solid State Survivor","shop_price":2800,...},"quick":{"label":"買い候補？",...}}
{"stage":"researching",...}
{"stage":"done","appraisal":{"deal":{"decision":"buy","label":"買い ◎","best":{"channel":"ebay","profit":5132,...}},...}}
```

## しくみ（ファイル）

| ファイル | 役割 |
| --- | --- |
| `src/glasses.ts` | MentraOS アプリ本体（ボタン・音声、連続スキャン、表示／読み上げ、「買った」） |
| `src/appraise.ts` | 査定の流れ（読み取り → 速報 → キャッシュ or 相場調査 → 判定） |
| `src/recognize.ts` | 写真からレコード・値札・相場の見当を読む（Claude の画像認識・構造化出力） |
| `src/research.ts` | Web 検索で相場を調べ、`report_market_price` ツールで構造化して受け取る |
| `src/deal.ts` | 販路ごとの利益と「買い / 要確認 / 見送り」 |
| `src/priceCache.ts` | 同じ盤の相場の使い回し |
| `src/inventory.ts` | 在庫・出品・売却・収支・CSV |
| `src/listing.ts` | 出品文を作る（Claude の構造化出力） |
| `src/discogs.ts` | Discogs API（検索・相場・出品） |
| `src/services.ts` / `src/store.ts` | グラスとスマホ画面が共有するデータ（JSON ファイル保存） |
| `src/format.ts` | グラスの表示文・読み上げ文 |
| `src/web/` | スマホ画面と API |

```bash
npm test           # テスト
npm run typecheck  # 型チェック
```

## 注意

- **中古品を仕入れて繰り返し売るなら、古物営業法の「古物商許可」が必要になる場合があります。** 管轄の警察署で確認してください。
  利益は確定申告の対象になることもあります（帳簿 CSV を活用してください）。ここに書いたことは法的・税務的な助言ではありません。
- 相場は Web 上の公開情報からの**推定**、手数料は**目安**です。確度「低」や「速報」の判定は参考程度に、最後は自分の目で。
- 値札や品番が小さい・斜め・反射していると読み違えることがあります。仕入れ値は在庫画面で直せます。
- Claude の利用料: 1 枚につき読み取り 1 回（画像）、見込みのある盤だけ相場調査 1 回（Web 検索 数回）。出品文は 1 回。
  連続スキャンは撮る枚数が増えるので、`DIG_INTERVAL_MS` や `RESEARCH_MODE` で調整してください。
- Discogs への出品は既定で**下書き**です。公開前に Discogs で状態・価格・送料設定を確認してください。
- **店内での撮影はお店のルールに従ってください。** 撮影禁止のお店もあります。連続スキャン中も周りのお客さんが写り込まないように。
