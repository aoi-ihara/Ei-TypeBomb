# Ei-TypeBomb の Supabase マイグレーション運用

| 環境       | Git ブランチ | Supabase           | Vercel                                                     |
| ---------- | ------------ | ------------------ | ---------------------------------------------------------- |
| Beta       | `main`       | Ei-TypeBomb - Beta | 同じ Vercel プロジェクトの `main` Preview と Beta ドメイン |
| Production | `production` | Ei-TypeBomb        | 同じ Vercel プロジェクトの Production と本番ドメイン       |

アプリケーションの DB 定義の正本は各ブランチの `supabase/migrations/` と `supabase/roles.sql`。通常は `main` で検証したファイルを `production` に昇格する。適用済みファイルは固定し、変更には `supabase migration new <name>` で新しいファイルを作る。`migrations_legacy/` は旧ファイルの照合用。

## ローカルと PR

Docker と Supabase CLI **3.5.0** を使用する。CLI 3.5.0 はローカルを既定とし、リモート操作では `--remote` を明示する。`--local` 付きの reset と lint もこのバージョンで実行できる。

```bash
supabase start
supabase db reset
supabase db lint --fail-on error
bash supabase/test-local.sh
```

Baseline は検索タグのマスター7件、タグ処理の初期行、Storage のバケット定義を作る。ユーザー設定、アカウント、学習記録、ルーム、Storage オブジェクト、OAuth データは各環境の運用データ。回帰テストのデータは `supabase/tests/` が作成し、各トランザクションの最後にロールバックする。`supabase/seeds/` のかな入力用 SQL は、指定した既存ルームだけを更新する手動テスト補助で、空のローカル DB にはルームを作らない。

`Database CI / database-ci` を両ブランチの必須チェックに設定する。CI は使い捨てのローカルスタックで再構築、lint、既存の SQL 回帰テスト、カスタムロールと RLS を検証する。

## 初回移行

Beta から着手し、実アプリのログイン、ルーム編集・プレイ、検索、MCP を確認してから Production で繰り返す。各環境の `DB_AUTO_DEPLOY` は照合が完了するまで未設定にする。以下の SQL と履歴操作は切り替え時にレビューして実行する。

### 1. 接続先の照合とバックアップ

- 各環境の Supabase ダッシュボードでプロジェクト参照を確認する。別々のプロジェクト参照、DB パスワード、アプリの接続情報を使う。Vercel の Preview 変数は `main` に対する Beta 値、Production 変数は Production 値に設定する。サーバー側の DB 接続、Auth callback と Cookie、Storage、MCP issuer とクライアント設定、Cron の送信先も照合する。調査時は `ETB_MCP_DATABASE_URL` が Preview と Production を対象とする単一エントリーだった。既存の URL は片方ずつのエントリーに分け、各プロジェクトの専用 LOGIN ロールで接続する。対象スコープはリリースの事前チェックでも検証する。Preview ブランチの既定値が Production に向いていないことを確認する。
- 環境別に書き込み停止または短いメンテナンス時間を調整し、PostgreSQL 17 の `pg_dump --format=custom` で Auth、アプリデータ、Storage メタデータ、`supabase_migrations` を含むバックアップを採取する。接続情報には保護した PostgreSQL service ファイル等を使う。マネージドスキーマの読み取り権限や復元手順も確認する。Storage のファイル本体は各環境の Storage から別に退避する。
- ロール定義、Auth provider・hook・リダイレクト、Data API の公開スキーマ、Vault 設定、Cron 設定を環境別に記録する。履歴テーブルはバージョン、名前、SQL 文を含めて保護した場所に別途控える。ダンプと秘密情報は Git の外に保存し、使い捨てのローカル環境で復元できるか確認する。

### 2. Baseline だけを再構築して比較する

切り替え対象ブランチに Baseline があることを確認し、環境固有の接続情報を設定して次を実行する。

