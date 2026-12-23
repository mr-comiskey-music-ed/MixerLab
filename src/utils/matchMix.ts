import { ChannelSettings, MasterSettings } from '../types/audio';
import { makeDefaultChannels, makeDefaultMaster } from './mixDefaults';

// Match the Mix references and scoring (the screen is components/MatchTheMix.tsx).

export type ChangeKind = 'pan' | 'fader' | 'eqLow' | 'eqHigh';

/** One thing the reference does differently from a fresh, zeroed console. */
export interface ReferenceChange {
  channelId: number;
  kind: ChangeKind;
  value: number; // pan: -1 to 1; fader, eqLow, eqHigh: dB
}

export interface ReferenceProfile {
  id: string;
  name: string;
  songId: string;
  description: string;
  changes: ReferenceChange[];
  /**
   * Where LOW (120 Hz) and HIGH (8 kHz) can really be heard, measured from each stem (most vocals, guitars and
   * synths have nothing down there or up there). EQ changes only go here, and only here does stray EQ cost points.
   */
  audibleEq: { channelId: number; kind: 'eqLow' | 'eqHigh' }[];
}

// Each reference: 3 pans, 2 volumes, 1 EQ, all big enough to hear. Mostly panning on purpose (Miles' call,
// Dec 2026). EQ avoids LOW, which Chromebook speakers can't play.
// Channel order follows each song's stems (see songs.ts).
export const REFERENCE_PROFILES: ReferenceProfile[] = [
  {
    id: 'ref_free',
    name: 'Free: Hip Hop Mix',
    songId: 'song6',
    description:
      'The lead vocal is right up front, and the parts around it are spread out to make room. Listen for which side each one is on, and whether any sit only partway over. Then listen to the top end.',
    changes: [
      { channelId: 5, kind: 'pan', value: -0.8 }, // Vox Dbl/AdLib
      { channelId: 4, kind: 'pan', value: 0.8 }, // Hums
      { channelId: 3, kind: 'pan', value: 0.45 }, // Other
      { channelId: 6, kind: 'fader', value: 5 }, // Lead Vocal
      { channelId: 5, kind: 'fader', value: -6 }, // Vox Dbl/AdLib
      { channelId: 1, kind: 'eqHigh', value: 9 } // Drums
    ],
    audibleEq: [
      { channelId: 1, kind: 'eqHigh' },
      { channelId: 2, kind: 'eqLow' },
      { channelId: 6, kind: 'eqHigh' }
    ]
  },
  {
    id: 'ref_rock',
    name: 'Give My Heart: Rock Mix',
    songId: 'song2',
    description:
      'A wide rock mix. The three guitars are spread across the left and right, and not all equally far out. Listen for which side each one is on, how far forward the vocal sits, and how much snap the cymbals have.',
    changes: [
      { channelId: 3, kind: 'pan', value: -0.8 }, // Dist E Guit
      { channelId: 4, kind: 'pan', value: 0.8 }, // Clean E Guit
      { channelId: 5, kind: 'pan', value: 0.45 }, // A Guit
      { channelId: 4, kind: 'fader', value: 6 }, // Clean E Guit
      { channelId: 6, kind: 'fader', value: -5 }, // Vocals
      { channelId: 1, kind: 'eqHigh', value: 9 } // Drums
    ],
    audibleEq: [
      { channelId: 1, kind: 'eqLow' },
      { channelId: 1, kind: 'eqHigh' },
      { channelId: 2, kind: 'eqLow' },
      { channelId: 6, kind: 'eqHigh' }
    ]
  },
  {
    id: 'ref_summertime',
    name: 'Summertime: Afrobeat Groove',
    songId: 'song4',
    description:
      'A bouncy groove. The percussion and ear candy (plucked synth and pitched-up vocal stabs) answer each other from opposite sides. Listen for who is on which side, who is louder, and how airy the vocal sounds.',
    changes: [
      { channelId: 2, kind: 'pan', value: 0.8 }, // Perc
      { channelId: 5, kind: 'pan', value: -0.8 }, // Ear Candy
      { channelId: 4, kind: 'pan', value: -0.45 }, // Synths
      { channelId: 5, kind: 'fader', value: 6 }, // Ear Candy
      { channelId: 1, kind: 'fader', value: 5 }, // Drums
      { channelId: 6, kind: 'eqHigh', value: 9 } // Vocals
    ],
    audibleEq: [
      { channelId: 1, kind: 'eqLow' },
      { channelId: 1, kind: 'eqHigh' },
      { channelId: 3, kind: 'eqLow' },
      { channelId: 6, kind: 'eqHigh' }
    ]
  }
];

const FIELD = { pan: 'pan', fader: 'faderLevel', eqLow: 'eqLow', eqHigh: 'eqHigh' } as const;
/** Anything this close to the reference is full credit. */
const CLOSE_ENOUGH: Record<ChangeKind, number> = { pan: 0.2, fader: 1.5, eqLow: 3, eqHigh: 3 };
/** A change counts as "right" in the feedback from here up. */
const GOT_IT = 0.75;

