import { requireSupabase } from './supabase';
import type { Employee, EmployeeInsert, FaceAttemptLog, Punch } from './types';

export async function loadEmployees(): Promise<Employee[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('employees')
    .select('*')
    .order('furigana', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Employee[];
}

export async function insertEmployee(emp: EmployeeInsert): Promise<Employee> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('employees').insert(emp).select('*').single();
  if (error) throw new Error(error.message);
  return data as Employee;
}

export async function updateEmployee(id: string, patch: Partial<EmployeeInsert>): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('employees').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteEmployee(id: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('employees').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function loadPunches(limit = 200): Promise<Punch[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('punches')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Punch[];
}

export async function loadPunchesInRange(fromIso: string, toIso: string): Promise<Punch[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('punches')
    .select('*')
    .gte('created_at', fromIso)
    .lte('created_at', toIso)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Punch[];
}

export async function insertPunch(p: {
  employee_id: string;
  kind: 'in' | 'out';
  method: 'face' | 'pin' | 'provisional';
  status: 'confirmed' | 'pending' | 'rejected';
  similarity?: number | null;
  processing_seconds?: number | null;
  photo_data_url?: string | null;
  break_minutes?: number | null;
}): Promise<Punch> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('punches').insert(p).select('*').single();
  if (error) throw new Error(error.message);
  return data as Punch;
}

export async function updatePunch(id: string, patch: Partial<Punch>): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('punches').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function logAttempt(a: {
  employee_id: string | null;
  result: string;
  reason?: string | null;
  similarity?: number | null;
}): Promise<void> {
  try {
    const sb = requireSupabase();
    await sb.from('face_attempt_logs').insert(a);
  } catch {
    // ログ失敗で打刻自体を止めない
  }
}

export async function loadAttempts(limit = 200): Promise<FaceAttemptLog[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('face_attempt_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as FaceAttemptLog[];
}

export async function getThreshold(): Promise<number> {
  try {
    const sb = requireSupabase();
    const { data } = await sb
      .from('settings')
      .select('value')
      .eq('key', 'similarity_threshold')
      .maybeSingle();
    const v = Number((data as { value?: unknown } | null)?.value);
    return Number.isFinite(v) && v > 0 ? v : 90;
  } catch {
    return 90;
  }
}

export async function setThreshold(v: number): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb
    .from('settings')
    .upsert({ key: 'similarity_threshold', value: v });
  if (error) throw new Error(error.message);
}

/** 管理者パスワードのハッシュを取得する（未設定なら null）。平文は保存しない */
export async function getAdminPasswordHash(): Promise<string | null> {
  try {
    const sb = requireSupabase();
    const { data } = await sb
      .from('settings')
      .select('value')
      .eq('key', 'admin_password_hash')
      .maybeSingle();
    const v = (data as { value?: unknown } | null)?.value;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

export async function setAdminPasswordHash(hash: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb
    .from('settings')
    .upsert({ key: 'admin_password_hash', value: hash });
  if (error) throw new Error(error.message);
}
