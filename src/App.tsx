import { useEffect, useState } from 'react';
import PunchPage from './pages/Punch';
import EmployeesPage from './pages/Employees';
import FaceRegisterPage from './pages/FaceRegister';
import WagesPage from './pages/Wages';
import LogsPage from './pages/Logs';
import AwsSettingsPage from './pages/AwsSettings';
import { supabaseConfigured } from './lib/supabase';
import { getAdminPasswordHash, setAdminPasswordHash } from './lib/store';
import { hashAdminPassword } from './lib/utils';

type Tab = 'punch' | 'employees' | 'faces' | 'wages' | 'logs' | 'aws';

const TABS: { key: Tab; label: string }[] = [
  { key: 'punch', label: '打刻' },
  { key: 'employees', label: '従業員マスタ' },
  { key: 'faces', label: '顔登録' },
  { key: 'wages', label: '時給集計' },
  { key: 'logs', label: '検証ログ' },
  { key: 'aws', label: 'AWS設定' },
];

const ADMIN_SESSION_KEY = 'attendance-admin-unlocked';

export default function App() {
  const [tab, setTab] = useState<Tab>('punch');
  const [faceTargetId, setFaceTargetId] = useState<string | null>(null);
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [adminModalOpen, setAdminModalOpen] = useState(false);

  // 従業員マスタの「顔登録」ボタンから、対象従業員を選択済みで顔登録タブを開く
  const goFaceRegister = (empId: string) => {
    setFaceTargetId(empId);
    setTab('faces');
  };

  const unlockAdmin = () => {
    setAdminUnlocked(true);
    try {
      sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
    } catch {
      // sessionStorage が使えない環境では解除状態を保持しない
    }
  };

  const lockAdmin = () => {
    setAdminUnlocked(false);
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch {
      // noop
    }
    setTab('punch');
    setAdminModalOpen(false);
  };

  // ロック中は打刻タブだけを見せる
  const visibleTabs = adminUnlocked ? TABS : TABS.filter((t) => t.key === 'punch');

  return (
    <div style={{ fontFamily: 'system-ui, -apple-system, "Hiragino Kaku Gothic ProN", sans-serif', color: '#111', margin: '0 auto', maxWidth: 1280, padding: '16px 20px 48px' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>勤怠アプリ（顔認識つき）</h1>
        <span style={{ fontSize: 12, color: '#888' }}>単独版（Vercel + Supabase）検証用プロトタイプ</span>
        <button
          onClick={() => setAdminModalOpen(true)}
          style={{
            marginLeft: 'auto',
            padding: '8px 16px',
            fontSize: 14,
            borderRadius: 999,
            border: '1px solid #ddd',
            background: adminUnlocked ? '#111' : '#fff',
            color: adminUnlocked ? '#fff' : '#111',
            cursor: 'pointer',
          }}
        >
          管理者設定{adminUnlocked ? '（解除中）' : ''}
        </button>
      </header>

      {!supabaseConfigured && (
        <div style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 12, borderRadius: 8, marginTop: 12, fontSize: 14 }}>
          Supabase が未設定です。Vercel の環境変数 <code>VITE_SUPABASE_URL</code> と{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> を設定し、再デプロイしてください。
          画面は表示されますが、データの読み書きはできません。
        </div>
      )}

      <nav style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '16px 0 24px' }}>
        {visibleTabs.map((t) => (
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
        {adminUnlocked && tab === 'employees' && <EmployeesPage onRegisterFace={goFaceRegister} />}
        {adminUnlocked && tab === 'faces' && <FaceRegisterPage initialEmpId={faceTargetId} />}
        {adminUnlocked && tab === 'wages' && <WagesPage />}
        {adminUnlocked && tab === 'logs' && <LogsPage />}
        {adminUnlocked && tab === 'aws' && <AwsSettingsPage />}
      </main>

      {adminModalOpen && (
        <AdminModal
          unlocked={adminUnlocked}
          onClose={() => setAdminModalOpen(false)}
          onUnlock={unlockAdmin}
          onLock={lockAdmin}
        />
      )}
    </div>
  );
}

/** 管理者パスワードのダイアログ（初回設定／解除／変更／ロック） */
function AdminModal({
  unlocked,
  onClose,
  onUnlock,
  onLock,
}: {
  unlocked: boolean;
  onClose: () => void;
  onUnlock: () => void;
  onLock: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [storedHash, setStoredHash] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [showChange, setShowChange] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPwConfirm, setNewPwConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getAdminPasswordHash()
      .then((h) => setStoredHash(h))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  const submitSetup = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (pw.length < 4) return setError('パスワードは4文字以上で設定してください。');
    if (pw !== pwConfirm) return setError('確認用パスワードが一致しません。');
    setBusy(true);
    try {
      const hash = await hashAdminPassword(pw);
      await setAdminPasswordHash(hash);
      setStoredHash(hash);
      onUnlock();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitUnlock = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const hash = await hashAdminPassword(pw);
      if (hash !== storedHash) {
        setError('パスワードが違います。');
        return;
      }
      onUnlock();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitChange = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    setMessage(null);
    if (newPw.length < 4) return setError('新しいパスワードは4文字以上で設定してください。');
    if (newPw !== newPwConfirm) return setError('確認用パスワードが一致しません。');
    setBusy(true);
    try {
      const currentHash = await hashAdminPassword(currentPw);
      if (currentHash !== storedHash) {
        setError('現在のパスワードが違います。');
        return;
      }
      const hash = await hashAdminPassword(newPw);
      await setAdminPasswordHash(hash);
      setStoredHash(hash);
      setCurrentPw('');
      setNewPw('');
      setNewPwConfirm('');
      setShowChange(false);
      setMessage('パスワードを変更しました。');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff',
          borderRadius: 12,
          padding: 24,
          width: '100%',
          maxWidth: 420,
          boxSizing: 'border-box',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>管理者設定</h2>

        {error && (
          <p style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8, fontSize: 14 }}>{error}</p>
        )}
        {message && (
          <p style={{ background: '#ecfdf5', border: '1px solid #10b981', padding: 10, borderRadius: 8, fontSize: 14 }}>{message}</p>
        )}

        {loading ? (
          <p style={{ fontSize: 14, color: '#666' }}>読み込み中…</p>
        ) : !storedHash ? (
          // 初回設定モード
          <form onSubmit={submitSetup}>
            <p style={{ fontSize: 14, color: '#666', marginTop: 0 }}>
              管理者パスワードが未設定です。管理画面（従業員マスタ〜AWS設定）を使うためのパスワードを設定してください。
              パスワードはハッシュ化して保存され、画面に表示されることはありません。
            </p>
            <label style={labelStyle}>
              新しいパスワード（4文字以上）
              <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} style={inputStyle} autoFocus />
            </label>
            <label style={labelStyle}>
              パスワード（確認）
              <input type="password" value={pwConfirm} onChange={(e) => setPwConfirm(e.target.value)} style={inputStyle} />
            </label>
            <div style={buttonRowStyle}>
              <button type="submit" disabled={busy} style={primaryButtonStyle}>設定して解除する</button>
              <button type="button" onClick={onClose} style={subButtonStyle}>閉じる</button>
            </div>
          </form>
        ) : !unlocked ? (
          // 解除モード
          <form onSubmit={submitUnlock}>
            <p style={{ fontSize: 14, color: '#666', marginTop: 0 }}>
              管理画面を開くには管理者パスワードを入力してください。
            </p>
            <label style={labelStyle}>
              管理者パスワード
              <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} style={inputStyle} autoFocus />
            </label>
            <div style={buttonRowStyle}>
              <button type="submit" disabled={busy} style={primaryButtonStyle}>解除する</button>
              <button type="button" onClick={onClose} style={subButtonStyle}>閉じる</button>
            </div>
          </form>
        ) : (
          // 解除中：パスワード変更とロック
          <div>
            <p style={{ fontSize: 14, color: '#666', marginTop: 0 }}>管理画面は解除中です。</p>
            {!showChange ? (
              <div style={buttonRowStyle}>
                <button onClick={() => { setError(null); setMessage(null); setShowChange(true); }} style={primaryButtonStyle}>
                  パスワード変更
                </button>
                <button onClick={onLock} style={subButtonStyle}>ロックする</button>
                <button onClick={onClose} style={subButtonStyle}>閉じる</button>
              </div>
            ) : (
              <form onSubmit={submitChange}>
                <label style={labelStyle}>
                  現在のパスワード
                  <input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} style={inputStyle} autoFocus />
                </label>
                <label style={labelStyle}>
                  新しいパスワード（4文字以上）
                  <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} style={inputStyle} />
                </label>
                <label style={labelStyle}>
                  新しいパスワード（確認）
                  <input type="password" value={newPwConfirm} onChange={(e) => setNewPwConfirm(e.target.value)} style={inputStyle} />
                </label>
                <div style={buttonRowStyle}>
                  <button type="submit" disabled={busy} style={primaryButtonStyle}>変更する</button>
                  <button type="button" onClick={() => setShowChange(false)} style={subButtonStyle}>戻る</button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = { display: 'block', fontSize: 14, marginBottom: 12 };
const inputStyle: React.CSSProperties = { display: 'block', width: '100%', padding: 8, marginTop: 4, boxSizing: 'border-box' };
const buttonRowStyle: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 };
const primaryButtonStyle: React.CSSProperties = { padding: '10px 20px', background: '#f97316', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };
const subButtonStyle: React.CSSProperties = { padding: '10px 16px', borderRadius: 8, cursor: 'pointer' };
