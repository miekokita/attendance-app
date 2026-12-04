export type PayType = 'hourly' | 'monthly';
export type PunchKind = 'in' | 'out';
export type PunchMethod = 'face' | 'pin' | 'provisional';
export type PunchStatus = 'confirmed' | 'pending' | 'rejected';

export interface Employee {
  id: string;
  code: string | null; // 従業員コード（任意）
  department: string;
  furigana: string;
  name: string;
  birth_date: string | null;
  hire_date: string | null;
  resign_date: string | null;
  pay_type: PayType;
  hourly_wage: number | null;
  monthly_salary: number | null;
  pin_hash: string | null;
  standard_break_minutes: number;
  face_count: number;
  created_at: string;
}

export type EmployeeInsert = Omit<Employee, 'id' | 'created_at'>;

export interface Punch {
  id: string;
  employee_id: string;
  kind: PunchKind;
  method: PunchMethod;
  status: PunchStatus;
  similarity: number | null;
  processing_seconds: number | null;
  photo_data_url: string | null;
  break_minutes: number | null;
  created_at: string;
}

export interface FaceAttemptLog {
  id: string;
  employee_id: string | null;
  result: string;
  reason: string | null;
  similarity: number | null;
  created_at: string;
}

export interface ConnectionStatus {
  connected: boolean;
  configured: boolean;
  region: string;
  collections: string[];
  created: boolean;
  error: { code: string; message: string } | null;
}

export interface SearchResult {
  ok: boolean;
  matched?: boolean;
  externalId?: string | null;
  similarity?: number | null;
  processingSeconds?: number;
  error?: { code: string; message: string };
}
