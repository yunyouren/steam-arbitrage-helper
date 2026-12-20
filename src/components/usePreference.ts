import { useEffect, useState } from "react";

// Currency-specific views remount when switching wallets. Only store presentation preferences.
export function usePreference<T extends string | number | boolean>(
  key: string, fallback: T, valid: (value: T) => boolean = () => true,
) {
  const storageKey = "steam-helper:" + key;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      return typeof raw === typeof fallback && valid(raw) ? raw : fallback;
    } catch { return fallback; }
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* Keep this session usable. */ }
  }, [storageKey, value]);
  return [value, setValue] as const;
}