```bash
supabase start
supabase db reset --version 20261206131309
supabase migration list --remote="$SUPABASE_PROJECT_ID"
bash supabase/check-drift.sh
```

照合で差が出たオブジェクトは `supabase db dump --remote="$SUPABASE_PROJECT_ID" --schema public,etb_mcp_oauth,etb_private,etb_room_tag_jobs,homepage,room_item_internal --file <保護された出力先>` とローカルダンプ、カタログの定義を比較する。関数本文、ACL、行レベルポリシーを確認し、行データを保持する差分 SQL を環境ごとにレビューする。Baseline SQL 全体を既存 DB で流すと、既存テーブルや権限に影響する。

初回の読み取り調査で確認した差分を以下に示す。実行時は再確認する。

- Beta は複数 RPC とテーブルで Production より広い GRANT を持っていた。Baseline は Production のテーブル単位・カラム単位の ACL を採用した。レビュー済みの REVOKE と GRANT で揃える。Beta に不足する `auth.users.etb_create_auth_user_profile` を確認し、追加する。
- Production は `rooms.disabled_formats` のチェック制約がなく、関連関数が Beta より古かった。既存行を保ったまま、退避した `20261206113615_add_room_disabled_formats.sql` の DDL と Baseline を比較して不足分を補う。カラムの存在だけで判断せず、制約、`write_room`、`room_item_data`、編集バージョンのトリガー関数も照合する。
- 両環境の既存 Auth トークンフック内の固定 client ID・audience とタグ更新 Cron 内の URL は、環境別の PostgreSQL 設定 `etb.mcp_client_id`、`etb.mcp_audience`、`etb.room_tag_endpoint` に移す。ダッシュボードで既存 OAuth クライアント、対象の audience、Auth Hook URI を確認してから切り替える。`generate_room_link` には動作を維持した lint 対応があるので、Baseline 側の関数定義も反映する。承認済み管理接続で対象 DB の設定を変更し、Auth の新規接続と Cron の実行時に値が見えることを確認する。Beta の URL で Production のジョブが動かないことも確認する。Vault のキーと値や既存の有効な認証セッションは環境ごとに維持する。
- `etb_server` は `NOLOGIN NOINHERIT NOBYPASSRLS`、`public` に USAGE、`public.rooms` に SELECT があり、RLS を受ける。`etb_mcp_beta` は両環境で存在する専用 LOGIN ロールで、`etb_mcp_oauth` の2テーブルに CRUD を持つ。名前が同じでもログイン資格情報は環境ごとに発行する。両ロールについて `postgres` の所属は `supabase_admin` 付与、ADMIN 有効、INHERIT と SET 無効。手元の検証では PostgreSQL 17 の `CREATEROLE` が同じ所属を記録する。Hosted では `pg_roles`、`pg_auth_members`、ACL とポリシーの照合を行う。
- 既存の `Icons` と `Novera` はバケットの公開属性を確認し、ファイルは元のプロジェクトに残す。タグ7件とタグ処理の単一行を確認する。処理時刻やトークンなどの運用状態は移行時に上書きしない。

Baseline に続く `restore_etb_database_invariants` は、既存テストで確認した古い学習記録の上書き防止とプレイ日時更新を復元する。どちらの hosted DB にも対象テーブルがなく、ETB コードからの参照も見つからない旧 RPC 7件を同マイグレーションで削除する。初回適用前に ETB 以外の利用者がいないか確認する。過去のプレイ日時は自動でバックフィルしない。

### 3. 既存データを保持したまま履歴を切り替える

環境ごとの実スキーマが **Baseline まで**のローカル定義と一致し、バックアップの読み出しを確認した時点で進める。照合時の旧履歴は Beta で3件、Production で19件。レビューでは実環境の一覧を使い、旧履歴のすべての変更が Baseline または後続の明示的なマイグレーションに反映されているか精査する。

