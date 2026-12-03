import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Camera, { type CameraHandle } from '../components/Camera';
import { apiSearchFace, dataUrlToBase64 } from '../lib/api';
import {
  getThreshold,
  insertPunch,
  loadEmployees,
  loadPunches,
  logAttempt,
  updatePunch,
} from '../lib/store';
import type { Employee, Punch, PunchKind } from '../lib/types';
import { BREAK_OPTIONS, breakLabel, fmtDateTime, hashPin, isPunchTarget } from '../lib/utils';

const MAX_RETRY = 3;

type FailKind = 'no_face' | 'no_match' | 'aws_error' | 'camera';

const FAIL_GUIDE: Record<FailKind, string> = {
  no_face:
    '顔が検出できませんでした。明るい場所で、カメラから40〜60cmの距離で、顔全体が枠に入るようにしてください。',
  no_match:
    '本人と判定できませんでした。帽子・マスク・サングラスを外し、登録したときと同じ条件（眼鏡の有無など）で撮り直してください。',
  aws_error: '顔判定サービス（AWS）でエラーが発生しました。少し待ってから撮り直してください。',
  camera: 'カメラの映像を取得できませんでした。カメラの許可設定を確認してください。',
};

export default function PunchPage() {
  const cameraRef = useRef<CameraHandle>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [punches, setPunches] = useState<Punch[]>([]);
  const [threshold, setThresholdState] = useState(90);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failKind, setFailKind] = useState<FailKind | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [lastKind, setLastKind] = useState<PunchKind>('in');

  // 代替打刻用
  const [fallbackEmpId, setFallbackEmpId] = useState('');
  const [pin, setPin] = useState('');
  const [breakTouched, setBreakTouched] = useState(false);
  const [breakMinutes, setBreakMinutes] = useState(0);

  const targets = useMemo(() => employees.filter((e) => isPunchTarget(e)), [employees]);
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const fallbackEmp = empById.get(fallbackEmpId);

  const refresh = useCallback(async () => {
    const [emps, ps, th] = await Promise.all([loadEmployees(), loadPunches(100), getThreshold()]);
    setEmployees(emps);
    setPunches(ps);
    setThresholdState(th);
    setFallbackEmpId((prev) => prev || emps.find((e) => isPunchTarget(e))?.id || '');
  }, []);

  useEffect(() => {
    refresh().catch((e) => setMessage(`読み込みエラー: ${(e as Error).message}`));
  }, [refresh]);

  // 代替打刻の対象者を選んだら、その人の標準休憩を初期選択にする
  useEffect(() => {
    if (fallbackEmp && !breakTouched) setBreakMinutes(fallbackEmp.standard_break_minutes);
  }, [fallbackEmp, breakTouched]);

  const doFacePunch = async (kind: PunchKind) => {
    setLastKind(kind);
    setBusy(true);
    setMessage(null);
    try {
      const shot = cameraRef.current?.capture();
      if (!shot) {
        setFailKind('camera');
        setRetryCount((c) => c + 1);
        return;
      }
      const started = performance.now();
      const res = await apiSearchFace(dataUrlToBase64(shot), threshold);
      const seconds = (performance.now() - started) / 1000;
      if (!res.ok) {
        const code = res.error?.code || '';
        const isNoFace =
          code === 'InvalidParameterException' || code === 'InvalidImageFormatException';
        setFailKind(isNoFace ? 'no_face' : 'aws_error');
        setRetryCount((c) => c + 1);
        await logAttempt({
          employee_id: null,
          result: isNoFace ? 'no_face' : 'error',
          reason: `${code}: ${res.error?.message || ''}`,
        });
        return;
      }
      if (!res.matched || !res.externalId) {
        setFailKind('no_match');
        setRetryCount((c) => c + 1);
        await logAttempt({ employee_id: null, result: 'no_match', reason: 'しきい値未満または未登録' });
        return;
      }
      const emp = empById.get(res.externalId);
      if (!emp) {
        setFailKind('no_match');
        setRetryCount((c) => c + 1);
        await logAttempt({ employee_id: null, result: 'no_match', reason: '一致した従業員がマスタにありません' });
        return;
      }
      const brk = kind === 'out' ? (breakTouched ? breakMinutes : emp.standard_break_minutes) : null;
      await insertPunch({
        employee_id: emp.id,
        kind,
        method: 'face',
        status: 'confirmed',
        similarity: res.similarity ?? null,
        processing_seconds: res.processingSeconds ?? seconds,
        photo_data_url: shot,
        break_minutes: brk,
      });
      await logAttempt({
        employee_id: emp.id,
        result: 'matched',
        similarity: res.similarity ?? null,
      });
      setFailKind(null);
      setRetryCount(0);
      setMessage(
        `${emp.name} さんの${kind === 'in' ? '出勤' : '退勤'}を記録しました` +
          `（類似度 ${res.similarity?.toFixed(1) ?? '-'}% / ${(
            res.processingSeconds ?? seconds
          ).toFixed(1)}秒）`,
      );
      await refresh();
    } catch (e) {
      setFailKind('aws_error');
      setRetryCount((c) => c + 1);
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const doPinPunch = async (kind: PunchKind) => {
    if (!fallbackEmp) return;
    if (!/^\d{4}$/.test(pin)) {
      setMessage('4桁のPINを入力してください。');
      return;
    }
    setBusy(true);
    try {
      const hash = await hashPin(pin);
      if (!fallbackEmp.pin_hash || fallbackEmp.pin_hash !== hash) {
        await logAttempt({ employee_id: fallbackEmp.id, result: 'pin_failed', reason: 'PIN不一致' });
        setMessage('PINが一致しません。');
        return;
      }
      await insertPunch({
        employee_id: fallbackEmp.id,
        kind,
        method: 'pin',
        status: 'confirmed',
        break_minutes: kind === 'out' ? breakMinutes : null,
      });
      await logAttempt({ employee_id: fallbackEmp.id, result: 'pin_ok' });
      setPin('');
      setMessage(`${fallbackEmp.name} さんの${kind === 'in' ? '出勤' : '退勤'}をPINで記録しました。`);
      await refresh();
    } catch (e) {
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const doProvisional = async (kind: PunchKind) => {
    if (!fallbackEmp) return;
    const shot = cameraRef.current?.capture();
    if (!shot) {
      setMessage('仮打刻にはその場の写真が必要です。カメラの映像を確認してください。');
      return;
    }
    setBusy(true);
    try {
      await insertPunch({
        employee_id: fallbackEmp.id,
        kind,
        method: 'provisional',
        status: 'pending',
        photo_data_url: shot,
        break_minutes: kind === 'out' ? breakMinutes : null,
      });
      await logAttempt({ employee_id: fallbackEmp.id, result: 'provisional', reason: '仮打刻（承認待ち）' });
      setMessage(
        `${fallbackEmp.name} さんの仮打刻を保存しました。管理者の承認後に正式な打刻として集計に入ります。`,
      );
      await refresh();
    } catch (e) {
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const changeBreak = async (p: Punch, v: number) => {
    await updatePunch(p.id, { break_minutes: v });
    await refresh();
  };

  const judge = async (p: Punch, status: 'confirmed' | 'rejected') => {
    await updatePunch(p.id, { status });
    await refresh();
  };

  const showFallback = failKind !== null && retryCount >= 1;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 480px) 1fr', gap: 24 }}>
      <div>
        <h2>1. カメラに顔を向ける</h2>
        <Camera ref={cameraRef} active />
        <p style={{ fontSize: 13, color: '#666' }}>
          Windows PC の Web カメラ（内蔵・USB）を使います。ブラウザは Chrome / Edge をお使いください。
          初回はカメラの許可を求める表示が出るので「許可」を選んでください。
        </p>

        <h2>2. 休憩を選ぶ（退勤のとき）</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {BREAK_OPTIONS.map((m) => (
            <button
              key={m}
              onClick={() => {
                setBreakMinutes(m);
                setBreakTouched(true);
              }}
              style={{
                padding: '12px 16px',
                fontSize: 16,
                borderRadius: 8,
                border: '1px solid #ccc',
                background: breakMinutes === m ? '#f97316' : '#fff',
                color: breakMinutes === m ? '#fff' : '#111',
                cursor: 'pointer',
              }}
            >
              {breakLabel(m)}
            </button>
          ))}
        </div>
        <p style={{ fontSize: 13, color: '#666' }}>
          休憩は開始・終了の打刻ではなく、上のボタンで選ぶ方式です。選ばなかった場合は、その人の標準休憩時間が使われます。
        </p>

        <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
          <button
            onClick={() => doFacePunch('in')}
            disabled={busy}
            style={{ flex: 1, padding: 18, fontSize: 20, borderRadius: 8, background: '#f97316', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            出勤
          </button>
          <button
            onClick={() => doFacePunch('out')}
            disabled={busy}
            style={{ flex: 1, padding: 18, fontSize: 20, borderRadius: 8, background: '#111', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            退勤
          </button>
        </div>

        {message && (
          <p style={{ background: '#ecfdf5', border: '1px solid #10b981', padding: 12, borderRadius: 8 }}>{message}</p>
        )}
        {failKind && (
          <div style={{ background: '#fff7ed', border: '1px solid #f97316', padding: 12, borderRadius: 8 }}>
            <p style={{ margin: 0 }}>{FAIL_GUIDE[failKind]}</p>
            <p style={{ margin: '6px 0 0', fontSize: 13 }}>
              撮り直しはあと {Math.max(0, MAX_RETRY - retryCount)} 回まで試せます
              （上の出勤／退勤ボタンをもう一度押してください）。
              {retryCount >= MAX_RETRY && ' 上限に達しました。下の代替打刻をご利用ください。'}
            </p>
          </div>
        )}

        {showFallback && (
          <div style={{ marginTop: 16, border: '1px solid #ddd', borderRadius: 8, padding: 16 }}>
            <h3 style={{ marginTop: 0 }}>顔判定ができないとき（代替の打刻）</h3>
            <label style={{ fontSize: 14 }}>
              対象者：
              <select
                value={fallbackEmpId}
                onChange={(e) => {
                  setFallbackEmpId(e.target.value);
                  setBreakTouched(false);
                }}
                style={{ marginLeft: 8, padding: 6 }}
              >
                {targets.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}（{e.department}）
                  </option>
                ))}
              </select>
            </label>

            <h4>① PINで打刻する</h4>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                placeholder="4桁のPIN"
                style={{ padding: 10, fontSize: 16, width: 140 }}
              />
              <button onClick={() => doPinPunch('in')} disabled={busy} style={{ padding: '10px 14px' }}>
                PINで出勤
              </button>
              <button onClick={() => doPinPunch('out')} disabled={busy} style={{ padding: '10px 14px' }}>
                PINで退勤
              </button>
            </div>
            {fallbackEmp && !fallbackEmp.pin_hash && (
              <p style={{ fontSize: 13, color: '#b45309' }}>
                この方にはPINが未設定です。従業員マスタで設定してください。
              </p>
            )}

            <h4>② 写真で仮打刻する（管理者承認）</h4>
            <p style={{ fontSize: 13, color: '#666' }}>
              PINも使えないときは、その場で撮った写真と氏名・時刻を「仮打刻（承認待ち）」として保存します。
              管理者が下の承認欄で写真を確認し承認すると、正式な打刻として時給集計に入ります。
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => doProvisional('in')} disabled={busy} style={{ padding: '10px 14px' }}>
                仮打刻（出勤）
              </button>
              <button onClick={() => doProvisional('out')} disabled={busy} style={{ padding: '10px 14px' }}>
                仮打刻（退勤）
              </button>
            </div>
          </div>
        )}
      </div>

      <div>
        <h2>最近の打刻</h2>
        {punches.length === 0 && <p>まだ打刻記録がありません。</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {punches.map((p) => {
            const emp = empById.get(p.employee_id);
            return (
              <div key={p.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, display: 'flex', gap: 12 }}>
                {p.photo_data_url && (
                  <img src={p.photo_data_url} alt="打刻時の写真" style={{ width: 72, height: 54, objectFit: 'cover', borderRadius: 6 }} />
                )}
                <div style={{ flex: 1, fontSize: 14 }}>
                  <div>
                    <strong>{emp?.name ?? '(削除済み)'}</strong> ／ {p.kind === 'in' ? '出勤' : '退勤'} ／{' '}
                    {fmtDateTime(p.created_at)}
                  </div>
                  <div style={{ color: '#555' }}>
                    方法: {p.method === 'face' ? '顔' : p.method === 'pin' ? 'PIN' : '仮打刻'}
                    {p.similarity != null && ` ／ 類似度 ${Number(p.similarity).toFixed(1)}%`}
                    {p.processing_seconds != null && ` ／ ${Number(p.processing_seconds).toFixed(1)}秒`}
                    {' ／ 状態: '}
                    {p.status === 'confirmed' ? '確定' : p.status === 'pending' ? '承認待ち' : '却下'}
                  </div>
                  {p.kind === 'out' && (
                    <div style={{ marginTop: 6 }}>
                      休憩：
                      <select
                        value={p.break_minutes ?? 0}
                        onChange={(e) => changeBreak(p, Number(e.target.value))}
                        style={{ marginLeft: 6, padding: 4 }}
                      >
                        {BREAK_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {breakLabel(m)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {p.status === 'pending' && (
                    <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                      <button onClick={() => judge(p, 'confirmed')} style={{ padding: '6px 12px' }}>
                        承認する
                      </button>
                      <button onClick={() => judge(p, 'rejected')} style={{ padding: '6px 12px' }}>
                        却下する
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p style={{ fontSize: 12, color: '#888' }}>
          打刻時の写真は記録として保存され、あとから管理者が確認できます（写真かざし等のなりすまし対策）。
        </p>
      </div>
    </div>
  );
}
