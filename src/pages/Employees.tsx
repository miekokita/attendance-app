import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiDeleteFaces } from '../lib/api';
import {
  deleteEmployee,
  insertEmployee,
  loadEmployees,
  updateEmployee,
} from '../lib/store';
import type { Employee, EmployeeInsert, PayType } from '../lib/types';
import { breakLabel, hashPin, parseBreakMinutes, toDateString } from '../lib/utils';

const TEMPLATE_HEADERS = [
  'コード',
  '部署',
  'フリガナ',
  '氏名',
  '生年月日',
  '入社日',
  '退社日',
  '給与区分',
  '時給',
  '月給',
  'PIN',
  '標準休憩時間',
];

interface FormState {
  code: string;
  department: string;
  furigana: string;
  name: string;
  birth_date: string;
  hire_date: string;
  resign_date: string;
  pay_type: PayType;
  hourly_wage: string;
  monthly_salary: string;
  pin: string;
  standard_break_minutes: number;
}

const emptyForm: FormState = {
  code: '',
  department: '',
  furigana: '',
  name: '',
  birth_date: '',
  hire_date: '',
  resign_date: '',
  pay_type: 'hourly',
  hourly_wage: '',
  monthly_salary: '',
  pin: '',
  standard_break_minutes: 0,
};

function toForm(e: Employee): FormState {
  return {
    code: e.code ?? '',
    department: e.department,
    furigana: e.furigana,
    name: e.name,
    birth_date: e.birth_date ?? '',
    hire_date: e.hire_date ?? '',
    resign_date: e.resign_date ?? '',
    pay_type: e.pay_type,
    hourly_wage: e.hourly_wage?.toString() ?? '',
    monthly_salary: e.monthly_salary?.toString() ?? '',
    pin: '',
    standard_break_minutes: e.standard_break_minutes,
  };
}

type SortKey = 'code' | 'name' | 'department' | 'pay' | 'pin' | 'break' | 'face' | 'resign';

