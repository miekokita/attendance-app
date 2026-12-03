import type { ConnectionStatus, SearchResult } from './types';

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`サーバー応答を読み取れませんでした (HTTP ${res.status})`);
  }
}

export function fetchConnectionStatus(): Promise<ConnectionStatus> {
  return postJson<ConnectionStatus>('/api/connection-test');
}

export function apiIndexFace(
  imageBase64: string,
  externalId: string,
): Promise<{ ok: boolean; faceId?: string; error?: { code: string; message: string } }> {
  return postJson('/api/index-face', { imageBase64, externalId });
}

export function apiSearchFace(imageBase64: string, threshold: number): Promise<SearchResult> {
  return postJson<SearchResult>('/api/search-face', { imageBase64, threshold });
}

export function apiDeleteFaces(
  externalId: string,
): Promise<{ ok: boolean; deleted?: number; error?: { code: string; message: string } }> {
  return postJson('/api/delete-faces', { externalId });
}

/** dataURL から base64 本体だけを取り出す */
export function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}
