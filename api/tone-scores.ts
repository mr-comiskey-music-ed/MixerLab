/**
 * Freq Tone ID high score and average, per level, for everyone who plays MixerLab.
 *
 * The one exception to "no backend" (see CLAUDE.md). It stores ONLY three numbers per level:
 * how many runs were finished, the sum of their scores (for the average), and the top score.
 * No names, no IDs, no IP addresses, nothing about who sent a score. It's for fun: anyone can
 * post a fake score, so nothing here may ever feed a grade.
 *
 *   GET  /api/tone-scores                      -> { levels: [{ level, runs, avg, top }, ...] }
 *   POST /api/tone-scores  { level: 1-6, pct }  -> same, after counting the run
 *
 * Storage is the Upstash Redis database linked to the Vercel project. Its REST API is called with
 * plain fetch, so there's no extra package. Vercel's Upstash integration names the variables either
 * KV_REST_API_URL / KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.
 */

declare const process: { env: Record<string, string | undefined> };

const LEVELS = 6;
const statsKey = (level: number) => `mixerlab:tone:L${level}`; // hash: runs, sum
const TOP_KEY = 'mixerlab:tone:top'; // sorted set: member "L1".."L6", score = top %

function redisConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

/** Runs several Redis commands in one request (Upstash's pipeline endpoint). */
async function pipeline(commands: (string | number)[][]): Promise<unknown[]> {
  const cfg = redisConfig();
  if (!cfg) throw new Error('Redis is not configured');
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  const out = (await res.json()) as { result?: unknown; error?: string }[];
  const failed = out.find((r) => r.error);
  if (failed) throw new Error(failed.error);
  return out.map((r) => r.result);
}

async function readAll() {
  const results = await pipeline([
    ...Array.from({ length: LEVELS }, (_, i) => ['HMGET', statsKey(i + 1), 'runs', 'sum']),
    ['ZRANGE', TOP_KEY, 0, -1, 'WITHSCORES']
  ]);
  const topFlat = (results[LEVELS] as string[]) || [];
  const tops = new Map<string, number>();
  for (let i = 0; i < topFlat.length; i += 2) tops.set(topFlat[i], Number(topFlat[i + 1]));
  return Array.from({ length: LEVELS }, (_, i) => {
    const [runsRaw, sumRaw] = (results[i] as (string | null)[]) || [];
    const runs = Number(runsRaw) || 0;
    const sum = Number(sumRaw) || 0;
    return { level: i + 1, runs, avg: runs ? Math.round(sum / runs) : null, top: runs ? tops.get(`L${i + 1}`) ?? null : null };
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });

export async function GET(): Promise<Response> {
  try {
    return json({ levels: await readAll() });
  } catch {
    return json({ error: 'unavailable' }, 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  let level: number;
  let pct: number;
  try {
    const body = (await request.json()) as { level?: unknown; pct?: unknown };
    level = Number(body.level);
    pct = Number(body.pct);
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  // A finished level always scores 50-100% (50% is for finishing), so anything else is junk
  if (!Number.isInteger(level) || level < 1 || level > LEVELS || !Number.isInteger(pct) || pct < 50 || pct > 100) {
    return json({ error: 'bad request' }, 400);
  }
  try {
    await pipeline([
      ['HINCRBY', statsKey(level), 'runs', 1],
      ['HINCRBY', statsKey(level), 'sum', pct],
      ['ZADD', TOP_KEY, 'GT', pct, `L${level}`] // only raises the top score, never lowers it
    ]);
    return json({ levels: await readAll() });
  } catch {
    return json({ error: 'unavailable' }, 503);
  }
}
