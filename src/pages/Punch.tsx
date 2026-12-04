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
import {
  BREAK_OPTIONS,
  breakDurationLabel,
  breakLabel,
  fmtDateTime,
  fmtTime,
  hashPin,
  isPunchTarget,
} from '../lib/utils';

const MAX_RETRY = 3;
/** 加算用の休憩ボタン（分）。「なし」は別ボタンで合計を0にリセットする */
const BREAK_ADD = [15, 30, 45, 60];

type FailKind = 'no_face' | 'no_match' | 'aws_error' | 'camera';

const FAIL_GUIDE: Record<FailKind, string> = {
  no_face:
    '顔が検出できませんでした。明るい場所で、カメラから40〜60cmの距離で、顔全体が枠に入るようにしてください。',
  no_match:
    '本人と判定できませんでした。帽子・マスク・サングラスを外し、登録したときと同じ条件（眼鏡の有無など）で撮り直してください。',
  aws_error: '顔判定サービス（AWS）でエラーが発生しました。少し待ってから撮り直してください。',
  camera: 'カメラの映像を取得できませんでした。カメラの許可設定を確認してください。',
};

/**
 * 本人の当日の打刻状態（確定打刻のみで判定する。承認待ち・却下は対象外）。
 * A: 出勤なし / B: 出勤済み・退勤なし / C: 退勤済み（最新の確定退勤を保持）
 */
type DayState = { state: 'A' | 'B'; out: null } | { state: 'C'; out: Punch };

function getDayState(empId: string, punches: Punch[]): DayState {
  const now = new Date();
  const isToday = (iso: string) => {
    const d = new Date(iso);
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  };
  const todays = punches.filter(
    (p) => p.employee_id === empId && p.status === 'confirmed' && isToday(p.created_at),
  );
  const outs = todays.filter((p) => p.kind === 'out');
  if (outs.length > 0) {
    const out = outs.reduce((a, b) => (a.created_at > b.created_at ? a : b));
    return { state: 'C', out };
  }
  if (todays.some((p) => p.kind === 'in')) return { state: 'B', out: null };
  return { state: 'A', out: null };
}

/** 状態に応じた休憩の初期値（Cは既存退勤の値、それ以外は標準休憩） */
function initialBreak(emp: Employee, st: DayState): number {
  if (st.state === 'C') return st.out.break_minutes ?? emp.standard_break_minutes;
  return emp.standard_break_minutes;
}

interface FaceAuth {
  emp: Employee;
  photo: string;
  similarity: number | null;
  seconds: number;
}