```bash
supabase migration list --remote="$SUPABASE_PROJECT_ID"
supabase migration repair --remote="$SUPABASE_PROJECT_ID" --status applied 20261206131309 --yes
# supabase migration repair --remote="$SUPABASE_PROJECT_ID" --status reverted <確認済みの旧バージョン> --yes
supabase migration list --remote="$SUPABASE_PROJECT_ID"
bash supabase/deploy.sh
```

`repair --status applied` は Baseline の DDL を実行せず、履歴だけに記録する。退避済みの旧バージョンやリモートにのみ存在する旧バージョンは、一件ずつ由来を照合し、保管した記録と突合してから `--status reverted` で履歴から外す。調査前に見つけた番号を一括で削除しない。dry-run の適用候補に Baseline や旧ファイルが現れたら切り替えを中断する。

### 4. GitHub Environments と Vercel を切り替える

| Environment        | Actions の許可ブランチ | Variables                                                                                                                 | Secrets                                                         |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `beta`             | `main`                 | `SUPABASE_PROJECT_ID`、`VERCEL_TEAM_ID`、`VERCEL_PROJECT_ID`、`VERCEL_EXPECTED_ALIAS`、切り替え後に `DB_AUTO_DEPLOY=true` | `SUPABASE_ACCESS_TOKEN`、`SUPABASE_DB_PASSWORD`、`VERCEL_TOKEN` |
| `production`       | `production`           | 同上。参照先は Production                                                                                                 | 同上。環境別の資格情報                                          |
| `beta-drift`       | `main`                 | Beta の `SUPABASE_PROJECT_ID`                                                                                             | `SUPABASE_ACCESS_TOKEN`                                         |
| `production-drift` | `main`                 | Production の `SUPABASE_PROJECT_ID`                                                                                       | `SUPABASE_ACCESS_TOKEN`                                         |

- 本番には利用可能であれば承認ルールを設定する。Drift はデフォルトブランチから実行するため、書き込み用 Environment と分ける。Drift のトークンには対象プロジェクトの読み取り権限を割り当てる。毎日の確認に手動承認を必須にすると待機する。
- Vercel の接続リポジトリと Root Directory `frontend`、Production Branch `production`、`main` の Beta ドメイン割り当てを確認し、`VERCEL_EXPECTED_ALIAS` に各リリース先のホスト名を設定する。`frontend/vercel.json` は両リリースブランチの Vercel ネイティブ Git 自動デプロイを停止する。切り替え PR が届く前に、この設定が対象プロジェクトに適用されることと、並行する Deploy Hook や別プロジェクトの自動デプロイがないことを確認する。以後、この2ブランチの再デプロイには GitHub Actions を使う。
- 各環境で対象ブランチを選び、`Database and Vercel deploy` を `apply=false` で手動実行する。履歴照合と dry-run の結果を確認し、段階的に `DB_AUTO_DEPLOY=true` を設定する。その後 `apply=true` で初回実行する。以降の push では同じジョブが dry-run、DB 適用、同一 SHA の Vercel デプロイとドメイン割り当て確認を順に実行する。先に実行中の同一環境のリリースを待つ。DB 適用失敗時は Vercel に進まない。
- 初回は Beta で API 起動から対象ドメインの割り当てまで確認する。Vercel で Git Source のコミット、Preview 変数と Production 変数の接続先を照合する。Cloudflare や Render など Vercel 外の DB 利用サービスを同時に更新する場合は、DB 適用成功後に昇格するか、旧版と新版が共存できる expand/contract マイグレーションを使う。

## 差異検出と復旧

