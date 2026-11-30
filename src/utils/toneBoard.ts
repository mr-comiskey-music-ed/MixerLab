/**
 * Client for /api/tone-scores: the anonymous high score and average per Freq Tone ID level, across
 * everyone who plays MixerLab. Only a level number and a score are ever sent. Every call fails
 * quietly (offline, local dev with no API, database down): the board just doesn't show.
 */
export interface ToneBoardLevel {
  level: number;     // 1-6
  runs: number;
  avg: number | null;
  top: number | null;
}

let cached: Promise<ToneBoardLevel[] | null> | null = null;

async function call(init?: RequestInit): Promise<ToneBoardLevel[] | null> {
  try {
    const res = await fetch('/api/tone-scores', { ...init, headers: { 'Content-Type': 'application/json' } });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) return null;
    const data = (await res.json()) as { levels?: ToneBoardLevel[] };
    return Array.isArray(data.levels) ? data.levels : null;
  } catch {
    return null;
  }
}

/** The board, fetched once per page load (refreshed after posting a score). */
export function getToneBoard(): Promise<ToneBoardLevel[] | null> {
  if (!cached) cached = call();
  return cached;
}

/** Count a finished run. Resolves to the updated board (or null). */
export function postToneScore(level: number, pct: number): Promise<ToneBoardLevel[] | null> {
  const p = call({ method: 'POST', body: JSON.stringify({ level, pct }) });
  cached = p.then((b) => b ?? null);
  return p;
}
