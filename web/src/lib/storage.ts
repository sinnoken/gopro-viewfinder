/**
 * localStorage access that cannot throw: private browsing, disabled storage,
 * quota errors and corrupt values all degrade to "nothing stored".
 */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export function browserStore(): KeyValueStore {
  return {
    get(key) {
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        // Storage unavailable: the value simply lives for this visit only.
      }
    },
  };
}

export function memoryStore(initial: Readonly<Record<string, string>> = {}): KeyValueStore {
  const map = new Map(Object.entries(initial));
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
}

const NICKNAMES_KEY = 'multicam-remote:nicknames';
export const NICKNAME_MAX = 24;

export function cleanNickname(raw: string): string {
  // Strip control characters; names are rendered as text only, this is for tidiness.
  return [...raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, NICKNAME_MAX).join('');
}

export function loadNicknames(store: KeyValueStore): Map<string, string> {
  const out = new Map<string, string>();
  const raw = store.get(NICKNAMES_KEY);
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value !== 'string') continue;
      const name = cleanNickname(value);
      if (name) out.set(id, name);
    }
  } catch {
    // Corrupt value: ignore it.
  }
  return out;
}

export function saveNicknames(store: KeyValueStore, names: ReadonlyMap<string, string>): void {
  store.set(NICKNAMES_KEY, JSON.stringify(Object.fromEntries(names)));
}