`Database schema drift` は毎日 03:17 JST とデフォルトブランチからの手動実行に対応する。各ブランチのマイグレーションをローカルに再生し、管理対象スキーマのテーブル・カラム・インデックス・制約・RLS・ACL・関数・トリガー、カスタムロール、ETB の Cron、バケット設定、タグのマスターを読み取りで比較する。差分はオブジェクト名のみを表示して失敗する。Supabase 管理の Auth/Storage 内部実装、拡張のパッチバージョン、Dashboard の設定・秘密情報と運用データは対象外。アプリのスキーマを増やす場合は `schema-fingerprint.sql` の管理対象に加える。デプロイ待ちや進行中の差分は、適用後に再確認する。

- **DB 適用失敗**。ログと `migration list` で適用済みの版を確認する。DB をリセットせず、途中まで成功した変更と次の適用候補を確認する。既に適用したファイルを書き換えず、必要な修正は新しいマイグレーションにする。問題が続く場合は対象環境の `DB_AUTO_DEPLOY` を外す。
- **Vercel のみ失敗**。DB は適用済みとして扱う。互換性のある旧アプリを稼働させ、対象ブランチの先頭で再実行する。Vercel の単独ロールバックが必要なら旧アプリとの DB 互換性を確認する。
- **スキーマの意図しない差分**。実行された変更を監査し、Git の変更として取り込むか前方修正する。差分検出からの自動修復は行わない。
- **履歴やデータを損傷**。自動適用を止める。バックアップを隔離したローカル DB で復元検証し、必要な履歴行やデータのみをレビュー済みの手順で復旧する。Storage ファイル、Auth 設定、資格情報は事前に保存した各環境のものを使用する。再開前にスキーマ、履歴、アプリ動作を再確認する。

[Supabase CLI v3 への移行](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3) ・ [Supabase の DB マイグレーション](https://supabase.com/docs/guides/deployment/database-migrations) ・ [Vercel の Git 自動デプロイ設定](https://vercel.com/docs/project-configuration/git-configuration)

## ルームのパスワード切り替え

Beta で検証してから Production に進む。両環境で手動適用済みの `create_private_room_security` は、既存の手順に従ってマイグレーション履歴を照合する。

1. 既存の非公開ルームは、所有者が新しいパスワードを設定するまで、パスワードで参加できなくなる。適用前に所有者へ案内する。旧版は以前の認証情報を参照するため、DB とアプリの切り替えを同じ作業枠で行い、旧版へのアクセスを止めた状態で進める。
2. `migrate_room_security` は既存ルームのIDを使って未作成の認証行を初期化する。すでに存在する認証行は保持する。移行後のパスワード設定・変更・解除は `private.room_security` に保存される。
3. DB 適用後に Vercel と Node（Mac mini・Render）、Cloudflare Worker を更新する。所有者が非公開ルームを編集し、新しいパスワードを保存できることを確認する。新しいパスワードでの参加、公開設定変更時のパスワード解除、公開ルームへの参加を確認してからトラフィックを戻す。

旧カラムの値・定義・権限は保持する。旧カラムのコピーや読み取り権限の修正はこの移行の対象外。`auth_version` は保存 RPC からのパスワードまたは公開設定の変更で進む。JWT の有効性判定への組み込みは別途行う。

### パスワードなしの非公開ルーム

`optional_private_room_password` では `private.room_security` に保存済みの非公開ルームのハッシュを引き継ぐ。パスワードを解除すると認証バージョンが変わり、以前のパスワード認証済みトークンでは詳細やゲームに再入室できなくなる。移行前の非公開ルーム用トークンも無効になるため、パスワードを使う参加者は再入力する。作成者用のゲームトークンはログインセッションに紐づき、サインアウト後の新規接続・再接続では無効になる。

Beta で先に検証し、Production では DB、フロントエンド、Node、Worker を同じ作業枠で切り替える。作成者専用の非公開設定は、旧フロントエンドと旧ゲームサーバーからのアクセスを止めてから使い始める。ゲームへの新規接続・再接続時は、キャッシュ済みのゲーム状態がある場合も Supabase で現在のアクセス権を検証する。公開設定の保存時に、接続済みのプレイヤーを強制切断する処理はない。