/** Full console settings for a reference: a zeroed console with its changes applied. */
export function buildReferenceMix(profile: ReferenceProfile): { channels: ChannelSettings[]; master: MasterSettings } {
  const channels = makeDefaultChannels(profile.songId).map((ch) => {
    const mine = profile.changes.filter((c) => c.channelId === ch.id);
    return { ...ch, ...Object.fromEntries(mine.map((c) => [FIELD[c.kind], c.value])) };
  });
  return { channels, master: makeDefaultMaster() };
}

export interface MatchResult {
  /** 0 (a fresh console) to 100 (every change matched). */
  score: number;
  changes: (ReferenceChange & { credit: number; right: boolean; yours: number; name: string })[];
  /** Parts moved in a way you can hear that the reference left alone. */
  strays: string[];
}

/**
 * Each of the reference's changes is worth the same. Credit runs from nothing at the fresh console's setting to
 * full when it's close. Faders count by balance: turning every fader up the same amount changes nothing.
 * An audible move the reference doesn't have costs up to half a change.
 */
export function judgeMatch(profile: ReferenceProfile, channels: ChannelSettings[]): MatchResult {
  const target = buildReferenceMix(profile).channels;
  const diffs = channels.filter((c) => !c.mute && c.faderLevel > -50).map((c) => c.faderLevel - (target.find((t) => t.id === c.id)?.faderLevel ?? 0)).sort((a, b) => a - b);
  const mid = diffs.length ? (diffs[Math.floor((diffs.length - 1) / 2)] + diffs[Math.floor(diffs.length / 2)]) / 2 : 0;
  const shift = Math.max(-6, Math.min(6, mid));
  const read = (ch: ChannelSettings, kind: ChangeKind) => (kind === 'fader' ? (ch.mute ? -60 : ch.faderLevel - shift) : ch[FIELD[kind]]);

  const changes = profile.changes.map((c) => {
    const ch = channels.find((x) => x.id === c.channelId);
    const yours = ch ? read(ch, c.kind) : 0;
    const ok = CLOSE_ENOUGH[c.kind];
    // A silenced part can't be heard in the right place either
    const silent = !ch || ch.mute || ch.faderLevel <= -50 || ch.gain <= -50;
    const credit = silent ? 0 : Math.max(0, 1 - Math.max(0, Math.abs(yours - c.value) - ok) / (Math.abs(c.value) - ok));
    return { ...c, credit, right: credit >= GOT_IT, yours, name: ch?.name ?? `Ch ${c.channelId}` };
  });

  let cost = 0;
  const strays: string[] = [];
  for (const ch of channels) {
    const wanted = (k: ChangeKind) => profile.changes.some((c) => c.channelId === ch.id && c.kind === k);
    const canHear = (k: ChangeKind) => profile.audibleEq.some((e) => e.channelId === ch.id && e.kind === k);
    let worst = 0;
    if (!wanted('fader')) worst = Math.max(worst, (Math.abs(read(ch, 'fader')) - 2.5) / 5);
    if (!wanted('pan')) worst = Math.max(worst, (Math.abs(ch.pan) - 0.25) / 0.5);
    for (const k of ['eqLow', 'eqHigh'] as const) if (!wanted(k) && canHear(k)) worst = Math.max(worst, (Math.abs(ch[k]) - 4) / 6);
    if (worst > 0) {
      strays.push(ch.name);
      cost += Math.min(1, worst) / 2;
    }
  }
  const got = changes.reduce((a, c) => a + c.credit, 0);
  return { score: Math.round((100 * Math.max(0, got - cost)) / changes.length), changes, strays };
}

export const matchScore = (profile: ReferenceProfile, channels: ChannelSettings[]) => judgeMatch(profile, channels).score;

/** How many controls are off their starting place (two are needed before a check). */
export function movedCount(channels: ChannelSettings[]): number {
  return channels.reduce(
    (n, c) => n + (c.faderLevel !== 0 ? 1 : 0) + (c.pan !== 0 ? 1 : 0) + (c.eqLow !== 0 ? 1 : 0) + (c.eqHigh !== 0 ? 1 : 0) + (c.mute ? 1 : 0),
    0
  );
}

// ---------- The two rounds: CHECK MY MATCH once, then FINALIZE MIX (same as 3D Mix Lab) ----------
/** Changes after the check earn this share of what they gain. */
export const KEEP_WORKING_SHARE = 0.75;

/** The score that counts, given the check's score. It never drops below the check. */
export function finalMatchScore(now: number, check: number): number {
  return Math.max(check, Math.round(check + KEEP_WORKING_SHARE * (now - check)));
}

/** Where a student is with a reference. Scores from before the two rounds have none, and count as finished. */
export interface MatchRound {
  check: number;
  final: boolean;
}
export type MatchRounds = Record<string, MatchRound>;

export const isMatchDone = (scores: Record<string, number>, rounds: MatchRounds | undefined, id: string) =>
  scores[id] !== undefined && (rounds?.[id]?.final ?? true);

/** The % students see everywhere, here and on Turn In: 50% for trying a reference plus half its match score. */
export const matchGradePct = (score: number) => Math.round(50 + score / 2);
