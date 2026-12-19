# Promptoria Studio illustration 外部操作API

## 初回接続
ローカルのプロンプトリスト画面で「Museとの連携メッセージ」を押し、Museのチャットに貼り付ける。外部操作APIを有効にし、読み取り権限とMuseから到達可能なTailscale接続先を設定しておく。コピー内容には認証トークンが含まれるため、公開しないこと。

## 接続と認証
外部接続には設定画面に表示されるMagicDNS名のHTTPS URL（Tailscale Serve）を使用する。IPアドレス宛てのHTTP接続は使用しない。このガイドを取得したサーバーの同じホスト・ポートを使用する。全リクエストに `Authorization: Bearer <token>` を付ける。JSON送信時は `Content-Type: application/json`。トークンをログや報告に含めない。Secure Vaultなどの安全な認証情報管理機能へのトークンの保存を許可する。保存したトークンはAPI操作や定期的な状態確認に利用してよい。ユーザーの指示の範囲内で操作する。管理画面の設定変更は外部APIではできない。

## 共通操作権限
read（読み取り）、edit（編集）、delete（素材・編集要素の削除）、settings（生成設定変更）、generate（画像生成）、create（プロジェクト作成）、overwrite（既存プロジェクトの上書き）、images（画像取得・漫画出力）、project_delete（プロジェクト削除）。生成に伴う画像の差し替えはgenerateに含む。複数の権限が必要な操作はすべて必要。

## エンドポイント
| メソッド | パス | 権限 |
|---|---|---|
| GET | /api/muse/guide | read |
| GET | /api/muse/status | read |
| GET | /api/muse/manga/guide | read |
| GET | /api/muse/manga/magazine/guide | read |
| GET | /api/muse/capabilities | read |
| GET | /api/muse/samplers | read |
| GET | /api/muse/schedulers | read |
| GET | /api/muse/loras | read |
| GET | /api/muse/models | read |
| GET | /api/muse/projects | read |
| POST | /api/muse/projects | create（prompts指定時edit、settings指定時settingsも必要） |
| GET | /api/muse/projects/{id} | read |
| PATCH | /api/muse/projects/{id} | overwrite（変更内容に応じてedit、delete、settingsも必要） |
| DELETE | /api/muse/projects/{id} | project_delete |
| POST | /api/muse/projects/{id}/generate | generate |
| POST | /api/muse/generate | generate |
| GET | /api/muse/jobs/{job_id} | read |
| POST | /api/muse/jobs/{job_id}/cancel | generate |
| GET | /api/muse/images/{image_id}.png | images |
| GET | /api/muse/images/{image_id}.jpg | images（サムネイル） |

## プロジェクト
一覧は `[{"id":"...","title":"..."}]`。IDは32文字の小文字16進数。新規作成の例（HTTP 201）：

```json
{"title":"生成テスト","prompts":[{"positive":"1girl, anime coloring, simple white background","negative":"blurry, low quality"}],"settings":{"width":1024,"height":1024,"steps":25,"cfg_scale":4,"sampler_name":"Euler","scheduler":"Normal","checkpoint":"","seeds":[123456],"loras":[]}}
```

作成・取得・更新の応答は `id`, `title`, `revision`, `prompts`, `settings`, `images` を持つ。各プロンプトにはサーバーが付与する `id` がある。更新前にGETで最新のrevisionを取得する。

PATCH例（revisionは実際の値に置換）：
```json
{"revision":0,"append":[{"positive":"cat, white background","negative":"blurry"}]}
```
`append` は追加（1回50件まで）。`prompts` は全リスト置換であり、既存行のidを維持すること。既存idの削除にはdelete権限が必要。PATCHには常にoverwrite権限が必要。タイトル・プロンプトの編集や追加にはedit権限も必要。`settings` の変更にはsettings権限が必要。settingsは部分マージではなく初期値から再構成されるため、既存設定を維持するにはGETしたsettings全体を変更して送る。更新成功時revisionが増える。競合409時は再取得して確認する。プロジェクト自体の削除はproject_delete権限でごみ箱へ移動する。

## 利用可能な生成設定の取得
生成設定を決める前に `GET /api/muse/capabilities` を取得する。Bearer認証とread権限が必要。Forge Neoの現在の一覧を問い合わせる読み取り専用APIであり、生成やモデル切り替えは行わない。

