import { ChannelSettings, MasterSettings, MyMix, StudentSubmission, EqWizardScores, EqWizardMeta, EQ_LEVELS, LEARN_STEPS, emptyEqScores, emptyEqMeta } from '../types/audio';
import { CHANNEL_DEFAULTS, MASTER_DEFAULTS, makeDefaultChannels } from './mixDefaults';
import { DEFAULT_SONG_ID } from '../audio/songs';
import { nearbyName } from './nearbyName';

/**
 * Compact submission codes.
 *
 * A student's work is packed into a small structure before it is compressed:
 *   - mixer settings still at their starting values are left out
 *   - short keys replace long field names, booleans travel as 1/0
 *   - channel names are rebuilt from the song on unpack
 * Then the JSON is deflate-compressed (built into every modern browser) and
 * written as URL-safe text with a checksum on the end, so a mistyped or edited
 * code is caught. Nothing leaves the browser and nothing is stored anywhere.
 *
 *   ML3d.<compressed data>.<checksum>     (normal)
 *   ML3j.<uncompressed data>.<checksum>   (fallback for browsers without CompressionStream)
 *
 * Older plain-base64 codes from before this change are still accepted.
 */

const SALT = 'AudioEng2026Salt';

export function fnv1aHash(str: string, salt: string = SALT): string {
  let hash = 0x811c9dc5;
  const combined = salt + str;
  for (let i = 0; i < combined.length; i++) {
    hash ^= combined.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// ---------- Short keys ----------
type ChannelKey = keyof typeof CHANNEL_DEFAULTS;
const CHANNEL_KEYS: Record<ChannelKey, string> = {
  gain: 'g', phantom48V: 'p', hiZ: 'z', phaseInvert: 'i', lowCut100Hz: 'c', comp: 'k',
  eqHigh: 'h', eqMid: 'm', eqMidFreq: 'f', eqLow: 'l', aux1Pre: 'a', fxPost: 'x',
  pan: 'n', mute: 'u', soloPfl: 's', faderLevel: 'v'
};
const MASTER_KEYS: Record<keyof MasterSettings, string> = {
  mainFader: 'm', aux1Master: 'a', fxReturn: 'r', fxMute: 'u', fxType: 't', phonesLevel: 'p', chorusIntensity: 'c', fxDecay: 'd',
  geqMode: 'q', geq10: 'e', geq31: 'E'
};
const invert = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k]));
const CHANNEL_LONG = invert(CHANNEL_KEYS);
const MASTER_LONG = invert(MASTER_KEYS);

const round2 = (n: number) => Math.round(n * 100) / 100;
const packVal = (v: unknown) => (v === true ? 1 : v === false ? 0 : typeof v === 'number' ? round2(v) : v);
const unpackLike = (defaultVal: unknown, v: unknown) => (typeof defaultVal === 'boolean' ? v === 1 || v === true : v);

// ---------- Pack ----------
function packChannels(channels: ChannelSettings[], songId: string): unknown[] {
  const defaults = makeDefaultChannels(songId);
  const rows: unknown[] = [];
  channels.forEach((ch, idx) => {
    const diff: Record<string, unknown> = {};
    for (const k of Object.keys(CHANNEL_KEYS) as ChannelKey[]) {
      const v = ch[k] ?? CHANNEL_DEFAULTS[k];
      if (v !== CHANNEL_DEFAULTS[k]) diff[CHANNEL_KEYS[k]] = packVal(v);
    }
    if (defaults[idx] && ch.name !== defaults[idx].name) diff.N = ch.name;
    if (Object.keys(diff).length) rows.push([idx, diff]);
  });
  return rows;
}

function packMaster(master: MasterSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(MASTER_KEYS) as (keyof MasterSettings)[]) {
    const v = master[k];
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      // Graphic EQ bands: only worth sending if a band has moved
      if (v.some((x) => x !== 0)) out[MASTER_KEYS[k]] = v.map(round2);
      continue;
    }
    if (k === 'geqMode' && v === 'off') continue;
    if (k === 'fxDecay' && v === 50) continue;
    if (v !== MASTER_DEFAULTS[k]) out[MASTER_KEYS[k]] = packVal(v);
  }
  return out;
}

