# Promptoria Studio 外部操作API

## 初回接続
ローカルのプロンプトリスト画面で「Museとの連携メッセージ」を押し、Museのチャットに貼り付ける。外部操作APIを有効にし、読み取り権限とMuseから到達可能なTailscale接続先を設定しておく。コピー内容には認証トークンが含まれるため、公開しないこと。

## 接続と認証
このガイドを取得したサーバーの同じホスト・ポートを使用する。全リクエストに `Authorization: Bearer <token>` を付ける。JSON送信時は `Content-Type: application/json`。トークンをログや報告に含めない。ユーザーの指示の範囲内で操作する。管理画面の設定変更は外部APIではできない。

## エンドポイント
| メソッド | パス | 権限 |
|---|---|---|
| GET | /api/muse/guide | read |
| GET | /api/muse/capabilities | read |
| GET | /api/muse/samplers | read |
| GET | /api/muse/schedulers | read |
| GET | /api/muse/loras | read |
| GET | /api/muse/models | read |
| GET | /api/muse/projects | read |
| POST | /api/muse/projects | create（prompts指定時edit、settings指定時settingsも必要） |
| GET | /api/muse/projects/{id} | read |
| PATCH | /api/muse/projects/{id} | edit（下記参照） |
| POST | /api/muse/projects/{id}/generate | generate |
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
`append` は追加（1回50件まで）。`prompts` は全リスト置換であり、既存行のidを維持すること。既存idの削除にはdelete権限が必要。`title` の変更にはoverwrite権限が必要。`settings` の変更にはsettings権限が必要。settingsは部分マージではなく初期値から再構成されるため、既存設定を維持するにはGETしたsettings全体を変更して送る。更新成功時revisionが増える。競合409時は再取得して確認する。プロジェクト自体の削除は外部APIでは不可。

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