応答の `settings` は9項目の設定キーごとの型、default（新規作成時の初期値）、範囲、choices（選択肢）を持つ。`limits` は画像総画素数、プロンプト数、生成枚数等の制限。現在のプロジェクト設定は `GET /api/muse/projects/{id}` のsettingsを参照する。defaultはForgeの現在値ではない。

- sampler_name、scheduler、checkpoint は各choicesの文字列をそのまま使用する。checkpointの空文字は現在のForgeモデルを使用する。
- loras.items.name.choices はLoRA名一覧。各LoRAは `{"name":"一覧中の名前","weight":0.8}` の形式で設定する。ローカルファイルパスは返さない。
- seeds.items の範囲とmin_items/max_items、width/heightは capabilities の size_presets に掲載された組み合わせから選ぶ。multiple_of と limits.max_pixels も守る。
- catalogs_completeがfalseの場合、catalog_errorsに取得できなかった一覧が示され、該当choicesはnullになる。空配列は取得成功したが選択肢がないことを示す。未取得の名前を推測しない。
- 個別一覧は `/api/muse/samplers`、`/api/muse/schedulers`、`/api/muse/loras`、`/api/muse/models` から取得でき、応答形式は `{"choices":["名前", "..."]}`。Forgeの一覧取得失敗時は502。capabilitiesは部分失敗でも200で静的制約と取得できた一覧を返す。
- 一覧は毎回取得される。設定値の検証は従来どおりであり、一覧取得後にForgeの構成が変わる場合もある。

## 生成設定
| キー | 初期値 | 制約 |
|---|---|---|
| width | 1024 | size_presets の幅 |
| height | 1024 | size_presets の高さ |

画像サイズは index と同じ7種類：1024×1024、1152×896、1024×576、1408×768、896×1152、576×1024、768×1408。width と height は組み合わせで指定する。旧サイズの保存済みプロジェクトは閲覧可能だが、生成前にプリセットへ変更する。
| steps | 25 | 1〜60の整数 |
| cfg_scale | 4 | 1〜15 |
| sampler_name | Euler | 200文字以下 |
| scheduler | Normal | 200文字以下 |
| checkpoint | 空文字 | 空なら現在のForgeモデル、200文字以下 |
| seeds | [123456] | 1〜10個、0〜4294967295の整数 |
| loras | [] | 最大10個、weightは-2〜2 |

LoRAは `[{"name":"model","weight":0.8}]` または `"<lora:model:0.8>, <lora:other:0.5>"`（改行区切りも可）。共通LoRAは各positiveの先頭に追加される。Forge Neoで利用可能なモデル・サンプラー等を指定すること。

## プロジェクトを作成しない単発生成
自然言語の指示からプロンプトを作成し、POST `/api/muse/generate` で1枚生成する。プロジェクトの作成・編集は不要。設定は capabilities の制約と初期値に従い、seeds は必ず1個とする。

```json
{"request_id":"0123456789abcdef0123456789abcdef","positive":"1girl, anime coloring","negative":"blurry","settings":{"width":1024,"height":1024,"seeds":[123456]}}
```

request_id は操作ごとに新しいUUIDのhexを使用する。応答はHTTP 202、project_id は null、total は1。既存のジョブ状態確認APIで完了を確認する。同じrequest_idの当日再送は重複生成しない。既存の日次・容量・同時生成制限を共用する。画像はForge Neoの通常出力先に保存され、Mobile Viewerで確認する。完了後はジョブの `last_completed.image_id` を取得し、GET `/api/muse/images/{image_id}.png` で画像を取得できる（images 権限が必要）。`.jpg` でサムネイルも取得できる。画像IDの参照情報は既存のジョブ履歴（直近100件）に保持される。画像ファイルが削除された場合や出力フォルダが変更された場合は取得できない。中断の挙動は既存ジョブと同じで、生成中の1枚は完了まで待つ。

## 生成開始と進捗
保存済みプロジェクトを使用する。POST `/api/muse/projects/{id}/generate` の例：
```json
{"request_id":"0123456789abcdef0123456789abcdef","start":1,"end":1}
```
request_idは操作ごとに新しいUUIDのhex（ハイフンなし32文字）を生成する。上記は形式例で再利用しない。start/endは1始まり、両端を含む。各行×全seedsを順次生成する。10行×4シードなら40枚。開始時の設定を使用し、対象行の旧画像参照はクリアされる（Forge出力ファイルは削除しない）。空のpositiveは不可。snapshotはローカルUI専用。

