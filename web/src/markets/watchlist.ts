// The watchlist: market addresses kept in this browser's localStorage, nothing on a server. Changes in another tab of
// this browser arrive through the storage event.
import { useCallback, useSyncExternalStore } from "react";

const KEY = "ballmark.watchlist";
const listeners = new Set<() => void>();
let cache: { raw: string | null; list: string[] } = { raw: null, list: [] };

function read(): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Storage blocked: the watchlist lasts for this page only.
    return cache.list;
  }
  if (raw === cache.raw) return cache.list;
  let list: string[] = [];
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    list = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    list = [];
  }
  cache = { raw, list };
  return list;
}

function write(list: string[]) {
  const raw = JSON.stringify(list);
  cache = { raw, list };
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // Kept in memory only.
  }
  for (const l of listeners) l();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useWatchlist() {
  const list = useSyncExternalStore(subscribe, read);
  const toggle = useCallback((address: string) => {
    const now = read();
    write(now.includes(address) ? now.filter((a) => a !== address) : [...now, address]);
  }, []);
  return { list, has: (address: string) => list.includes(address), toggle };
}
