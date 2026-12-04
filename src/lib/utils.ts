import type { Employee } from './types';

/** 4桁PINを SHA-256 ハッシュ化する（平文は保存しない） */
export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(`attendance-pin:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 管理者パスワードを SHA-256 ハッシュ化する（平文は保存しない） */
export async function hashAdminPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(`attendance-admin:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const BREAK_OPTIONS = [0, 15, 30, 45, 60] as const;

export function breakLabel(min: number | null | undefined): string {
  if (!min) return 'なし';
  if (min === 60) return '1時間';
  return `${min}分`;
}

/** 分を「なし／○分／○時間／○時間○分」で表す（60分超の合計にも対応） */
export function breakDurationLabel(min: number | null | undefined): string {
  if (!min || min <= 0) return 'なし';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}分`;
  if (m === 0) return `${h}時間`;
  return `${h}時間${m}分`;
}

/** Excel/CSV の「1時間」「45分」「なし」などの表記を分に変換する */
export function parseBreakMinutes(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v >= 5 ? v : v * 60; // 1 と入っていたら1時間とみなす
  const s = String(v).trim();
  if (s === 'なし' || s === '無し' || s === '-') return 0;
  if (s.includes('時間')) {
    const n = parseFloat(s.replace('時間', ''));
    return Number.isFinite(n) ? Math.round(n * 60) : 0;
  }
  const n = parseInt(s.replace('分', ''), 10);
  return Number.isFinite(n) ? n : 0;
}

/** 日付文字列(yyyy-mm-dd) を Date にする */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 退社日＋1か月を過ぎたら打刻対象から外す */
export function isPunchTarget(emp: Employee, today = new Date()): boolean {
  if (!emp.resign_date) return true;
  const resign = parseDate(emp.resign_date);
  if (!resign) return true;
  const limit = new Date(resign);
  limit.setMonth(limit.getMonth() + 1);
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return t <= limit;
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
}

/** Excel のシリアル日付や Date を yyyy-mm-dd に寄せる */
export function toDateString(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v).trim();
  const m = s.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  return null;
}
