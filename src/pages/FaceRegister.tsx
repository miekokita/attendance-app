import { useCallback, useEffect, useRef, useState } from 'react';
import Camera, { type CameraHandle } from '../components/Camera';
import { apiDeleteFaces, apiIndexFace, dataUrlToBase64 } from '../lib/api';
import { loadEmployees, updateEmployee } from '../lib/store';
import type { Employee } from '../lib/types';

const MAX_FACES = 3;

export default function FaceRegisterPage({ initialEmpId }: { initialEmpId?: string | null }) {
  const cameraRef = useRef<CameraHandle>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [empId, setEmpId] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const emps = await loadEmployees();
    setEmployees(emps);
    setEmpId((prev) => {
      // マスタ画面から渡された対象従業員がいれば、それを初期選択にする（手動選択は従来どおり可能）
      if (initialEmpId && emps.some((e) => e.id === initialEmpId)) return initialEmpId;
      return prev || emps[0]?.id || '';
    });
  }, [initialEmpId]);

  useEffect(() => {
    refresh().catch((e) => setError((e as Error).message));
  }, [refresh]);

  const emp = employees.find((e) => e.id === empId);

  const register = async () => {
    if (!emp) return;
    setError(null);
    setMessage(null);
    if (!consent) {
      setError('顔登録には本人の同意が必要です。同意チェックを入れてください。');
      return;
    }
    if (emp.face_count >= MAX_FACES) {
      setError(`登録は1人最大${MAX_FACES}枚までです。増やす場合は先にリセットしてください。`);
      return;
    }
    const shot = cameraRef.current?.capture();
    if (!shot) {
      setError('カメラの映像を取得できませんでした。カメラの許可設定を確認してください。');
      return;
    }
    setBusy(true);
    try {
      const res = await apiIndexFace(dataUrlToBase64(shot), emp.id);
      if (!res.ok) throw new Error(res.error?.message || '顔の登録に失敗しました。');
      const next = emp.face_count + 1;
      await updateEmployee(emp.id, { face_count: next });
      setMessage(`${emp.name} さんの顔を登録しました（${next}/${MAX_FACES}枚）。`);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!emp) return;
    if (!window.confirm(`${emp.name} さんの顔登録をすべて削除しますか？`)) return;
    setBusy(true);
    try {
      const res = await apiDeleteFaces(emp.id);
      if (!res.ok) throw new Error(res.error?.message || '顔の削除に失敗しました。');
      await updateEmployee(emp.id, { face_count: 0 });
      setMessage('顔登録をリセットしました。');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 560 }}>
      <h2>顔登録</h2>
      <label style={{ fontSize: 14 }}>
        従業員：
        <select value={empId} onChange={(e) => setEmpId(e.target.value)} style={{ marginLeft: 8, padding: 8 }}>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}（{e.department}／登録 {e.face_count}枚）
            </option>
          ))}
        </select>
      </label>

      <div style={{ marginTop: 16 }}>
        <Camera ref={cameraRef} active />
      </div>
      <p style={{ fontSize: 13, color: '#666' }}>
        1人最大{MAX_FACES}枚まで登録できます。正面・眼鏡あり・少し横向きなど、条件を変えて登録すると判定が安定します。
      </p>

      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        本人の同意を得て顔を登録します
      </label>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button
          onClick={register}
          disabled={busy || !emp}
          style={{ padding: '12px 20px', background: '#f97316', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 16 }}
        >
          この顔を登録する{emp ? `（現在 ${emp.face_count}/${MAX_FACES}枚）` : ''}
        </button>
        <button onClick={reset} disabled={busy || !emp} style={{ padding: '12px 16px' }}>
          登録をリセット
        </button>
      </div>

      {message && <p style={{ background: '#ecfdf5', border: '1px solid #10b981', padding: 10, borderRadius: 8 }}>{message}</p>}
      {error && <p style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8 }}>{error}</p>}
    </div>
  );
}
