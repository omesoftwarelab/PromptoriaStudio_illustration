# 更新機能の導入

開発者: この差分を develop に展開し、動作確認後 main に反映してください。
初回リリース番号は未確定なので、例として v1.0.0 を示します。既存タグと重複しない番号を使用してください。

```
git switch main
git pull
git tag v1.0.0
git push origin v1.0.0
```

Actions が正式 Release と ZIP、SHA256 を作成します。Code > Download ZIP ではなく Releases の添付 ZIP を配布してください（version.json と update_manifest.json はビルド時に生成されます）。Actions の実行権限が必要です。
既存ユーザーには bootstrap ZIP の2ファイルをアプリ直下に配置してもらい、アプリ終了後 update.bat を実行してもらいます。初回は旧マニフェストがないため削除しません。
更新失敗時は自動復元し、電源断等の場合は update.bat を再実行してください。start.bat は未完了更新を検出して起動を拒否します。直接 app.py を起動する運用は排他制御の対象外です。
バックアップは usr-data/update_backups に保存します。成功分3回、失敗分は保持します。Python 環境の復元は対象外です。
Windows PowerShell 5.1 での実行試験は未実施です。公開前に初回更新、2回目更新、起動中の拒否、失敗時復元を検証してください。
