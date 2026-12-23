import { Dispatch, SetStateAction, useEffect, useState } from 'react';

const kept = new Map<string, unknown>();

/**
 * useState that survives switching tabs. The value lives in memory for this visit only: it is never
 * written to the browser's storage or sent anywhere, and a reload clears it (it can hold a name).
 */
export function useKept<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  useEffect(() => {
    kept.set(key, value);
  }, [key, value]);
  return [value, setValue];
}
