import { useEffect, useMemo, useState } from 'react';
import { loadEmployees, loadPunchesInRange } from '../lib/store';
import type { Employee, Punch } from '../lib/types';
import { breakLabel } from '../lib/utils';

interface Row {
  employee: Employee;
  days: number;
  totalMinutes: number; // 休憩控除後・15分切捨て前の実働
  payableMinutes: number; // 15分切捨て後
  breakMinutes: number;
  wage: number;
}

function todayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

export default function WagesPage() {
  const [from, setFrom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [to, setTo] = useState(() => todayStr());
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [unpaired, setUnpaired] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    loadEmployees().then(setEmployees).catch((e) => setError((e as Error).message));
  }, []);

  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const calc = async () => {
    setError(null);
    try {
      const fromIso = new Date(`${from}T00:00:00`).toISOString();
      const toIso = new Date(`${to}T23:59:59`).toISOString();
      const punches = (await loadPunchesInRange(fromIso, toIso)).filter(
        (p) => p.status === 'confirmed', // 承認済み（確定）のみ集計。承認待ちの仮打刻は入らない
      );
      const byEmp = new Map<string, Punch[]>();
      for (const p of punches) {
        const arr = byEmp.get(p.employee_id) ?? [];
        arr.push(p);
        byEmp.set(p.employee_id, arr);
      }
      const result: Row[] = [];
      const notes: string[] = [];
      for (const [empId, list] of byEmp) {
        const emp = empById.get(empId);
        if (!emp || emp.pay_type !== 'hourly') continue;
        list.sort((a, b) => a.created_at.localeCompare(b.created_at));
        let open: Punch | null = null;
        let days = 0;
        let total = 0;
        let payable = 0;
        let brk = 0;
        for (const p of list) {
          if (p.kind === 'in') {
            if (open) notes.push(`${emp.name}: 出勤が重なっています（${open.created_at}）`);
            open = p;
          } else if (open) {
            const start = new Date(open.created_at).getTime();
            const end = new Date(p.created_at).getTime();
            const raw = Math.max(0, Math.floor((end - start) / 60000));
            const b = p.break_minutes ?? emp.standard_break_minutes;
            const worked = Math.max(0, raw - b);
            const floored = Math.floor(worked / 15) * 15; // 15分切捨て
            days++;
            total += worked;
            payable += floored;
            brk += b;
            open = null;
          }
        }
        if (open) notes.push(`${emp.name}: 退勤が未打刻の出勤があります（${open.created_at}）`);
        const wage = Math.floor((payable / 60) * (emp.hourly_wage ?? 0));
        result.push({ employee: emp, days, totalMinutes: total, payableMinutes: payable, breakMinutes: brk, wage });
      }
      result.sort((a, b) => a.employee.furigana.localeCompare(b.employee.furigana, 'ja'));
      setRows(result);
      setUnpaired(notes);
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const hm = (min: number) => `${Math.floor(min / 60)}時間${min % 60}分`;

  return (
    <div>
      <h2>時給集計</h2>
      <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
        <label>開始日<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ display: 'block', padding: 8, marginTop: 4 }} /></label>
        <label>終了日<input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ display: 'block', padding: 8, marginTop: 4 }} /></label>
        <button onClick={calc} style={{ padding: '10px 20px', background: '#f97316', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
          集計する
        </button>
      </div>
      <p style={{ fontSize: 13, color: '#666' }}>
        時給者のみ対象です。出勤→退勤のペアごとに、休憩を差し引き、15分単位で切り捨てて計算します。
        仮打刻は管理者が承認した分だけ入ります。給与計算（社会保険・所得税）は行わず、結果を給与ソフトへ渡す前提です。
      </p>
      {error && <p style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8 }}>{error}</p>}

      {done && (
        <table style={{ marginTop: 16, borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
          <thead>
            <tr>
              {['氏名', '出勤日数', '実働（休憩控除後）', '休憩控除', '支給対象（15分切捨て）', '時給', '賃金'].map((h) => (
                <th key={h} style={thStyle}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee.id}>
                <td style={tdStyle}>{r.employee.name}</td>
                <td style={tdStyle}>{r.days}日</td>
                <td style={tdStyle}>{hm(r.totalMinutes)}</td>
                <td style={tdStyle}>{hm(r.breakMinutes)}</td>
                <td style={tdStyle}>{hm(r.payableMinutes)}</td>
                <td style={tdStyle}>{r.employee.hourly_wage?.toLocaleString() ?? '-'}円</td>
                <td style={{ ...tdStyle, fontWeight: 'bold' }}>{r.wage.toLocaleString()}円</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td style={tdStyle} colSpan={7}>対象期間に時給者の確定打刻がありません。</td></tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td style={tdStyle} colSpan={6}>合計</td>
                <td style={{ ...tdStyle, fontWeight: 'bold' }}>
                  {rows.reduce((s, r) => s + r.wage, 0).toLocaleString()}円
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {unpaired.length > 0 && (
        <div style={{ marginTop: 12, background: '#fff7ed', border: '1px solid #f97316', padding: 10, borderRadius: 8, fontSize: 13 }}>
          {unpaired.map((n, i) => (
            <div key={i}>・{n}</div>
          ))}
        </div>
      )}
      <p style={{ fontSize: 12, color: '#888' }}>休憩の内訳は各日の退勤打刻に記録された休憩（{breakLabel(60)}など）を使います。</p>
    </div>
  );
}

const thStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8, background: '#f9fafb', textAlign: 'left' };
const tdStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8 };