/** コードの比較：両方とも数値として読める場合は数値順、それ以外は文字列順 */
function compareCode(a: string | null, b: string | null): number {
  const as = (a ?? '').trim();
  const bs = (b ?? '').trim();
  const an = Number(as);
  const bn = Number(bs);
  if (as !== '' && bs !== '' && Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return as.localeCompare(bs, 'ja');
}

function compareEmployees(a: Employee, b: Employee, key: Exclude<SortKey, 'resign'>): number {
  switch (key) {
    case 'code':
      return compareCode(a.code, b.code);
    case 'name': // 氏名はフリガナ基準
      return a.furigana.localeCompare(b.furigana, 'ja') || a.name.localeCompare(b.name, 'ja');
    case 'department':
      return a.department.localeCompare(b.department, 'ja');
    case 'pay':
      return (a.hourly_wage ?? a.monthly_salary ?? 0) - (b.hourly_wage ?? b.monthly_salary ?? 0);
    case 'pin': // 昇順で「設定済み」を先に
      return Number(!!b.pin_hash) - Number(!!a.pin_hash);
    case 'break':
      return a.standard_break_minutes - b.standard_break_minutes;
    case 'face':
      return a.face_count - b.face_count;
  }
}

export default function EmployeesPage({ onRegisterFace }: { onRegisterFace?: (empId: string) => void }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<1 | -1>(1);

  const refresh = useCallback(async () => {
    setEmployees(await loadEmployees());
  }, []);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 1 ? -1 : 1));
    } else {
      setSortKey(key);
      setSortDir(1);
    }
  };

  const sortedEmployees = useMemo(() => {
    const arr = [...employees];
    arr.sort((a, b) => {
      // 退社日は空欄を常に最後にする（昇順・降順とも）
      if (sortKey === 'resign') {
        const ae = !a.resign_date;
        const be = !b.resign_date;
        if (ae !== be) return ae ? 1 : -1;
        if (ae && be) return 0;
        return (a.resign_date! < b.resign_date! ? -1 : 1) * sortDir;
      }
      return compareEmployees(a, b, sortKey) * sortDir;
    });
    return arr;
  }, [employees, sortKey, sortDir]);

  const SortTh = ({ label, k }: { label: string; k: SortKey }) => (
    <th style={thStyle}>
      <button
        onClick={() => toggleSort(k)}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          font: 'inherit',
          fontWeight: 'bold',
          cursor: 'pointer',
          color: 'inherit',
        }}
      >
        {label}
        {sortKey === k ? (sortDir === 1 ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  );

  useEffect(() => {
    refresh().catch((e) => setError((e as Error).message));
  }, [refresh]);

  const buildInsert = async (f: FormState, existing?: Employee): Promise<EmployeeInsert> => {
    let pin_hash = existing?.pin_hash ?? null;
    if (f.pin) {
      if (!/^\d{4}$/.test(f.pin)) throw new Error('PINは4桁の数字で入力してください。');
      pin_hash = await hashPin(f.pin);
    }
    return {
      code: f.code.trim() || null,
      department: f.department,
      furigana: f.furigana,
      name: f.name,
      birth_date: f.birth_date || null,
      hire_date: f.hire_date || null,
      resign_date: f.resign_date || null,
      pay_type: f.pay_type,
      hourly_wage: f.hourly_wage ? Number(f.hourly_wage) : null,
      monthly_salary: f.monthly_salary ? Number(f.monthly_salary) : null,
      pin_hash,
      standard_break_minutes: f.standard_break_minutes,
      face_count: existing?.face_count ?? 0,
    };
  };

  const save = async () => {
    setError(null);
    setMessage(null);
    try {
      if (!form.name.trim()) throw new Error('氏名は必須です。');
      if (editingId) {
        const existing = employees.find((e) => e.id === editingId);
        await updateEmployee(editingId, await buildInsert(form, existing));
        setMessage('更新しました。');
      } else {
        await insertEmployee(await buildInsert(form));
        setMessage('登録しました。');
      }
      setForm(emptyForm);
      setEditingId(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (emp: Employee) => {
    if (!window.confirm(`${emp.name} さんを削除しますか？打刻記録も消えます。`)) return;
    try {
      await apiDeleteFaces(emp.id).catch(() => undefined);
      await deleteEmployee(emp.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const resetFaces = async (emp: Employee) => {
    if (!window.confirm(`${emp.name} さんの顔登録をすべて削除（リセット）しますか？`)) return;
    try {
      const res = await apiDeleteFaces(emp.id);
      if (!res.ok) throw new Error(res.error?.message || '顔の削除に失敗しました。');
      await updateEmployee(emp.id, { face_count: 0 });
      setMessage(`顔登録をリセットしました（${res.deleted ?? 0}件削除）。`);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const downloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      TEMPLATE_HEADERS,
      ['001', '総務', 'ヤマダ タロウ', '山田 太郎', '1990-04-01', '2024-04-01', '', '時給', 1200, '', '1234', '1時間'],
      ['002', '製造', 'スズキ ハナコ', '鈴木 花子', '1985-09-15', '2020-10-01', '', '月給', '', 280000, '', '45分'],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '従業員');
    XLSX.writeFile(wb, '従業員マスタ_テンプレート.csv', { bookType: 'csv' });
  };

  const importFile = async (file: File) => {
    setError(null);
    setMessage(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      let added = 0;
      let skipped = 0;
      for (const r of rows) {
        const name = String(r['氏名'] ?? '').trim();
        if (!name) {
          skipped++;
          continue;
        }
        const payRaw = String(r['給与区分'] ?? '').trim();
        const pinRaw = String(r['PIN'] ?? '').trim();
        const emp: EmployeeInsert = {
          code: String(r['コード'] ?? '').trim() || null,
          department: String(r['部署'] ?? ''),
          furigana: String(r['フリガナ'] ?? ''),
          name,
          birth_date: toDateString(r['生年月日']),
          hire_date: toDateString(r['入社日']),
          resign_date: toDateString(r['退社日']),
          pay_type: payRaw === '月給' || payRaw === 'monthly' ? 'monthly' : 'hourly',
          hourly_wage: r['時給'] ? Number(r['時給']) : null,
          monthly_salary: r['月給'] ? Number(r['月給']) : null,
          pin_hash: /^\d{4}$/.test(pinRaw) ? await hashPin(pinRaw) : null,
          standard_break_minutes: parseBreakMinutes(r['標準休憩時間']),
          face_count: 0,
        };
        await insertEmployee(emp);
        added++;
      }
      setMessage(`取り込み完了：${added}件を登録しました${skipped ? `（氏名なし ${skipped}件をスキップ）` : ''}。`);
      await refresh();
    } catch (e) {
      setError(`取り込みエラー: ${(e as Error).message}`);
    }
  };

  return (
    <div>
      <h2>従業員マスタ</h2>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button onClick={downloadTemplate} style={{ padding: '8px 14px' }}>
          テンプレートCSVをダウンロード
        </button>
        <button onClick={() => fileRef.current?.click()} style={{ padding: '8px 14px' }}>
          Excel / CSV から取り込む
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importFile(f);
            e.target.value = '';
          }}
        />
      </div>
      <p style={{ fontSize: 13, color: '#666' }}>
        列：コード（任意）／部署／フリガナ／氏名／生年月日／入社日／退社日／給与区分（時給・月給）／時給／月給／PIN（4桁）／標準休憩時間（「1時間」「45分」「なし」など）。
        退社日を過ぎて1か月経った人は、打刻の対象から自動で外れます（データは残ります）。
        PINはハッシュ化して保存し、画面には表示しません。
      </p>

      {message && <p style={{ background: '#ecfdf5', border: '1px solid #10b981', padding: 10, borderRadius: 8 }}>{message}</p>}
      {error && <p style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: 10, borderRadius: 8 }}>{error}</p>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10, maxWidth: 900 }}>
        <label>コード<input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} style={inputStyle} /></label>
        <label>部署<input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} style={inputStyle} /></label>
        <label>フリガナ<input value={form.furigana} onChange={(e) => setForm({ ...form, furigana: e.target.value })} style={inputStyle} /></label>
        <label>氏名 *<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={inputStyle} /></label>
        <label>生年月日<input type="date" value={form.birth_date} onChange={(e) => setForm({ ...form, birth_date: e.target.value })} style={inputStyle} /></label>
        <label>入社日<input type="date" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} style={inputStyle} /></label>
        <label>退社日<input type="date" value={form.resign_date} onChange={(e) => setForm({ ...form, resign_date: e.target.value })} style={inputStyle} /></label>
        <label>
          給与区分
          <select value={form.pay_type} onChange={(e) => setForm({ ...form, pay_type: e.target.value as PayType })} style={inputStyle}>
            <option value="hourly">時給</option>
            <option value="monthly">月給</option>
          </select>
        </label>
        <label>時給（円）<input type="number" value={form.hourly_wage} onChange={(e) => setForm({ ...form, hourly_wage: e.target.value })} style={inputStyle} /></label>
        <label>月給（円）<input type="number" value={form.monthly_salary} onChange={(e) => setForm({ ...form, monthly_salary: e.target.value })} style={inputStyle} /></label>
        <label>
          PIN（4桁）{editingId ? '※変更する場合のみ入力' : ''}
          <input type="password" inputMode="numeric" maxLength={4} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} style={inputStyle} />
        </label>
        <label>
          標準休憩時間
          <select value={form.standard_break_minutes} onChange={(e) => setForm({ ...form, standard_break_minutes: Number(e.target.value) })} style={inputStyle}>
            {[0, 15, 30, 45, 60].map((m) => (
              <option key={m} value={m}>{breakLabel(m)}</option>
            ))}
          </select>
        </label>
      </div>
      <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
        <button onClick={save} style={{ padding: '10px 20px', background: '#f97316', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
          {editingId ? '更新する' : '登録する'}
        </button>
        {editingId && (
          <button onClick={() => { setEditingId(null); setForm(emptyForm); }} style={{ padding: '10px 16px' }}>
            キャンセル
          </button>
        )}
      </div>

      <table style={{ marginTop: 24, borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
        <thead>
          <tr>
            <SortTh label="コード" k="code" />
            <SortTh label="氏名" k="name" />
            <SortTh label="部署" k="department" />
            <SortTh label="給与" k="pay" />
            <SortTh label="PIN" k="pin" />
            <SortTh label="標準休憩" k="break" />
            <SortTh label="顔登録" k="face" />
            <SortTh label="退社日" k="resign" />
            <th style={thStyle}>操作</th>
          </tr>
        </thead>
        <tbody>
          {sortedEmployees.map((e) => (
            <tr key={e.id}>
              <td style={tdStyle}>{e.code ?? '-'}</td>
              <td style={tdStyle}>{e.name}<br /><span style={{ color: '#888', fontSize: 12 }}>{e.furigana}</span></td>
              <td style={tdStyle}>{e.department}</td>
              <td style={tdStyle}>
                {e.pay_type === 'hourly' ? `時給 ${e.hourly_wage?.toLocaleString() ?? '-'}円` : `月給 ${e.monthly_salary?.toLocaleString() ?? '-'}円`}
              </td>
              <td style={tdStyle}>{e.pin_hash ? '設定済み' : '未設定'}</td>
              <td style={tdStyle}>{breakLabel(e.standard_break_minutes)}</td>
              <td style={tdStyle}>{e.face_count}枚</td>
              <td style={tdStyle}>{e.resign_date ?? '-'}</td>
              <td style={tdStyle}>
                <button onClick={() => { setEditingId(e.id); setForm(toForm(e)); }}>編集</button>{' '}
                <button onClick={() => onRegisterFace?.(e.id)}>顔登録</button>{' '}
                <button onClick={() => resetFaces(e)}>顔リセット</button>{' '}
                <button onClick={() => remove(e)}>削除</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const inputStyle: React.CSSProperties = { display: 'block', width: '100%', padding: 8, marginTop: 4, boxSizing: 'border-box' };
const thStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8, background: '#f9fafb', textAlign: 'left' };
const tdStyle: React.CSSProperties = { border: '1px solid #ddd', padding: 8, verticalAlign: 'top' };