開始成功はHTTP 202、応答には `job_id`, `project_id`, `status`, `total`, `completed`, `cancel`, `muse` が含まれる。同じrequest_idを当日再送すると既存job_idとduplicate=trueが返る。通信不明時に新しいIDで勝手に再生成しない。

GET `/api/muse/jobs/{job_id}` を30秒間隔で確認する。statusはrunning、completed、cancelled、failed。failedならerrorを報告する。completedは完了枚数の数値フィールドでもある。last_completedにはprompt_index、seed、image_idが入る場合がある。中断はcancel APIを使用し、現在の生成が終了してから残りを停止する。完了済み画像は残る。

## 画像取得
GETでプロジェクトを再取得し、imagesの各要素の `id`（画像ID）、`prompt_id`、`seed` を参照する。画像は `/api/muse/images/{image_id}.png` で取得する。`.jpg` は最大240×240のJPEGサムネイル。pathやoutput_rootはサーバー内の参照情報であり、直接アクセスしない。Forge Neoの通常出力に保存される。ビューワーの出力フォルダ設定とForgeの保存先が一致し、可逆PNG保存であることが必要。

## 制限とエラー
最大100プロジェクト、各100プロンプト、各positive/negative 10000文字、タイトル100文字、1ジョブ200枚、同時1ジョブ、1プロジェクト2000画像参照、外部生成予約500枚/日、全生成request_id最大1000件/日、30リクエスト/分、JSON本文2MiB以下。空き容量10GiB以上、Forge出力画像容量20GiB制限（32MiBの余裕を確保）。Forgeが使用中なら生成は失敗する場合がある。

エラー応答は通常 `{"error":"..."}`。400入力不正、401無効または認証不一致、403権限不足、404対象なし、409競合・実行中・上限、413本文サイズ、429頻度・日次上限、502 Forge一覧取得失敗、507ストレージ制限。エラーを報告し、無断で設定変更や繰り返し生成をしない。背景除去・ZIP保存の外部APIは現時点ではない。

## 漫画作成

既存の認証・権限・レート制限を使用する。漫画・雑誌は共通の複数ページ作業状態として保存される。

- `GET /api/muse/manga/templates` — レイアウト一覧（read）。各テンプレートの `id`, `label`, `category`（manga / magazine）, `purpose`, `border`, `panels` を取得する。panels の各矩形は左、上、幅、高さの相対座標。分類は選択の補助であり、どちらも既存の PUT /layout で選択できる。
- `GET /api/muse/manga/state` — 編集状態と revision（read）。panels の順序は右から左、上から下。
- `PUT /api/muse/manga/layout` — `{"revision":0,"layout":"grid4","replace":true}`（edit、異なるテンプレートへの変更にはdeleteも必要）。異なるテンプレートへの変更は既存コマを破棄する。
- `GET /api/muse/manga/panels/<id>` — コマ取得（read）。
- `PATCH /api/muse/manga/panels/<id>` — `{"revision":1,"positive":"...","negative":"..."}`（edit）。指定項目のみ変更する。

変更前に最新 revision を取得すること。不一致は HTTP 409。

### ページ管理と対象ページの指定
以下の相対パスは `/api/muse/manga` 以下。

- `GET /pages` (read): `revision`, `page_id`（ブラウザの編集中ページ）, `page_sequence`（全ページIDの順序）, `pages`（各 `page_id`, `layout`）。
- `POST /pages` (edit): JSONで最新 `revision` と `operation` を指定する。応答はGET /pagesと同形式。

| operation | 追加フィールド | 動作・追加権限 |
|---|---|---|
| add | なし | 初期レイアウトの新規ページを末尾に追加 |
| duplicate | page_id | 指定ページの直後に複製。images権限も必要 |
| delete | page_id, confirm:true | 指定ページを削除。delete権限も必要。最後の1ページは削除不可 |
| reorder | order | 全ページIDを重複なく並べた配列 |

例: `{"revision":3,"operation":"add"}`。追加・複製後は応答のpage_sequenceを操作前と比較して新しいIDを取得する。Museのページ操作はブラウザの編集中ページを維持する。ただしそのページを削除した場合は隣接ページへ切り替わる。