export default function PunchPage() {
  const cameraRef = useRef<CameraHandle>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [punches, setPunches] = useState<Punch[]>([]);
  const [threshold, setThresholdState] = useState(90);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failKind, setFailKind] = useState<FailKind | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  // 顔判定で本人特定が済んだ状態と、その人の退勤変更モード
  const [faceAuth, setFaceAuth] = useState<FaceAuth | null>(null);
  const [faceChange, setFaceChange] = useState(false);

  // 代替打刻用
  const [fallbackEmpId, setFallbackEmpId] = useState('');
  const [pin, setPin] = useState('');
  const [fbChange, setFbChange] = useState(false);
  const [fbDeclined, setFbDeclined] = useState(false);

  // 休憩の合計（分）。「なし」以外は押すたびに加算される
  const [breakTotal, setBreakTotal] = useState(0);

  const targets = useMemo(() => employees.filter((e) => isPunchTarget(e)), [employees]);
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const fallbackEmp = empById.get(fallbackEmpId);

  const faceState = useMemo(
    () => (faceAuth ? getDayState(faceAuth.emp.id, punches) : null),
    [faceAuth, punches],
  );
  const fbState = useMemo(
    () => (fallbackEmp ? getDayState(fallbackEmp.id, punches) : null),
    [fallbackEmp, punches],
  );
  const pendingCount = useCallback(
    (empId: string) => {
      const now = new Date();
      return punches.filter((p) => {
        if (p.employee_id !== empId || p.status !== 'pending') return false;
        const d = new Date(p.created_at);
        return (
          d.getFullYear() === now.getFullYear() &&
          d.getMonth() === now.getMonth() &&
          d.getDate() === now.getDate()
        );
      }).length;
    },
    [punches],
  );

  const refresh = useCallback(async () => {
    const [emps, ps, th] = await Promise.all([loadEmployees(), loadPunches(200), getThreshold()]);
    setEmployees(emps);
    setPunches(ps);
    setThresholdState(th);
    setFallbackEmpId((prev) => prev || emps.find((e) => isPunchTarget(e))?.id || '');
  }, []);

  useEffect(() => {
    refresh().catch((e) => setMessage(`読み込みエラー: ${(e as Error).message}`));
  }, [refresh]);

  // 代替打刻の対象者が切り替わったら、その人の状態に応じた休憩初期値にする
  useEffect(() => {
    if (!fallbackEmp) return;
    setBreakTotal(initialBreak(fallbackEmp, getDayState(fallbackEmp.id, punches)));
    // punches の更新では初期化し直さない（対象者の切替時のみ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fallbackEmpId]);

  /** 顔判定だけを行う（記録はまだしない）。成功したら本人と状態を保持する */
  const doIdentify = async () => {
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
      await logAttempt({
        employee_id: emp.id,
        result: 'matched',
        similarity: res.similarity ?? null,
      });
      setFailKind(null);
      setRetryCount(0);
      setFaceChange(false);
      setFaceAuth({
        emp,
        photo: shot,
        similarity: res.similarity ?? null,
        seconds: res.processingSeconds ?? seconds,
      });
      setBreakTotal(initialBreak(emp, getDayState(emp.id, punches)));
    } catch (e) {
      setFailKind('aws_error');
      setRetryCount((c) => c + 1);
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const resetFace = () => {
    setFaceAuth(null);
    setFaceChange(false);
  };

  const declineFaceChange = () => {
    if (!faceAuth) return;
    setMessage(`${faceAuth.emp.name} さんの退勤時間は変更しませんでした。`);
    resetFace();
  };

  /** 顔打刻の出勤を記録する（状態Aのみ） */
  const recordFaceIn = async () => {
    if (!faceAuth) return;
    setBusy(true);
    try {
      await insertPunch({
        employee_id: faceAuth.emp.id,
        kind: 'in',
        method: 'face',
        status: 'confirmed',
        similarity: faceAuth.similarity,
        processing_seconds: faceAuth.seconds,
        photo_data_url: faceAuth.photo,
        break_minutes: null,
      });
      setMessage(
        `${faceAuth.emp.name} さんの出勤を記録しました` +
          `（類似度 ${faceAuth.similarity?.toFixed(1) ?? '-'}% / ${faceAuth.seconds.toFixed(1)}秒）`,
      );
      resetFace();
      await refresh();
    } catch (e) {
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  /** 顔打刻の退勤。状態Bは新規記録、状態Cの変更モードでは既存の退勤打刻を更新する */
  const recordFaceOut = async () => {
    if (!faceAuth || !faceState) return;
    setBusy(true);
    try {
      if (faceState.state === 'C' && faceChange) {
        await updatePunch(faceState.out.id, {
          created_at: new Date().toISOString(),
          break_minutes: breakTotal,
        });
        setMessage(
          `${faceAuth.emp.name} さんの退勤時間を変更しました（休憩 ${breakDurationLabel(breakTotal)}）。`,
        );
      } else {
        await insertPunch({
          employee_id: faceAuth.emp.id,
          kind: 'out',
          method: 'face',
          status: 'confirmed',
          similarity: faceAuth.similarity,
          processing_seconds: faceAuth.seconds,
          photo_data_url: faceAuth.photo,
          break_minutes: breakTotal,
        });
        setMessage(
          `${faceAuth.emp.name} さんの退勤を記録しました` +
            `（類似度 ${faceAuth.similarity?.toFixed(1) ?? '-'}% / ${faceAuth.seconds.toFixed(1)}秒）`,
        );
      }
      resetFace();
      await refresh();
    } catch (e) {
      setMessage(`エラー: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  /** PIN照合（記録時に行う）。一致したら true */
  const verifyPin = async (): Promise<boolean> => {
    if (!fallbackEmp) return false;
    if (!/^\d{4}$/.test(pin)) {
      setMessage('4桁のPINを入力してください。');
      return false;
    }
    const hash = await hashPin(pin);
    if (!fallbackEmp.pin_hash || fallbackEmp.pin_hash !== hash) {
      await logAttempt({ employee_id: fallbackEmp.id, result: 'pin_failed', reason: 'PIN不一致' });
      setMessage('PINが一致しません。');
      return false;
    }
    return true;
  };

  const doPinPunch = async (kind: PunchKind) => {
    if (!fallbackEmp) return;
    setBusy(true);
    try {
      if (!(await verifyPin())) return;
      await insertPunch({
        employee_id: fallbackEmp.id,
        kind,
        method: 'pin',
        status: 'confirmed',
        break_minutes: kind === 'out' ? breakTotal : null,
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

  /** PINでの退勤時間の変更（状態C・変更モード）。新規打刻は作らず既存の退勤打刻を更新する */
  const doPinChangeOut = async () => {
    if (!fallbackEmp || !fbState || fbState.state !== 'C') return;
    setBusy(true);
    try {
      if (!(await verifyPin())) return;
      await updatePunch(fbState.out.id, {
        created_at: new Date().toISOString(),
        break_minutes: breakTotal,
      });
      await logAttempt({ employee_id: fallbackEmp.id, result: 'pin_ok', reason: '退勤時間の変更' });
      setPin('');
      setFbChange(false);
      setMessage(
        `${fallbackEmp.name} さんの退勤時間をPINで変更しました（休憩 ${breakDurationLabel(breakTotal)}）。`,
      );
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
        break_minutes: kind === 'out' ? breakTotal : null,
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

  /** 休憩の加算ボタンと合計表示（右側）。退勤を出す場面でのみ表示する */
  const breakSelector = (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          onClick={() => setBreakTotal(0)}
          style={{
            padding: '12px 16px',
            fontSize: 16,
            borderRadius: 8,
            border: '1px solid #ccc',
            background: breakTotal === 0 ? '#f97316' : '#fff',
            color: breakTotal === 0 ? '#fff' : '#111',
            cursor: 'pointer',
          }}
        >
          なし
        </button>
        {BREAK_ADD.map((m) => (
          <button
            key={m}
            onClick={() => setBreakTotal((t) => t + m)}
            style={{
              padding: '12px 16px',
              fontSize: 16,
              borderRadius: 8,
              border: '1px solid #ccc',
              background: '#fff',
              color: '#111',
              cursor: 'pointer',
            }}
          >
            {breakLabel(m)}
          </button>
        ))}
        <span style={{ fontSize: 18, marginLeft: 8 }}>
          合計：<strong>{breakDurationLabel(breakTotal)}</strong>
        </span>
      </div>
      <p style={{ fontSize: 13, color: '#666' }}>
        休憩ボタンは押すたびに合計へ加算されます（例：1時間を押してから15分を押すと合計1時間15分）。
        「なし」を押すと合計がリセットされます。初期値はその人の標準休憩時間です。
      </p>
    </div>
  );

  const bigButton = (bg: string): React.CSSProperties => ({
    flex: 1,
    padding: 18,
    fontSize: 20,
    borderRadius: 8,
    background: bg,
    color: '#fff',
    border: 'none',
    cursor: 'pointer',
  });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 480px) 1fr', gap: 24 }}>
      <div>
        <h2>1. カメラに顔を向ける</h2>
        <Camera ref={cameraRef} active />
        <p style={{ fontSize: 13, color: '#666' }}>
          Windows PC の Web カメラ（内蔵・USB）を使います。ブラウザは Chrome / Edge をお使いください。
          初回はカメラの許可を求める表示が出るので「許可」を選んでください。
        </p>

        <h2>2. 顔判定で本人を確認する</h2>
        {!faceAuth && (
          <button
            onClick={doIdentify}
            disabled={busy}
            style={{ width: '100%', padding: 18, fontSize: 20, borderRadius: 8, background: '#f97316', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            顔判定する
          </button>
        )}

        {faceAuth && faceState && (
          <div style={{ border: '1px solid #10b981', background: '#ecfdf5', borderRadius: 8, padding: 16 }}>
            <p style={{ marginTop: 0 }}>
              <strong>{faceAuth.emp.name}</strong> さんを確認しました
              （類似度 {faceAuth.similarity?.toFixed(1) ?? '-'}% / {faceAuth.seconds.toFixed(1)}秒）
            </p>
            {pendingCount(faceAuth.emp.id) > 0 && (
              <p style={{ fontSize: 13, color: '#b45309' }}>
                承認待ちの仮打刻が {pendingCount(faceAuth.emp.id)} 件あります（右の「最近の打刻」で確認できます）。
              </p>
            )}

            {faceState.state === 'A' && (
              <div style={{ display: 'flex' }}>
                <button onClick={recordFaceIn} disabled={busy} style={bigButton('#f97316')}>
                  出勤
                </button>
              </div>
            )}

            {faceState.state === 'B' && (
              <>
                <h3 style={{ margin: '8px 0' }}>休憩を選ぶ（退勤のとき）</h3>
                {breakSelector}
                <div style={{ display: 'flex', marginTop: 8 }}>
                  <button onClick={recordFaceOut} disabled={busy} style={bigButton('#111')}>
                    退勤
                  </button>
                </div>
              </>
            )}

            {faceState.state === 'C' && !faceChange && (
              <>
                <p>
                  {faceAuth.emp.name} さんは本日退勤済みです（退勤 {fmtTime(faceState.out.created_at)}）。
                  <br />
                  <strong>退勤時間を変更しますか？</strong>
                </p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => {
                      setFaceChange(true);
                      setBreakTotal(faceState.out.break_minutes ?? faceAuth.emp.standard_break_minutes);
                    }}
                    disabled={busy}
                    style={{ padding: '12px 16px', fontSize: 16 }}
                  >
                    変更する
                  </button>
                  <button onClick={declineFaceChange} disabled={busy} style={{ padding: '12px 16px', fontSize: 16 }}>
                    変更しない
                  </button>
                </div>
              </>
            )}

            {faceState.state === 'C' && faceChange && (
              <>
                <h3 style={{ margin: '8px 0' }}>休憩を選ぶ（退勤のとき）</h3>
                {breakSelector}
                <div style={{ display: 'flex', marginTop: 8 }}>
                  <button onClick={recordFaceOut} disabled={busy} style={bigButton('#111')}>
                    退勤時間を変更する
                  </button>
                </div>
              </>
            )}

            <button
              onClick={resetFace}
              disabled={busy}
              style={{ marginTop: 12, background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', fontSize: 14, padding: 0 }}
            >
              やめる（別の人でやり直す）
            </button>
          </div>
        )}

        {message && (
          <p style={{ background: '#ecfdf5', border: '1px solid #10b981', padding: 12, borderRadius: 8 }}>{message}</p>
        )}
        {failKind && (
          <div style={{ background: '#fff7ed', border: '1px solid #f97316', padding: 12, borderRadius: 8 }}>
            <p style={{ margin: 0 }}>{FAIL_GUIDE[failKind]}</p>
            <p style={{ margin: '6px 0 0', fontSize: 13 }}>
              撮り直しはあと {Math.max(0, MAX_RETRY - retryCount)} 回まで試せます
              （上の「顔判定する」ボタンをもう一度押してください）。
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
                  setFbChange(false);
                  setFbDeclined(false);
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

            {fallbackEmp && fbState && (
              <div style={{ marginTop: 12 }}>
                {fbState.state === 'A' && <p style={{ margin: 0 }}>{fallbackEmp.name} さんは本日まだ出勤していません。</p>}
                {fbState.state === 'B' && <p style={{ margin: 0 }}>{fallbackEmp.name} さんは出勤済みです（退勤できます）。</p>}
                {pendingCount(fallbackEmp.id) > 0 && (
                  <p style={{ fontSize: 13, color: '#b45309', margin: '6px 0 0' }}>
                    承認待ちの仮打刻が {pendingCount(fallbackEmp.id)} 件あります（右の「最近の打刻」で確認できます）。
                  </p>
                )}
                {fbState.state === 'C' && !fbChange && !fbDeclined && (
                  <>
                    <p style={{ margin: 0 }}>
                      {fallbackEmp.name} さんは本日退勤済みです（退勤 {fmtTime(fbState.out.created_at)}）。
                      <br />
                      <strong>退勤時間を変更しますか？</strong>
                    </p>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button
                        onClick={() => {
                          setFbChange(true);
                          setBreakTotal(fbState.out.break_minutes ?? fallbackEmp.standard_break_minutes);
                        }}
                        disabled={busy}
                        style={{ padding: '10px 14px' }}
                      >
                        変更する
                      </button>
                      <button
                        onClick={() => {
                          setFbDeclined(true);
                          setMessage(`${fallbackEmp.name} さんの退勤時間は変更しませんでした。`);
                        }}
                        disabled={busy}
                        style={{ padding: '10px 14px' }}
                      >
                        変更しない
                      </button>
                    </div>
                  </>
                )}
                {fbState.state === 'C' && !fbChange && fbDeclined && (
                  <p style={{ margin: 0 }}>退勤時間は変更しませんでした。</p>
                )}
                {(fbState.state === 'B' || (fbState.state === 'C' && fbChange)) && (
                  <>
                    <h4 style={{ marginBottom: 8 }}>休憩を選ぶ（退勤のとき）</h4>
                    {breakSelector}
                  </>
                )}
              </div>
            )}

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
              {fbState?.state === 'A' && (
                <button onClick={() => doPinPunch('in')} disabled={busy} style={{ padding: '10px 14px' }}>
                  PINで出勤
                </button>
              )}
              {fbState?.state === 'B' && (
                <button onClick={() => doPinPunch('out')} disabled={busy} style={{ padding: '10px 14px' }}>
                  PINで退勤
                </button>
              )}
              {fbState?.state === 'C' && fbChange && (
                <button onClick={doPinChangeOut} disabled={busy} style={{ padding: '10px 14px' }}>
                  PINで退勤時間を変更
                </button>
              )}
              {fbState?.state === 'C' && !fbChange && (
                <span style={{ fontSize: 13, color: '#666' }}>
                  退勤済みのため、変更する場合のみ上の「変更する」を押してください。
                </span>
              )}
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
            {fbState?.state === 'C' ? (
              <p style={{ fontSize: 13, color: '#b45309' }}>
                本日退勤済みのため、仮打刻では退勤時間を変更できません。変更は顔判定またはPINで行ってください。
              </p>
            ) : (
              <div style={{ display: 'flex', gap: 8 }}>
                {fbState?.state === 'A' && (
                  <button onClick={() => doProvisional('in')} disabled={busy} style={{ padding: '10px 14px' }}>
                    仮打刻（出勤）
                  </button>
                )}
                {fbState?.state === 'B' && (
                  <button onClick={() => doProvisional('out')} disabled={busy} style={{ padding: '10px 14px' }}>
                    仮打刻（退勤）
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div>
        <h2>最近の打刻</h2>
        {punches.length === 0 && <p>まだ打刻記録がありません。</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {punches.map((p) => {
            const emp = empById.get(p.employee_id);
            const curBreak = p.break_minutes ?? 0;
            const breakOpts = (BREAK_OPTIONS as readonly number[]).includes(curBreak)
              ? [...BREAK_OPTIONS]
              : [...BREAK_OPTIONS, curBreak].sort((a, b) => a - b);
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
                        value={curBreak}
                        onChange={(e) => changeBreak(p, Number(e.target.value))}
                        style={{ marginLeft: 6, padding: 4 }}
                      >
                        {breakOpts.map((m) => (
                          <option key={m} value={m}>
                            {breakDurationLabel(m)}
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
