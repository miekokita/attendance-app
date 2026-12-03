import { RekognitionClient } from '@aws-sdk/client-rekognition';

export const COLLECTION_ID = 'attendance-employees';

export function awsRegion(): string {
  return process.env.AWS_REGION || 'ap-northeast-1';
}

export function awsConfigured(): boolean {
  return Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

export function rekognition(): RekognitionClient {
  return new RekognitionClient({
    region: awsRegion(),
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
    },
  });
}

/** AWS の実エラー（コードとメッセージ）をそのまま取り出す */
export function awsError(e: unknown): { code: string; message: string } {
  const err = e as { name?: string; message?: string; Code?: string };
  return {
    code: err?.name || err?.Code || 'UnknownError',
    message: err?.message || String(e),
  };
}

export async function readJsonBody(req: {
  body?: unknown;
  on?: (ev: string, cb: (chunk: Buffer | string) => void) => void;
}): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  // Vercel の Node ランタイムで body が未パースの場合に備えたフォールバック
  return await new Promise((resolve) => {
    let data = '';
    if (!req.on) return resolve({});
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try {
        resolve(data ? (JSON.parse(data) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}