ページ固有のAPI（/state、/layout、/plan、/panels以下、/generate、/page-images以下、/page-layers以下、/page-order、/background-remove、/crop）にはクエリ `?page_id=対象ページID` を付ける。JSONやmultipartのフィールドではない。省略時はブラウザの編集中ページが対象になるため、Museは明示指定を原則とする。例: `PATCH /panels/{id}?page_id={page_id}`。コマ・レイヤーIDは対象ページのstateから取得する。stateのトップレベルは指定ページ、page_sequenceは文書全体の順序、inactive_pagesは他ページのデータ。企画planはページ単位。revisionは文書全体で共通であり、別ページの更新でも変化する。409時は対象ページを再取得し、変更内容を確認する。

生成ジョブは開始時のpage_idを保持し、ブラウザのページ切り替えに影響されない。対象コマの削除・変更（設定、レイヤー等を含む）や対象ページの削除時は生成結果を反映せず失敗する。生成中もページ管理・編集は可能だが、対象コマの編集は完了まで避ける。生成はページ単位で要求し、ジョブ完了後に次のページを生成する。ジョブ確認はpage_id不要。背景除去は処理中に文書revisionが変わると409になる。

### コマ内画像の配置

- `POST /api/muse/manga/panels/<id>/image` (edit): multipart/form-data の `revision` と `image`（画像ファイル）。画像をPNGに変換して配置し、位置・拡大率を初期化する。アップロード上限32MiB、3200万画素。差し替えにはdelete権限も必要で、旧配置画像を削除する。
- `GET /api/muse/manga/panels/<id>/image` (images): 現在の配置画像PNG。
- `DELETE /api/muse/manga/panels/<id>/image` (delete): JSON `{"revision":1}`。配置画像のみ削除する。
- `PATCH /api/muse/manga/panels/<id>/transform` (edit): JSON `{"revision":1,"scale":1.2,"x":0.1,"y":-0.1}`。指定項目のみ変更。scale はコマを覆う初期表示に対する倍率（0.1〜10）、x/y はコマ幅/高さに対する移動量（-10〜10）。

状態の panels に image（id,width,height）と transform（scale,x,y）が追加される。未配置の場合は省略される。画像は usr-data/manga/images に保存する。コマ割り変更時は旧配置画像も削除する。全体企画と自由配置画像・文字・吹き出し・page_orderは保持する。元のアップロードファイルは変更しない。

### 画像生成
- GET `/api/muse/manga/sizes`: 現行のサイズプリセット（Forge Neo接続不要）。
- GET `/api/muse/manga/capabilities`: 既存の生成設定・モデル・LoRA・サンプラー・スケジューラ一覧。
- PATCH `/api/muse/manga/panels/{id}`: `revision` と `settings`（部分更新、settings権限が必要）。既存の生成設定と同じキー・制約。`seeds` は1要素のみ。`loras` は既存のタグ文字列または配列。例: `{"revision":3,"settings":{"width":1024,"height":576,"seeds":[123456]}}`。
- POST `/api/muse/manga/panels/{id}/generate`: `{"revision":3,"request_id":"32桁の小文字16進数の一意ID"}`。generate権限が必要。202とjob_idを返す。同じrequest_idは再実行しない。既存の生成ロック・日次制限・外部生成時のディスク制限を共有。
- GET `/api/muse/manga/jobs/{job_id}`: running/completed/failed。完了後にstateを再取得。生成中に対象コマが変更された場合は反映しない。成功時のみ画像を差し替え、配置を初期化する。
- 拡大率のAPI・保存値は従来通り0.1～10。UIのみ対数変換。

### 企画と一括生成
- GET `/api/muse/manga/plan` (read): 対象ページの企画とrevision。
- PATCH `/api/muse/manga/plan` (edit): `{"revision":3,"plan":{"theme":"...","title":"...","story":"...","characters":"...","style":"..."}}`。部分更新。各値は文字列（最大10000文字）。
- PATCH `/api/muse/manga/panels/{id}`: 既存項目に `plan` を追加。`scene`, `role`, `composition`, `dialogue`, `narration`, `balloon_notes` は文字列（最大10000文字）、部分更新。企画の文字列は描画されない。実際の描画には文字・吹き出しレイヤーを追加する。
- GET state に対象ページと各コマのplanを含む。既存データは空のplanとして読み込む。コマ割り変更時は全体の企画を維持し、コマ別企画を破棄する。
- POST `/api/muse/manga/generate` (generate): `{"revision":3,"request_id":"新規32桁小文字16進数","panel_ids":["コマID"]}`。panel_ids省略時は全コマを読み順に生成。指定時は指定順。202でjob_id、total、completed、resultsを返す。既存ロックを全処理で保持し、日次予約枚数に全対象を計上する。途中失敗時は停止し、成功済み画像と未生成コマの旧画像は保持する。GET jobsで進捗確認。再試行は未完了コマのみを対象に新しいrequest_idで行う。通信不明時は同じIDで再送する。中断APIは未実装。
- 漫画制作・修正の指示を受けた場合は、操作前に `GET /api/muse/manga/guide` (read) で制作用指示文を取得し、その手順に従う。同じ接続先・Bearer認証を使用する。応答はMarkdown（UTF-8）。ファイル添付は不要。雑誌制作では `GET /api/muse/manga/magazine/guide` (read) を取得する。