export function packSubmission(sub: StudentSubmission): Record<string, unknown> {
  const out: Record<string, unknown> = {
    t: Math.round(new Date(sub.timestamp).getTime() / 1000),
    n: sub.student.name,
    g: sub.scores.totalPercentage
  };
  if (Object.keys(sub.scores.scenarios).length) out.s = sub.scores.scenarios;
  if (sub.scores.whatChanged || sub.scores.whatChangedDone) out.w = sub.scores.whatChanged;
  if (Object.keys(sub.scores.matchScores).length) out.m = sub.scores.matchScores;
  const rounds = Object.entries(sub.scores.matchRounds ?? {});
  if (rounds.length) out.r = Object.fromEntries(rounds.map(([id, r]) => [id, [r.check, r.final ? 1 : 0]]));
  // Learn: the list of finished steps. (Older codes wrote 1 for "all done".)
  if (sub.scores.learnSteps?.length) out.l = sub.scores.learnSteps;
  else if (sub.scores.learnCompleted) out.l = 1;
  const eq = sub.scores.eqWizard;
  if (eq) {
    // EQ Wizard best scores per level; -1 (not tried) travels as -1
    const q: Record<string, unknown> = {};
    if (eq.freqid.some((x) => x >= 0)) q.i = eq.freqid;
    if (eq.freqband.some((x) => x >= 0)) q.b = eq.freqband;
    if (eq.freqtweak.some((x) => x >= 0)) q.k = eq.freqtweak;
    // Tries and best-run seconds per level, for every section with a score
    const meta = sub.scores.eqMeta;
    if (meta) {
      const short = { freqid: 'i', freqband: 'b', freqtweak: 'k' } as const;
      const n: Record<string, number[]> = {};
      const d: Record<string, number[]> = {};
      for (const [sec, key] of Object.entries(short) as [keyof typeof short, string][]) {
        if (!q[key]) continue;
        n[key] = meta[sec].tries;
        d[key] = meta[sec].secs;
      }
      if (Object.keys(n).length) {
        q.n = n;
        q.d = d;
      }
    }
    if (Object.keys(q).length) out.q = q;
  }
  if (sub.assignment) {
    out.a = sub.assignment.letters;
    if (sub.assignment.title) out.T = sub.assignment.title;
    if (sub.assignment.levels) out.L = sub.assignment.levels;
  }
  if (sub.restoredFrom) out.o = sub.restoredFrom;
  if (sub.myMix) {
    const mm: Record<string, unknown> = { s: sub.myMix.songId };
    const ch = packChannels(sub.myMix.channels, sub.myMix.songId);
    if (ch.length) mm.c = ch;
    const ms = packMaster(sub.myMix.master);
    if (Object.keys(ms).length) mm.M = ms;
    if (sub.myMix.explanation.trim()) mm.e = sub.myMix.explanation.trim();
    out.x = mm;
  }
  return out;
}

// ---------- Unpack ----------
function unpackMyMix(mm: Record<string, any>): MyMix {
  const songId = typeof mm.s === 'string' ? mm.s : DEFAULT_SONG_ID;
  const channels = makeDefaultChannels(songId);
  for (const [idx, diff] of (mm.c || []) as [number, Record<string, any>][]) {
    const ch: any = channels[idx];
    if (!ch) continue;
    for (const [k, v] of Object.entries(diff)) {
      if (k === 'N') { ch.name = String(v); continue; }
      const long = CHANNEL_LONG[k] as ChannelKey | undefined;
      if (long) ch[long] = unpackLike(CHANNEL_DEFAULTS[long], v);
    }
  }
  const master: any = { ...MASTER_DEFAULTS };
  for (const [k, v] of Object.entries((mm.M || {}) as Record<string, any>)) {
    const long = MASTER_LONG[k] as keyof MasterSettings | undefined;
    if (long) master[long] = unpackLike((MASTER_DEFAULTS as any)[long], v);
  }
  return { songId, channels, master, explanation: typeof mm.e === 'string' ? mm.e : '' };
}

