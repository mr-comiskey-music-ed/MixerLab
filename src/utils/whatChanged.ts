import { ChannelSettings, MasterSettings } from '../types/audio';
import { makeDefaultChannels, makeDefaultMaster } from './mixDefaults';

// What Changed? questions and scoring (the screen is components/WhatChanged.tsx).

export const WHAT_CHANGED_QUESTIONS = 8;
/** What Changed? always uses Quack: a full sound, and it loops cleanly. */
export const WHAT_CHANGED_SONG_ID = 'song5';

type StemType = string; // 'drums' | 'bass' | 'vocal' | 'guitar' | 'synth' | 'perc'

interface ChangeType {
  id: string;
  short: string;       // shown in the answer choices
  listenFor: string;   // explanation shown after answering
  big: boolean;        // easier-to-hear change (used for the first questions)
  fits: StemType[];    // which kinds of stems this change is clearly audible on
  songs?: string[];    // limit to songs where the change is clearly audible (default: all)
  apply: (ch: ChannelSettings) => ChannelSettings;
}

const ALL: StemType[] = ['drums', 'bass', 'vocal', 'guitar', 'synth', 'perc'];

/**
 * Parts with enough sound up high for a HIGH EQ change to be heard. Quack's E Guit has almost nothing
 * above 6 kHz (a HIGH boost or cut there changes nothing you can hear), so guitars are left out.
 */
const HAS_HIGHS: StemType[] = ['drums', 'vocal', 'perc', 'synth'];

export const CHANGE_TYPES: ChangeType[] = [
  {
    id: 'louder',
    short: 'got louder (fader up)',
    listenFor: 'The whole part jumped forward in the mix. Nothing about its tone changed, just its level against everything else.',
    big: true,
    fits: ALL,
    apply: (ch) => ({ ...ch, faderLevel: 8 })
  },
  {
    id: 'quieter',
    short: 'got quieter (fader down)',
    listenFor: 'The part sank back into the mix. It is still there with the same tone, just lower in level.',
    big: true,
    fits: ALL,
    apply: (ch) => ({ ...ch, faderLevel: -12 })
  },
  {
    id: 'muted',
    short: 'was muted',
    listenFor: 'The part disappeared completely. A good trick: listen for a hole where something used to be.',
    big: true,
    fits: ALL,
    apply: (ch) => ({ ...ch, mute: true })
  },
  {
    id: 'pan_left',
    short: 'was panned hard left',
    listenFor: 'The part moved out of the center and into the left side. Headphones make this much easier to hear.',
    big: true,
    fits: ALL,
    apply: (ch) => ({ ...ch, pan: -1 })
  },
  {
    id: 'pan_right',
    short: 'was panned hard right',
    listenFor: 'The part moved out of the center and into the right side. Headphones make this much easier to hear.',
    big: true,
    fits: ALL,
    apply: (ch) => ({ ...ch, pan: 1 })
  },
  {
    id: 'distorted',
    short: 'got distorted (gain too high)',
    listenFor: 'The part got crunchy and fuzzy because the preamp was overloaded. On a real console the red PEAK light would be flashing.',
    big: true,
    fits: ['drums', 'bass', 'vocal', 'guitar'],
    songs: ['song1', 'song2'],
    apply: (ch) => ({ ...ch, gain: 20, faderLevel: -14 })
  },
  {
    id: 'reverb',
    short: 'had reverb added',
    listenFor: 'A wash of space appeared around the part, especially audible in the gaps after notes or words.',
    big: false,
    fits: ['vocal', 'guitar', 'synth', 'perc', 'drums'],
    apply: (ch) => ({ ...ch, fxPost: 4 })
  },
  {
    id: 'low_boost',
    short: 'got more bass (LOW EQ boost)',
    listenFor: 'The part got heavier and boomier. The extra energy is down low, under about 120 Hz.',
    big: false,
    fits: ['drums', 'bass', 'synth', 'guitar'],
    apply: (ch) => ({ ...ch, eqLow: 12 })
  },
  {
    id: 'high_boost',
    short: 'got brighter (HIGH EQ boost)',
    listenFor: 'The part got brighter and more sizzly, with more "air" on top.',
    big: false,
    fits: HAS_HIGHS,
    apply: (ch) => ({ ...ch, eqHigh: 12 })
  },
  {
    id: 'high_cut',
    short: 'got duller (HIGH EQ cut)',
    listenFor: 'The part lost its top end and sounded darker, like it moved behind a curtain.',
    big: false,
    fits: HAS_HIGHS,
    apply: (ch) => ({ ...ch, eqHigh: -15 })
  },
  {
    id: 'compressed',
    short: 'got squashed (heavy compression)',
    listenFor: 'The hits lost their punch and everything got flattened to one level. Quiet details popped up while the peaks got held down.',
    big: false,
    fits: ['drums', 'bass'],
    // The hip-hop stems are recorded quietly, so the fixed-threshold compressor barely touches them
    songs: ['song1', 'song2'],
    apply: (ch) => ({ ...ch, comp: 100 })
  }
];

