// Tiny per-instance cache so thousands of people browsing odds do not hit the database each time.
const store = new Map<string, { exp: number; val: unknown }>();

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.exp > Date.now()) return hit.val as T;
  const val = await fn();
  store.set(key, { exp: Date.now() + ttlMs, val });
  if (store.size > 200) for (const [k, v] of store) if (v.exp < Date.now()) store.delete(k);
  return val;
}