function unpackEq(q: any): EqWizardScores {
  const out = emptyEqScores();
  if (!q || typeof q !== 'object') return out;
  const take = (arr: any, into: number[]) => {
    if (Array.isArray(arr)) arr.slice(0, EQ_LEVELS).forEach((v, i) => (into[i] = Number(v)));
  };
  take(q.i, out.freqid);
  take(q.b, out.freqband);
  take(q.k, out.freqtweak);
  return out;
}

function unpackRounds(r: unknown): StudentSubmission['scores']['matchRounds'] {
  if (!r || typeof r !== 'object') return undefined;
  return Object.fromEntries(
    Object.entries(r).filter(([, v]) => Array.isArray(v)).map(([id, v]) => [id, { check: Number(v[0]) || 0, final: v[1] === 1 }])
  );
}

function unpackLearn(l: unknown): number[] | undefined {
  if (Array.isArray(l)) return l.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= LEARN_STEPS);
  if (l === 1) return Array.from({ length: LEARN_STEPS }, (_, i) => i + 1);
  return undefined;
}

/** Undefined when the code predates tries/time tracking, so the report doesn't flag old codes. */
function unpackEqMeta(q: any): EqWizardMeta | undefined {
  if (!q || typeof q !== 'object' || typeof q.n !== 'object' || !q.n) return undefined;
  const out = emptyEqMeta();
  const short = { freqid: 'i', freqband: 'b', freqtweak: 'k' } as const;
  for (const [sec, key] of Object.entries(short) as [keyof typeof short, string][]) {
    if (Array.isArray(q.n[key])) q.n[key].slice(0, EQ_LEVELS).forEach((v: unknown, i: number) => (out[sec].tries[i] = Number(v) || 0));
    if (Array.isArray(q.d?.[key])) q.d[key].slice(0, EQ_LEVELS).forEach((v: unknown, i: number) => (out[sec].secs[i] = Number.isFinite(Number(v)) ? Number(v) : -1));
  }
  return out;
}

export function unpackSubmission(packed: Record<string, any>): StudentSubmission {
  const learnSteps = unpackLearn(packed.l);
  return {
    timestamp: new Date((Number(packed.t) || 0) * 1000).toISOString(),
    student: { name: String(packed.n ?? '') },
    scores: {
      scenarios: packed.s || {},
      whatChanged: Number(packed.w) || 0,
      whatChangedDone: packed.w !== undefined,
      matchScores: packed.m || {},
      matchRounds: unpackRounds(packed.r),
      learnCompleted: (learnSteps?.length ?? 0) >= LEARN_STEPS,
      learnSteps,
      totalPercentage: Number(packed.g) || 0,
      eqWizard: unpackEq(packed.q),
      eqMeta: unpackEqMeta(packed.q)
    },
    myMix: packed.x ? unpackMyMix(packed.x) : undefined,
    restoredFrom: typeof packed.o === 'string' && packed.o ? packed.o : undefined,
    assignment:
      typeof packed.a === 'string'
        ? { letters: packed.a, title: typeof packed.T === 'string' ? packed.T : '', levels: typeof packed.L === 'string' ? packed.L : undefined }
        : undefined
  };
}

// ---------- Text <-> bytes ----------
function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as any);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const canCompress = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

// ---------- Public API ----------
/** Student code: compressed submission + checksum. Safe to paste into Google Classroom. */
export async function encodeSubmission(sub: StudentSubmission): Promise<string> {
  const json = JSON.stringify(packSubmission(sub));
  const raw = new TextEncoder().encode(json);
  if (canCompress()) {
    const deflated = await pipeThrough(raw, new CompressionStream('deflate-raw'));
    return `ML3d.${bytesToBase64Url(deflated)}.${fnv1aHash(json)}`;
  }
  return `ML3j.${bytesToBase64Url(raw)}.${fnv1aHash(json)}`;
}

export interface DecodedSubmission {
  submission: StudentSubmission;
  isValid: boolean; // false when the checksum doesn't match (edited or damaged code)
}

