import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadAttempts, loadEmployees } from '../lib/store';
import type { Employee, FaceAttemptLog } from '../lib/types';
import { fmtDateTime } from '../lib/utils';

const RESULT_LABEL: Record<string, string> = {
  matched: '本人一致',
  no_match: '本人と判定できず',
  no_face: '顔が検出できず',
  error: 'AWSエラー',
  pin_ok: 'PIN打刻 成功',
  pin_failed: 'PIN打刻 失敗',
  provisional: '仮打刻',
};

export default function LogsPage() {
  const [logs, setLogs] = useState<FaceAttemptLog[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [ls, emps] = await Promise.all([loadAttempts(200), loadEmployees()]);
    setLogs(ls);
    setEmployees(emps);
  }, []);

  useEffect(() => {
    refresh().catch((e) => setError((e as Error).message));
  }, [refresh]);

  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const summary = useMemo(() => {
    const face = logs.filter((l) => ['matched', 'no_match', 'no_face', 'error'].includes(l.result));
    const matched = face.filter((l) => l.result === 'matched').length;
    const rate = face.length ? Math.round((matched / face.length) * 1000) / 10 : null;
    const noMatchSimilarities = logs
      .filter((l) => l.result === 'no_match' && l.similarity != null)
      .map((l) => Number(l.similarity));
    return { total: face.length, matched, rate, noMatchSimilarities };
  }, [logs]);

  return (
    <div>
      <h2>検証ログ</h2>
      <p style={{ fontSize: 14 }}>
        顔判定の試行回数：{summary.total}回 ／ 本人一致：{summary.matched}回
        {summary.rate !== null && ` ／ 一致率：${summary.rate}%（目標 95%以上）`}
      </p>
      <p style={{ fontSize: 13, color: '#666' }}>
        「本人と判定できず」の類似度がしきい値（既定90%）の近くに集まっている場合は、AWS設定タブでしきい値を少し下げる検討ができます。
        他人誤認は0件が目標です。本人なのに落ちる記録と、類似度の分布をここで確認してください。
      </p>
      <button onClick={() => refresh()} style={{ padding: '8px 14px' }}>再読み込み</button>
      {error && <p style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8 }}>{error}</p>}

      <table style={{ marginTop: 16, borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
        <thead>
          <tr>
            {['日時', '従業員', '結果', '類似度', '理由・メモ'].map((h) => (
              <th key={h} style={thStyle}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <tr key={l.id}>
              <td style={tdStyle}>{fmtDateTime(l.created_at)}</td>
              <td style={tdStyle}>{l.employee_id ? empById.get(l.employee_id)?.name ?? '-' : '（未特定）'}</td>
              <td style={tdStyle}>{RESULT_LABEL[l.result] ?? l.result}</td>
              <td style={tdStyle}>{l.similarity != null ? `${Number(l.similarity).toFixed(1)}%` : '-'}</td>
              <td style={tdStyle}>{l.reason ?? ''}</td>
            </tr>
          ))}
          {logs.length === 0 && (
            <tr><td style={tdStyle} colSpan={5}>まだログがありません。打刻やPIN打刻を行うと記録されます。</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const thStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8, background: '#f9fafb', textAlign: 'left' };
const tdStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8 };