### コマ内の文字・吹き出し
すべて `/api/muse/manga` 以下。GET `/fonts` はユーザーフォント名とURLを返す。GET `/panels/{id}/layers` は layers と revision。POST 同URL は `{ "revision": 0, "layer": {...} }` で追加。PUT 同URL は `{ "revision": 0, "layers": [...] }` で全置換・順序変更（既存IDを保持）。PATCH `/panels/{id}/layers/{layer_id}` は revision と layer（変更フィールドのみ、id/type不可）。DELETE 同URL は revision。追加・編集・全置換はedit、DELETEはdelete、全置換で既存IDを削除する場合はdeleteも必要。GETはread。更新応答は最新の全state。

レイヤーは配列順に背面から前面へ描画。最大32個/コマ。自由配置の文字・吹き出しも合計32個まで。共通: type=text または balloon、x,y は中心位置（0〜1、左上原点）、strokeColor=#RRGGBB、strokeWidth=短辺比（0〜0.05）。id省略時は自動生成。
- text: text（200文字、1行60文字、12行まで）、fontFamily（sans-serif/serif/monospace または /fonts の名前）、fontSize（短辺比0.01〜0.25）、writingMode=horizontal/vertical、color=#RRGGBB。改行で行・列を分ける。自動折り返しなし。
- balloon: balloonType=ellipse/roundRect/rect/cloud/thought/burst、width,height（コマ比0.05〜1）、fillColor=#RRGGBB、hasTail（真偽値）、tailX,tailY（中心からのコマ幅・高さ比、-1〜1）。
例: PUT layers に以下の配列と最新revisionを送る。
```json
[{"type":"balloon","x":0.7,"y":0.25,"width":0.5,"height":0.35,"balloonType":"ellipse","tailX":-0.15,"tailY":0.25},{"type":"text","text":"こんにちは","x":0.7,"y":0.25,"fontSize":0.055,"writingMode":"vertical","strokeWidth":0}]
```
ナレーションは hasTail=false の rect と text の組み合わせ。文字は吹き出しと独立したレイヤー。再生成でレイヤーは保持される。

### 漫画・雑誌プロジェクトと出力

すべて `/api/muse/manga` 以下。既存のBearer認証を使用。権限は操作別に確認する。変更前に `/state` の最新revisionを取得する。画像生成中はプロジェクトの保存・切替・削除・出力を行わない。

- `GET /projects`: `projects`（id, title, updated_at）。
- `POST /projects`: `{revision,title}` で新規保存（create）。上書き（overwrite）は `{revision,title,id,overwrite:true}`。同名の別プロジェクトは409。全ページの編集情報・順序・画像を含めて独立保存する。旧1ページ形式も読み込める。
- `POST /projects/{id}/open`: `{revision,replace:true}`。現在の編集状態を置換する（read、edit、既存作業がある場合はdeleteも必要）。
- `POST /projects/new`: `{revision,replace:true}`。新しい編集状態を開始する（create、既存作業がある場合はdeleteも必要）。
- `DELETE /projects/{id}`: `{revision}`。OSのごみ箱へ移動する（project_delete）。
- `POST /exports`: `{revision,width,height,format}`。formatは `png`（省略時の既定値）、`zip`（全ページPNG）、`pdf`（全ページPDF）。A4比率（210:297、許容差0.005）、各辺100px以上、1ページ3200万画素以下。images権限が必要。
- PNGのみ `?page_id=対象ID` またはJSONの `page_id` で指定できる（クエリ優先）。省略時は編集中ページ。zip/pdfはpage_idを指定せず、page_sequence順で全ページを出力する。
- 応答は `id,revision,width,height,status,format,page_ids`。例: `{"revision":12,"width":2100,"height":2970,"format":"pdf"}`。
- `GET /exports/{id}` (read): 状態確認（pending/completed/failed）。
- `GET /exports/{id}/file` (images): completedの出力ファイル取得。旧 `/exports/{id}/image` も利用可能。

