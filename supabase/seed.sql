-- 勤怠アプリ（顔認識つき）単独版 / 初期データ
-- 初期データは空で運用開始できます（このファイルは実行しなくても構いません）。
-- 動作確認用のサンプル従業員を入れたい場合だけ、必要な行のコメントを外して実行してください。
-- ※ PIN は平文を入れず、SHA-256ハッシュを入れる決まりです。下記は PIN「1234」のハッシュの例です。

-- insert into public.employees (department, furigana, name, pay_type, hourly_wage, pin_hash, standard_break_minutes)
-- values ('総務', 'ヤマダ タロウ', '山田 太郎', 'hourly', 1200,
--         '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4', 60);
