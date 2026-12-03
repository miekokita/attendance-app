# 勤怠アプリ（顔認識つき）単独版 ― デプロイ手順書

Muse のアーティファクト試作（埋め込みフレーム内）では、ブラウザのカメラ API が
`SecurityError: Invalid security origin` で使えなかったため、同じ機能を
**独自URLでトップレベルに開ける単独版**に移植したものです。

- 画面：打刻／従業員マスタ／顔登録／時給集計／検証ログ／AWS設定 の6画面
- データ保存：Supabase
- 顔判定：AWS Rekognition（呼び出しは Vercel Functions 経由。キーはサーバー側の環境変数にだけ置き、ブラウザには出しません）
- カメラ：Windows PC のブラウザ（Chrome / Edge）＋内蔵・USBカメラ

業務管理システムのときと同じ流れ（GitHub → Vercel、データは Supabase）で公開します。

---

## 全体の流れ

1. Supabase プロジェクトを作り、テーブルを用意する
2. GitHub に新しいリポジトリを作って、このプロジェクトをアップロードする
3. Vercel で Import し、環境変数を設定して Deploy する
4. 公開URLを開いてカメラを許可し、検証する

---

## ① Supabase プロジェクトの作成

1. [supabase.com](https://supabase.com) にサインインし、**New project** からプロジェクトを作成します
   （名前は任意。リージョンは Tokyo / Northeast Asia がおすすめです）
2. 左メニューの **SQL Editor** を開き、このプロジェクトの `supabase/schema.sql` の内容を
   すべて貼り付けて **Run** を実行します
   - 成功すると、employees / punches / face_attempt_logs / settings の4テーブルと、
     検証用ポリシーが作られます
   - `supabase/seed.sql` は初期データ（空）です。実行しなくても構いません
3. **Project URL** と **Publishable key** を控えます
   - 左下の **Settings（歯車）→ API** の画面で確認できます
   - **Project URL** は `https://xxxxx.supabase.co` の形です。
     環境変数に入れるときは **`/rest/v1/` を除いた Project URL そのもの**を使ってください
   - キーは、新しい画面では **Publishable key** と表示されます（従来の anon public キーにあたります）。
     **Secret key / service_role キーは使いません**

> ⚠ 検証用のため、テーブルは anon キーで読み書きできるポリシー（全許可）になっています。
> **本番運用の前に、Supabase Auth によるログインとポリシーの締め直しを必ず行ってください。**

---

## ② GitHub にアップロード

1. GitHub で **新しいリポジトリ** を作成します（名前は任意。例：`attendance-app`）
2. このプロジェクトのフォルダの中身をすべてアップロードします
   - `node_modules` と `dist` と `.env` はアップロードしません（`.gitignore` に入っています）
3. アップロード先のリポジトリ名を控えます（次の Vercel 連携で選びます）

---

## ③ Vercel で公開

1. [vercel.com](https://vercel.com) で **Add New → Project** を押し、②のリポジトリを **Import** します
2. 設定で次を確認します（業務管理システムのときと同じです）
   - **プランは Hobby** で構いません
   - **Framework Preset は `Vite`** にします
3. **Environment Variables** に、次の5つを設定します

   | 名前 | 値 |
   |---|---|
   | `VITE_SUPABASE_URL` | ①で控えた Project URL（`/rest/v1/` を除いたもの） |
   | `VITE_SUPABASE_ANON_KEY` | ①で控えた Publishable key（従来の anon public） |
   | `AWS_ACCESS_KEY_ID` | IAMユーザー（rekognition-attendance）のアクセスキーID |
   | `AWS_SECRET_ACCESS_KEY` | 同じ IAMユーザーのシークレットアクセスキー |
   | `AWS_REGION` | `ap-northeast-1` |

   - AWS のキーは **Vercel の環境変数にだけ**置きます。GitHub や画面には出しません
   - IAMユーザーの権限は Rekognition のみ（販売前には、対象コレクションだけに絞ったポリシーへ締め直す予定です）
4. **Deploy** を押します。完了すると `https://（プロジェクト名）.vercel.app` のような公開URLが発行されます

> 環境変数を後から変えた場合は、Vercel の **Deployments → 最新のデプロイ → Redeploy** が必要です。

---

## ④ 公開URLで検証

1. 公開URLを **Windows PC の Chrome（または Edge）** で開きます
2. 「AWS設定」タブで **接続テスト** を実行し、「接続済み」になることを確認します
   - 失敗した場合は、AWS が返した実エラー（コードとメッセージ）がそのまま表示されます
   - コレクション `attendance-employees` が無ければ自動で作成されます
3. 「従業員マスタ」で自分を登録し、PIN（4桁）も設定します
4. 「顔登録」で本人の同意にチェックし、顔を **3枚** 登録します（正面／眼鏡あり／少し横向き）
5. 「打刻」で出勤を押し、顔判定で通るかを確認します（氏名・類似度・処理秒数が出ます）
6. わざと暗い場所などで失敗させ、撮り直し案内 → **PIN打刻** → **仮打刻と承認** の流れも確認します
7. カメラの許可でつまずいた場合：
   - 初回にカメラの許可を求める表示が出たら「許可」を選ぶ
   - アドレスバー左端のアイコン →「サイトの設定」→「カメラ」を「許可」にする
   - Windows の「設定」→「プライバシーとセキュリティ」→「カメラ」で、
     ブラウザ（Chrome / Edge）へのアクセス許可がオンか確認する

---

## 機能メモ

- **休憩**：打刻で測る方式ではなく、退勤時に「なし・15分・30分・45分・1時間」から選ぶ方式。
  従業員マスタの「標準休憩時間」が初期選択になり、打刻一覧から後で変更もできます
- **退社日**：退社日＋1か月を過ぎた人は打刻対象から外れます（データは残ります）
- **時給集計**：期間を指定し、休憩控除・15分切捨てで時給者の賃金を計算します。
  仮打刻は管理者が承認した分だけ入ります。社会保険・所得税などの給与計算は行わず、
  結果を給与ソフトへ渡す前提です
- **顔判定の失敗対策**：原因別の案内と撮り直し（最大3回）→ PIN打刻 → 写真つき仮打刻＋管理者承認。
  失敗は検証ログに残り、しきい値（既定90%）の調整に使えます
- **Excel/CSV取込**：従業員マスタのテンプレートCSVをダウンロードして使ってください。
  列は 部署／フリガナ／氏名／生年月日／入社日／退社日／給与区分／時給／月給／PIN／標準休憩時間 です

## 未検証の範囲（重要）

このプロジェクトは **ビルド成功まで**を確認しています。次の点は、村中さんのアカウント・実機でしか確認できないため **未検証** です。

- 実 Supabase への接続（schema.sql の実行結果を含む）
- 実 AWS Rekognition での接続テスト・顔登録・顔判定
- 実機 Windows PC の内蔵カメラでの撮影と打刻フロー一式

## ローカル開発（任意）

```bash
cp .env.example .env   # 値を入れる
npm install
npm run dev            # フロントのみ。/api は動きません
```

`/api`（Vercel Functions）までローカルで試す場合は `npx vercel dev` を使ってください。
