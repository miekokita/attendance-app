import { useState } from 'react';
import PunchPage from './pages/Punch';
import EmployeesPage from './pages/Employees';
import FaceRegisterPage from './pages/FaceRegister';
import WagesPage from './pages/Wages';
import LogsPage from './pages/Logs';
import AwsSettingsPage from './pages/AwsSettings';
import { supabaseConfigured } from './lib/supabase';

type Tab = 'punch' | 'employees' | 'faces' | 'wages' | 'logs' | 'aws';

const TABS: { key: Tab; label: string }[] = [
  { key: 'punch', label: '打刻' },
  { key: 'employees', label: '従業員マスタ' },
  { key: 'faces', label: '顔登録' },
  { key: 'wages', label: '時給集計' },
  { key: 'logs', label: '検証ログ' },
  { key: 'aws', label: 'AWS設定' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('punch');
  const [faceTargetId, setFaceTargetId] = useState<string | null>(null);

  // 従業員マスタの「顔登録」ボタンから、対象従業員を選択済みで顔登録タブを開く
  const goFaceRegister = (empId: string) => {
    setFaceTargetId(empId);
    setTab('faces');
  };

  return (
    <div style={{ fontFamily: 'system-ui, -apple-system, "Hiragino Kaku Gothic ProN", sans-serif', color: '#111', margin: '0 auto', maxWidth: 1280, padding: '16px 20px 48px' }}>
      <header style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>勤怠アプリ（顔認識つき）</h1>
        <span style={{ fontSize: 12, color: '#888' }}>単独版（Vercel + Supabase）検証用プロトタイプ</span>
      </header>

      {!supabaseConfigured && (
        <div style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 12, borderRadius: 8, marginTop: 12, fontSize: 14 }}>
          Supabase が未設定です。Vercel の環境変数 <code>VITE_SUPABASE_URL</code> と{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> を設定し、再デプロイしてください。
          画面は表示されますが、データの読み書きはできません。
        </div>
      )}

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '16px 0 24px' }}>
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => {
              if (t.key === 'faces') setFaceTargetId(null); // 手動で開いたときは前回の対象を引きずらない
              setTab(t.key);
            }}
            style={{
              padding: '10px 18px',
              fontSize: 15,
              borderRadius: 999,
              border: '1px solid #ddd',
              background: tab === t.key ? '#f97316' : '#fff',
              color: tab === t.key ? '#fff' : '#111',
              cursor: 'pointer',
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {tab === 'punch' && <PunchPage />}
        {tab === 'employees' && <EmployeesPage onRegisterFace={goFaceRegister} />}
        {tab === 'faces' && <FaceRegisterPage initialEmpId={faceTargetId} />}
        {tab === 'wages' && <WagesPage />}
        {tab === 'logs' && <LogsPage />}
        {tab === 'aws' && <AwsSettingsPage />}
      </main>
    </div>
  );
}
