import { API_BASE_URL, auth } from '../lib/firebase';

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {}
): Promise<T> {
  if (!API_BASE_URL) throw new Error('NEXT_PUBLIC_API_URL is not configured.');
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Not signed in');
  const token = await user.getIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (init.idempotent) {
    headers['Idempotency-Key'] =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
  const r = await fetch(API_BASE_URL + path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data as T;
}
