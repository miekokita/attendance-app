import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { loadEmployees, loadPunchesInRange } from '../lib/store';
import type { Employee, Punch } from '../lib/types';
import { breakLabel, fmtTime } from '../lib/utils';

interface Row {
  employee: Employee;
  days: number;
  totalMinutes: number; // 休憩控除後・15分切捨て前の実働
  payableMinutes: number; // 15分切捨て後
  breakMinutes: number;
  wage: number;
}

/** 日別明細（Excel「明細」シート用）。集計と同じペア計算で作る */
interface DetailRow {
  employee: Employee;
  date: string; // 出勤日 yyyy-mm-dd
  inAt: string; // 出勤時刻 HH:mm
  outAt: string; // 退勤時刻 HH:mm
  breakMinutes: number;
  workedMinutes: number; // 実働（休憩控除後・15分切捨て前）
  payableMinutes: number; // 15分切捨て後
  method: string; // 打刻方式ラベル
  status: string; // 状態ラベル
}

interface DeptTotal {
  department: string;
  count: number; // 人数
  days: number;
  totalMinutes: number;
  payableMinutes: number;
  wage: number;
}

function methodLabel(m: Punch['method']): string {
  return m === 'face' ? '顔' : m === 'pin' ? 'PIN' : '仮打刻';
}

function statusLabel(s: Punch['status']): string {
  return s === 'confirmed' ? '確定' : s === 'pending' ? '承認待ち' : '却下';
}

function dateStrOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 分 → 時間（小数2桁）。Excelで金額と突き合わせられるよう数値で出す */
function hoursOf(min: number): number {
  return Math.round((min / 60) * 100) / 100;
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
  const [details, setDetails] = useState<DetailRow[]>([]);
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
      const allDetails: DetailRow[] = [];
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
            const inMethod = methodLabel(open.method);
            const outMethod = methodLabel(p.method);
            allDetails.push({
              employee: emp,
              date: dateStrOf(open.created_at),
              inAt: fmtTime(open.created_at),
              outAt: fmtTime(p.created_at),
              breakMinutes: b,
              workedMinutes: worked,
              payableMinutes: floored,
              method: inMethod === outMethod ? inMethod : `${inMethod}・${outMethod}`,
              status: statusLabel(open.status),
            });
            open = null;
          }
        }
        if (open) notes.push(`${emp.name}: 退勤が未打刻の出勤があります（${open.created_at}）`);
        const wage = Math.floor((payable / 60) * (emp.hourly_wage ?? 0));
        result.push({ employee: emp, days, totalMinutes: total, payableMinutes: payable, breakMinutes: brk, wage });
      }
      result.sort((a, b) => a.employee.furigana.localeCompare(b.employee.furigana, 'ja'));
      // 明細は 部署 → 氏名（フリガナ）→ 日付 の順に並べる
      allDetails.sort(
        (a, b) =>
          a.employee.department.localeCompare(b.employee.department, 'ja') ||
          a.employee.furigana.localeCompare(b.employee.furigana, 'ja') ||
          a.date.localeCompare(b.date),
      );
      setRows(result);
      setDetails(allDetails);
      setUnpaired(notes);
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const hm = (min: number) => `${Math.floor(min / 60)}時間${min % 60}分`;

  // 部署ごとの小計（個人別 rows から集約するだけ。計算条件は集計と同じ）
  const deptTotals = useMemo<DeptTotal[]>(() => {
    const map = new Map<string, DeptTotal>();
    for (const r of rows) {
      const d = map.get(r.employee.department) ?? {
        department: r.employee.department,
        count: 0,
        days: 0,
        totalMinutes: 0,
        payableMinutes: 0,
        wage: 0,
      };
      d.count++;
      d.days += r.days;
      d.totalMinutes += r.totalMinutes;
      d.payableMinutes += r.payableMinutes;
      d.wage += r.wage;
      map.set(r.employee.department, d);
    }
    return [...map.values()].sort((a, b) => a.department.localeCompare(b.department, 'ja'));
  }, [rows]);

  const exportExcel = () => {
    if (rows.length === 0) return;
    // 「集計」シート：部署順に個人別を並べ、部署ごとに小計行、最後に全体合計行
    const sorted = [...rows].sort(
      (a, b) =>
        a.employee.department.localeCompare(b.employee.department, 'ja') ||
        a.employee.furigana.localeCompare(b.employee.furigana, 'ja'),
    );
    const summary: (string | number)[][] = [
      ['部署', 'コード', '氏名', '勤務日数', '実働時間', '支給対象時間', '時給', '金額'],
    ];
    let curDept: string | null = null;
    let sub = { days: 0, total: 0, payable: 0, wage: 0 };
    const flushSubtotal = () => {
      if (curDept === null) return;
      summary.push([`${curDept} 計`, '', '', sub.days, hoursOf(sub.total), hoursOf(sub.payable), '', sub.wage]);
    };
    for (const r of sorted) {
      if (r.employee.department !== curDept) {
        flushSubtotal();
        curDept = r.employee.department;
        sub = { days: 0, total: 0, payable: 0, wage: 0 };
      }
      summary.push([
        r.employee.department,
        r.employee.code ?? '',
        r.employee.name,
        r.days,
        hoursOf(r.totalMinutes),
        hoursOf(r.payableMinutes),
        r.employee.hourly_wage ?? '',
        r.wage,
      ]);
      sub.days += r.days;
      sub.total += r.totalMinutes;
      sub.payable += r.payableMinutes;
      sub.wage += r.wage;
    }
    flushSubtotal();
    summary.push([
      '全体合計',
      '',
      '',
      rows.reduce((s, r) => s + r.days, 0),
      hoursOf(rows.reduce((s, r) => s + r.totalMinutes, 0)),
      hoursOf(rows.reduce((s, r) => s + r.payableMinutes, 0)),
      '',
      rows.reduce((s, r) => s + r.wage, 0),
    ]);

    // 「明細」シート：部署→氏名→日付順の日別明細（details は集計時に同順でソート済み）
    const detail: (string | number)[][] = [
      ['部署', 'コード', '氏名', '日付', '出勤時刻', '退勤時刻', '休憩（分）', '実働時間', '打刻方式', '状態'],
      ...details.map((d) => [
        d.employee.department,
        d.employee.code ?? '',
        d.employee.name,
        d.date,
        d.inAt,
        d.outAt,
        d.breakMinutes,
        hoursOf(d.workedMinutes),
        d.method,
        d.status,
      ]),
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), '集計');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detail), '明細');
    const fileName = `勤怠集計_${from.replace(/-/g, '')}-${to.replace(/-/g, '')}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  return (
    <div>
      <h2>時給集計</h2>
      <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
        <label>開始日<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ display: 'block', padding: 8, marginTop: 4 }} /></label>
        <label>終了日<input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ display: 'block', padding: 8, marginTop: 4 }} /></label>
        <button onClick={calc} style={{ padding: '10px 20px', background: '#f97316', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
          集計する
        </button>
        <button
          onClick={exportExcel}
          disabled={!done || rows.length === 0}
          style={{ padding: '10px 20px', borderRadius: 8, cursor: 'pointer' }}
        >
          Excel出力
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
      {done && rows.length > 0 && (
        <>
          <h3 style={{ marginTop: 28, marginBottom: 8 }}>部署別小計</h3>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
            <thead>
              <tr>
                {['部署', '人数', '出勤日数', '実働（休憩控除後）', '支給対象（15分切捨て）', '金額'].map((h) => (
                  <th key={h} style={thStyle}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {deptTotals.map((d) => (
                <tr key={d.department}>
                  <td style={tdStyle}>{d.department}</td>
                  <td style={tdStyle}>{d.count}人</td>
                  <td style={tdStyle}>{d.days}日</td>
                  <td style={tdStyle}>{hm(d.totalMinutes)}</td>
                  <td style={tdStyle}>{hm(d.payableMinutes)}</td>
                  <td style={{ ...tdStyle, fontWeight: 'bold' }}>{d.wage.toLocaleString()}円</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td style={tdStyle}>全体合計</td>
                <td style={tdStyle}>{deptTotals.reduce((s, d) => s + d.count, 0)}人</td>
                <td style={tdStyle}>{deptTotals.reduce((s, d) => s + d.days, 0)}日</td>
                <td style={tdStyle}>{hm(deptTotals.reduce((s, d) => s + d.totalMinutes, 0))}</td>
                <td style={tdStyle}>{hm(deptTotals.reduce((s, d) => s + d.payableMinutes, 0))}</td>
                <td style={{ ...tdStyle, fontWeight: 'bold' }}>
                  {deptTotals.reduce((s, d) => s + d.wage, 0).toLocaleString()}円
                </td>
              </tr>
            </tfoot>
          </table>
        </>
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