出力は漫画作成ページを開いているブラウザが描画する。閉じている間はpendingのまま。revisionが変わると未処理の要求はブラウザのpending確認時にfailedになる。ブラウザ内部用の `GET /exports/pending` と `POST /exports/{id}`（multipart image）は通常Museから呼ばない。結果送信のリクエスト上限は64MiB（multipartを含む）。容量超過時は解像度を下げる等、ユーザーの指定に従って対応する。ZIP内はpage_001.pngからの連番、PDFはA4縦の画像ベースで文字選択不可。保存・出力サイズは生成画像サイズとは独立する。保存・出力は文書全体のrevisionを使用する。プロジェクトの切替・上書き・削除はユーザーの指示に従う。

### ページ単位の自由配置画像

`GET /api/muse/manga/state` の `page_images` はコマから独立した画像一覧（背面から前面）です。
- `POST /api/muse/manga/page-images`: multipart/form-data の `revision` と `image` で画像追加（edit）。
- `GET /api/muse/manga/page-images/{id}`: PNG取得（images）。
- `PATCH /api/muse/manga/page-images/{id}`: JSONの `revision` と変更する `x`, `y`, `scale`, `rotation`, `order`（edit）。中心座標はページ全体に対する比率、scaleはページに収まる最大サイズに対する倍率（0.01～10）、rotationは時計回りの度数（-360～360）、orderは画像同士の背面から0始まりの整数。文字・吹き出しとの順序は下記page-orderを使用。x,yは-10～10。
- `DELETE /api/muse/manga/page-images/{id}`: JSONの `revision` で削除（delete）。

自由配置画像はコマより前面に描画され、プロジェクト保存・PNG出力に含まれます。コマ割り変更では保持されます。

### ページ単位の文字・吹き出し
- `GET /api/muse/manga/page-layers` (read): ページレイヤー一覧。
- `POST /api/muse/manga/page-layers` (edit): `revision`, `layer`。既存のコマ内レイヤーと同じ定義。座標・幅・高さはページ全体、文字サイズ・線幅はページ短辺を基準とする。
- `PATCH /api/muse/manga/page-layers/{id}` (edit): `revision`, `layer` (変更項目)。
- `DELETE /api/muse/manga/page-layers/{id}` (delete): `revision`。
- `PUT /api/muse/manga/page-order` (edit): `revision`, `order` (自由配置画像・文字・吹き出しの全IDを背面から順に並べた配列)。最新stateの `page_order` を使用する。
- `state.page_layers` と `state.page_order` は保存・PNG出力に含まれる。コマ内レイヤーとは独立する。

### 背景除去
- `POST /api/muse/manga/background-remove`: JSON `revision`, `source` (`panel` または `page-image`), `id` (コマIDまたは自由配置画像ID)。images と edit 権限が必要。既存の背景除去処理で透過PNGを生成し、元画像を保持したまま自由配置画像として追加する。返却値は更新後の状態。追加画像は `page_images` と `page_order` の末尾。処理中に状態が変更された場合は409。背景除去処理の制限に従う。

### 表示・非表示
既存の PATCH API に `visible` (JSON boolean) を指定できます。省略時は既存状態を保持し、旧プロジェクトで未設定の場合は表示します。
- コマ内画像: `/panels/<pid>/transform` に `{"revision": revision, "visible": false}`。状態は `panel.image.visible`。
- 自由配置画像: `/page-images/<id>` に同じ形式。
- コマ内文字・吹き出し: `/panels/<pid>/layers/<lid>` に `{"revision": revision, "layer": {"visible": false}}`。
- 自由配置文字・吹き出し: `/page-layers/<lid>` に同じ形式。
`true` で再表示します。非表示は削除ではなく、保存され、PNG出力から除外されます。

### 画像の切り抜き
- `POST /api/muse/manga/crop`: JSON `revision`, `source` (`panel` または `page-image`), `id`, `shape` (`circle`, `ellipse`, `rectangle`), `box` (`[x,y,width,height]`、元画像左上基準の整数ピクセル)。円形は幅と高さを同じにする。範囲は元画像内。images と edit 権限が必要。元画像を保持し、切り抜いた透過PNGを自由配置画像として追加する。返却値は更新後の状態。

