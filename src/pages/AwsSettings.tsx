import { useEffect, useState } from 'react';
import { fetchConnectionStatus } from '../lib/api';
import { getThreshold, setThreshold } from '../lib/store';
import type { ConnectionStatus } from '../lib/types';

export default function AwsSettingsPage() {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [threshold, setThresholdState] = useState(90);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const test = async () => {
    setLoading(true);
    try {
      setStatus(await fetchConnectionStatus());
    } catch (e) {
      setStatus({
        connected: false,
        configured: false,
        region: '-',
        collections: [],
        created: false,
        error: { code: 'FetchError', message: (e as Error).message },
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    test();
    getThreshold().then(setThresholdState).catch(() => undefined);
  }, []);

  const saveThreshold = async () => {
    try {
      await setThreshold(threshold);
      setSavedMsg(`しきい値を ${threshold}% に保存しました。`);
    } catch (e) {
      setSavedMsg(`保存エラー: ${(e as Error).message}`);
    }
  };

  return (
    <div style={{ maxWidth: 720 }}>
      <h2>AWS設定（状態表示）</h2>
      <p style={{ fontSize: 14, lineHeight: 1.8 }}>
        この単独版では、AWS のキーは画面から入力しません。キーは <strong>Vercel の環境変数</strong> にだけ置き、
        ブラウザからは Vercel Functions（/api）経由でのみ Rekognition を呼びます。秘密鍵がブラウザに渡ることはありません。
      </p>
      <ul style={{ fontSize: 14, lineHeight: 1.9 }}>
        <li>Vercel の対象プロジェクト → Settings → Environment Variables に設定します</li>
        <li><code>AWS_ACCESS_KEY_ID</code> ／ <code>AWS_SECRET_ACCESS_KEY</code>（IAMユーザー rekognition-attendance のキー）</li>
        <li><code>AWS_REGION</code> = <code>ap-northeast-1</code>（東京）</li>
        <li>環境変数を変えたら、Vercel で再デプロイ（Redeploy）が必要です</li>
      </ul>

      <div style={{ border: '1px solid #ddd', borderRadius: 8, padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>接続状態</h3>
        {loading && <p>接続テストを実行しています…</p>}
        {status && !loading && (
          <>
            <p style={{ fontSize: 18, fontWeight: 'bold', color: status.connected ? '#059669' : '#dc2626' }}>
              {status.connected ? '接続済み' : status.configured ? '未接続（接続テスト失敗）' : '未設定（環境変数がありません）'}
            </p>
            <p style={{ fontSize: 14 }}>
              リージョン：{status.region}
              <br />
              コレクション一覧：{status.collections.length ? status.collections.join(', ') : '（なし）'}
              {status.created && <><br />コレクション「attendance-employees」を新規作成しました。</>}
            </p>
            {status.error && (
              <div style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8, fontSize: 14 }}>
                <div>エラーコード：{status.error.code}</div>
                <div>{status.error.message}</div>
                <p style={{ fontSize: 13, color: '#666' }}>
                  ※ 表示しているのは AWS が返した実エラーです。AccessDeniedException の場合は IAM
                  ポリシーや組織の SCP（リージョン制限）を確認してください。
                </p>
              </div>
            )}
          </>
        )}
        <button onClick={test} disabled={loading} style={{ padding: '10px 18px', marginTop: 8 }}>
          接続テストを実行
        </button>
      </div>

      <div style={{ border: '1px solid #ddd', borderRadius: 8, padding: 16, marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>顔判定のしきい値</h3>
        <p style={{ fontSize: 14 }}>
          SearchFacesByImage の判定基準です。既定は90%。上げるほど他人誤認は減りますが、本人でも通りにくくなります。
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="number"
            min={50}
            max={100}
            value={threshold}
            onChange={(e) => setThresholdState(Number(e.target.value))}
            style={{ padding: 8, width: 100, fontSize: 16 }}
          />
          <span>%</span>
          <button onClick={saveThreshold} style={{ padding: '8px 16px' }}>保存する</button>
        </div>
        {savedMsg && <p style={{ fontSize: 13 }}>{savedMsg}</p>}
      </div>
    </div>
  );
}