/** Returns null if the code can't be read at all. */
export async function decodeSubmission(code: string): Promise<DecodedSubmission | null> {
  const raw = code.trim().replace(/\s+/g, '');
  if (!raw) return null;
  try {
    if (raw.startsWith('ML3d.') || raw.startsWith('ML3j.')) {
      const [, body, sum] = raw.split('.');
      if (!body) return null;
      let bytes = base64UrlToBytes(body);
      if (raw.startsWith('ML3d.')) {
        if (!canCompress()) return null;
        bytes = await pipeThrough(bytes, new DecompressionStream('deflate-raw'));
      }
      const json = new TextDecoder().decode(bytes);
      return { submission: unpackSubmission(JSON.parse(json)), isValid: fnv1aHash(json) === sum };
    }
    return decodeLegacy(raw);
  } catch {
    return null;
  }
}

/** Codes made before compression: base64 of {"d": <json>, "h": <checksum>}. */
function decodeLegacy(raw: string): DecodedSubmission | null {
  const envelope = JSON.parse(decodeURIComponent(escape(atob(raw))));
  const payload = JSON.parse(envelope.d);
  const scores = payload.scores || {};
  return {
    isValid: envelope.h === fnv1aHash(envelope.d),
    submission: {
      timestamp: payload.timestamp || new Date(0).toISOString(),
      student: { name: payload.student?.name ?? '' },
      scores: {
        scenarios: scores.scenarios || {},
        whatChanged: 0,
        matchScores: scores.matchScore ? { legacy: scores.matchScore } : {},
        learnCompleted: Boolean(scores.learnCompleted),
        totalPercentage: Number(scores.totalPercentage) || 0
      },
      legacy: true
    }
  };
}

/**
 * Pulls submission codes out of pasted text. Works on a clean list of codes, but also on a whole
 * Google Classroom page copied and pasted: student names, dates, "Turned in" labels and blank lines
 * are skipped, and a code is found even when it sits in the middle of a line.
 */
/** Bits of pasted text that start like a code (ML3) but aren't a whole, well-formed one. */
export function findBrokenCodes(text: string): string[] {
  const clean = text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
  const out: string[] = [];
  for (const token of clean.split(/\s+/)) {
    const at = token.indexOf('ML3');
    if (at < 0) continue;
    if (/ML3[dj]\.[A-Za-z0-9_-]+\.[0-9a-f]{8}/.test(token)) continue;
    out.push(token.slice(at));
  }
  return [...new Set(out)];
}

/** How many times each code appears in pasted text (two students turning in one code looks like this). */
export function countCodes(text: string): Map<string, number> {
  const clean = text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
  const counts = new Map<string, number>();
  for (const c of clean.match(/ML3[dj]\.[A-Za-z0-9_-]+\.[0-9a-f]{8}/g) || []) counts.set(c, (counts.get(c) || 0) + 1);
  return counts;
}

/** The student name nearest above each cut-off code in the pasted text, when there is one. */
export function brokenCodeNames(text: string): Map<string, string> {
  const lines = text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').split(/\r?\n/);
  const out = new Map<string, string>();
  lines.forEach((line, i) => {
    for (const b of findBrokenCodes(line)) {
      const before = line.slice(0, line.indexOf(b)).trim();
      const name = before.length > 1 && before.length <= 40 ? before : nearbyName(lines, i, (l) => l.includes('ML3'));
      if (name) out.set(b, name);
    }
  });
  return out;
}

export function extractCodes(text: string): string[] {
  const clean = text.replace(/[​-‍⁠﻿]/g, '');
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (c: string) => { if (!seen.has(c)) { seen.add(c); found.push(c); } };
  for (const token of clean.split(/\s+/)) {
    if (!token) continue;
    const current = token.match(/ML3[dj]\.[A-Za-z0-9_-]+\.[0-9a-f]{8}/g);
    if (current) { current.forEach(add); continue; }
    // Older codes: one long run of base64 with no prefix
    const legacy = token.replace(/^[^A-Za-z0-9+/=]+|[^A-Za-z0-9+/=]+$/g, '');
    if (legacy.length >= 60 && /^[A-Za-z0-9+/]+={0,2}$/.test(legacy)) add(legacy);
  }
  return found;
}