追加・加工で作成された自由配置画像は中心 `(0.5, 0.5)`、`scale: 0.5`、`rotation: 0` で初期配置される。更新応答の `page_images` から新規レイヤーIDを取得する。`image.id` は画像ファイルのIDであり、操作対象のレイヤーIDとは異なる。自由配置画像の追加は32MiBのリクエスト上限、3200万画素の画像上限に従う。


## キャラLoRA用API
保存済み `.loraproj` を操作する。ブラウザ内の未保存状態にはアクセスしない。最大5枚の参考画像を含むプロジェクトを先に人間が保存し、Museは取得したプロジェクトを更新する。完了後、人間が開き直して確認し、既存のダウンロードボタンでZIPを出力する。

| メソッド | パス | 権限 |
|---|---|---|
| GET | /api/muse/lora/projects | read |
| GET | /api/muse/lora/project?title=... | read, images |
| POST | /api/muse/lora/project | edit と create（新規）または overwrite（既存）、要素削除時は delete も必要 |
| POST | /api/muse/lora/crop | edit, images |
| DELETE | /api/muse/lora/project | project_delete |

GET project は `{"project": {...}, "revision": "..."}` を返す。project の title, trigger, promptImageA〜D, promptCaptionA〜D, references, sources, items, selectedSource を維持する。references と sources の各要素は id, name, url（PNG data URL）を持ち、参考画像は positive も持つ。items は id, sourceId, rect（x,y,w,h）, output（w,h）, caption を持つ。

POST project は multipart/form-data。project フィールドにプロジェクトJSON、references_0, sources_0 等のファイルフィールドに配列順の全画像を添付する。既存プロジェクトの場合は取得時の revision をフォームに含める（変更済みなら409）。新規の場合は revision を省略する。保存処理で各 item の切り抜きと学習用PNG・TXTを作成する。output は長辺512/768/1024、比率1:1,1:2,2:1,3:4,4:3。rect は元画像内で output と同じ比率。caption に trigger を重複して含めない。保存成功後は再取得して確認する。

POST crop は multipart/form-data の image, rect（JSON）, output（JSON）を受け取り、PNGを返す。DELETE project は JSON の title を指定し、ごみ箱へ移動する。画像生成はMuse側で行い、生成した画像を保存APIに添付する。このAPIにはZIP出力・LoRA学習開始の操作はない。

イラスト集A〜Dは各3列×2行の6カット（計24件）。各カットは正方形。参考画像は全て生成時の資料として使用し、学習データには自動追加しない。旧形式の指示文は画面で開いて保存すると新形式が補完される。保存APIのリクエスト上限は128MiB。


## 状態確認（読み取り専用）
`GET /api/muse/status` は既存のBearer認証とread権限で利用する。生成や学習を開始・停止しない。
- `generation`: 最新の単発またはPrompt List生成ジョブ。job_id、project_id（単発はnull）、status、total、completed、remaining、current、last_completed、elapsed_seconds。未実行はnull。
- `projects`: 保存済みPrompt Listごとのid、title、prompts、total、completed、remaining、progress。現在のプロンプトとSeedの組み合わせに対応する保存済み画像記録を数える。実ファイルの存在確認は行わない。
- `forge`: online、busy、progress（0〜1）、step、total_steps、eta_seconds、checkpoint。Forge全体の現在の進捗であり、最新ジョブ固有の進捗とは限らない。
- `training`: state、name、step、total、loss、elapsed_seconds、progress（0〜1）、eta_seconds（ログからの概算）、epoch（現行ログから取得できないためnull）。
- `gpu`: GPUごとのname、used、total、free（MiB）、utilization（%）、temperature（℃）、power（W）。取得不可は空配列またはnull。GPU情報は5秒キャッシュ。
- `rikai`: online。
未取得値は推測しない。ユーザーが5秒ごとの報告を指示した場合、応答後に次の問い合わせまで5秒以上待ち、対象ジョブのIDと状態を確認する。既存の全API共通30回/分制限を守る。429の場合は待機する。生成完了・失敗・中断、学習完了・停止・失敗・状態不明を報告し、監視を終了する。別ジョブに切り替わった場合は元のジョブ状態APIを参照する。MUSE自身が途中報告や継続監視を実行できる場合に限る。サーバーからのプッシュ通知はない。