export interface WhatChangedQuestion {
  channelIdx: number;
  changeId: string;
  options: { channelIdx: number; changeId: string }[]; // 4 choices, one is correct
}

const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Finishing a set earns 50%; the other 50% is how many of the 8 were right (same idea as EQ Wizard). */
export const whatChangedPct = (correct: number) => Math.round(50 + (correct / WHAT_CHANGED_QUESTIONS) * 50);

/** Build 8 questions: the first 4 use big, obvious changes; the last 4 can be subtler. */
export function generateQuestions(channels: ChannelSettings[], songId: string): WhatChangedQuestion[] {
  // Parts that share an instrument type (Quack has three synths) are hard to tell apart, so they only get big changes
  const hasTwin = (idx: number) => channels.filter((c) => c.type === channels[idx]?.type).length > 1;
  const fitsChannel = (ct: ChangeType, idx: number) =>
    ct.fits.includes(channels[idx]?.type || 'synth') && (!ct.songs || ct.songs.includes(songId)) && (ct.big || !hasTwin(idx));
  const used = new Set<string>();
  const questions: WhatChangedQuestion[] = [];
  let lastChannel = -1;

  for (let q = 0; q < WHAT_CHANGED_QUESTIONS; q++) {
    const pool = CHANGE_TYPES.filter((ct) => (q < 4 ? ct.big : true));
    let pick: { channelIdx: number; ct: ChangeType } | null = null;
    for (let tries = 0; tries < 200 && !pick; tries++) {
      const ct = pool[Math.floor(Math.random() * pool.length)];
      const channelIdx = Math.floor(Math.random() * channels.length);
      const key = `${channelIdx}:${ct.id}`;
      if (used.has(key) || channelIdx === lastChannel || !fitsChannel(ct, channelIdx)) continue;
      // Avoid repeating the same kind of change back to back
      if (questions.length && questions[questions.length - 1].changeId === ct.id) continue;
      pick = { channelIdx, ct };
    }
    if (!pick) pick = { channelIdx: 0, ct: CHANGE_TYPES[0] };
    used.add(`${pick.channelIdx}:${pick.ct.id}`);
    lastChannel = pick.channelIdx;

    // Choices are always two parts x two changes (e.g. Bass / Drums, muted / louder). Every part and every change
    // shows up exactly twice, so the choices alone never give the answer away: you have to hear both what
    // changed and which part it was on.
    const { channelIdx, ct } = pick;
    const others = channels.map((_, i) => i).filter((i) => i !== channelIdx);
    const otherChannel =
      shuffle(others.filter((i) => ct.big || !hasTwin(i)))[0] ?? shuffle(others)[0] ?? channelIdx;
    const otherChange = shuffle(
      pool.filter((x) => x.id !== ct.id && (fitsChannel(x, channelIdx) || fitsChannel(x, otherChannel)))
    )[0] ?? CHANGE_TYPES.find((x) => x.id !== ct.id)!;

    questions.push({
      channelIdx,
      changeId: ct.id,
      options: shuffle(
        [channelIdx, otherChannel].flatMap((c) => [ct.id, otherChange.id].map((changeId) => ({ channelIdx: c, changeId })))
      )
    });
  }
  return questions;
}

/** The "before" and "after" console settings for a question. */
export function buildQuestionMixes(songId: string, q: WhatChangedQuestion) {
  const before = makeDefaultChannels(songId);
  const ct = CHANGE_TYPES.find((c) => c.id === q.changeId) || CHANGE_TYPES[0];
  const after = before.map((ch, i) => (i === q.channelIdx ? ct.apply(ch) : ch));
  const master: MasterSettings = makeDefaultMaster();
  return { before: { channels: before, master }, after: { channels: after, master } };
}

/** Was this the answer? */
export function isCorrect(q: WhatChangedQuestion, optionIdx: number): boolean {
  const o = q.options[optionIdx];
  return !!o && o.channelIdx === q.channelIdx && o.changeId === q.changeId;
}
