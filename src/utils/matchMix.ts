import { ChannelSettings, MasterSettings } from '../types/audio';
import { makeDefaultChannels, makeDefaultMaster } from './mixDefaults';

// Match the Mix references and scoring (the screen is components/MatchTheMix.tsx).

export interface ReferenceTarget {
  channelId: number;
  targetFader: number; // dB
  targetPan: number;   // -1 to 1
  targetLow: number;   // dB
  targetHigh: number;  // dB
}

export interface ReferenceProfile {
  id: string;
  name: string;
  songId: string;
  description: string;
  targets: ReferenceTarget[];
}

// Channel order follows each song's stems (see songs.ts).
export const REFERENCE_PROFILES: ReferenceProfile[] = [
  {
    id: "ref_free",
    name: "Free: Hip Hop Mix",
    songId: "song6",
    description: "The lead vocal and 808 sit up front, and the vocal doubles and ad-libs sit off to one side. Listen for how loud each part is, where it sits left to right, and how bright or heavy it sounds.",
    targets: [
      { channelId: 1, targetFader: 0, targetPan: 0, targetLow: 2, targetHigh: 3 },      // Drums
      { channelId: 2, targetFader: -2, targetPan: 0, targetLow: 4, targetHigh: -4 },    // 808
      { channelId: 3, targetFader: -6, targetPan: 0, targetLow: -4, targetHigh: 0 },    // Other
      { channelId: 4, targetFader: -8, targetPan: 0, targetLow: -6, targetHigh: 2 },    // Hums
      { channelId: 5, targetFader: -7, targetPan: -0.8, targetLow: -5, targetHigh: 3 }, // Vox Dbl/AdLib
      { channelId: 6, targetFader: 3, targetPan: 0, targetLow: -4, targetHigh: 4 }      // Lead Vocal
    ]
  },
  {
    id: "ref_rock",
    name: "Give My Heart: Rock Mix",
    songId: "song2",
    description: "An aggressive rock mix. The three guitars are spread across the left and right, and not all equally far out. Listen for which side each one is on, how much snap the drums have, and how far forward the vocal sits.",
    targets: [
      { channelId: 1, targetFader: 0, targetPan: 0, targetLow: 3, targetHigh: 4 },      // Drums
      { channelId: 2, targetFader: -3, targetPan: 0, targetLow: 5, targetHigh: -3 },    // Bass
      { channelId: 3, targetFader: -4, targetPan: -0.8, targetLow: -4, targetHigh: 2 }, // Dist E Guit
      { channelId: 4, targetFader: -6, targetPan: 0.8, targetLow: -5, targetHigh: 3 },  // Clean E Guit
      { channelId: 5, targetFader: -10, targetPan: 0.4, targetLow: -6, targetHigh: 4 }, // A Guit
      { channelId: 6, targetFader: 3, targetPan: 0, targetLow: -4, targetHigh: 5 }      // Vocals
    ]
  },
  {
    id: "ref_summertime",
    name: "Summertime: Afrobeat Groove",
    songId: "song4",
    description: "A bouncy groove where the drums and bass lock together in the middle, and the percussion and ear candy (plucked synth and pitched-up vocal stabs) answer each other from the sides.",
    targets: [
      { channelId: 1, targetFader: 0, targetPan: 0, targetLow: 3, targetHigh: 2 },      // Drums
      { channelId: 2, targetFader: -4, targetPan: 0.6, targetLow: -6, targetHigh: 4 },  // Perc
      { channelId: 3, targetFader: -2, targetPan: 0, targetLow: 4, targetHigh: -3 },    // Bass
      { channelId: 4, targetFader: -8, targetPan: 0.4, targetLow: -5, targetHigh: -2 }, // Synths
      { channelId: 5, targetFader: -5, targetPan: -0.7, targetLow: -3, targetHigh: 3 }, // Ear Candy
      { channelId: 6, targetFader: 3, targetPan: 0, targetLow: -4, targetHigh: 3 }      // Vocals
    ]
  }
];

/** Full console settings for a reference: a zeroed console with the targets applied. */
export function buildReferenceMix(profile: ReferenceProfile): { channels: ChannelSettings[]; master: MasterSettings } {
  const channels = makeDefaultChannels(profile.songId).map((ch) => {
    const t = profile.targets.find((x) => x.channelId === ch.id);
    return t
      ? { ...ch, faderLevel: t.targetFader, pan: t.targetPan, eqLow: t.targetLow, eqHigh: t.targetHigh }
      : ch;
  });
  return { channels, master: makeDefaultMaster() };
}

/**
 * Score one setting from 0 to 1. Being within `tolerance` of the target is perfect.
 * Beyond that, credit drops in proportion to how far the target is from a fresh,
 * zeroed console, so leaving the console untouched earns little credit.
 */
function paramScore(diff: number, target: number, tolerance: number, minSpan: number): number {
  const span = Math.max(Math.abs(target), minSpan); // fresh console sits at 0 for all four settings
  const err = Math.max(0, diff - tolerance);
  return Math.max(0, Math.min(1, 1 - err / span));
}

/** How close a set of channels is to the reference, 0-100 (average over the channels). */
function rawMatch(profile: ReferenceProfile, channels: ChannelSettings[]): number {
  const each = profile.targets.map((t) => {
    const ch = channels.find((c) => c.id === t.channelId);
    return ch ? channelMatch(ch, t) : 0;
  });
  return each.reduce((a, x) => a + x, 0) / each.length;
}

export function channelMatch(ch: ChannelSettings, t: ReferenceTarget): number {
  const fader = ch.mute ? -60 : ch.faderLevel; // a muted channel is effectively -∞
  return (
    100 *
    (paramScore(Math.abs(fader - t.targetFader), t.targetFader, 1, 4) * 0.45 +
      paramScore(Math.abs(ch.pan - t.targetPan), t.targetPan, 0.1, 0.4) * 0.25 +
      paramScore(Math.abs(ch.eqLow - t.targetLow), t.targetLow, 1.5, 4) * 0.15 +
      paramScore(Math.abs(ch.eqHigh - t.targetHigh), t.targetHigh, 1.5, 4) * 0.15)
  );
}

/**
 * The match score: how far the mix has come from a fresh console (0%) to the reference (100%).
 * A fresh console is already part of the way there (some faders and pans belong at zero), so that
 * head start doesn't count. One tiny knob move scores about 0% here, which is the 50% for trying.
 */
export function matchScore(profile: ReferenceProfile, channels: ChannelSettings[]): number {
  const fresh = rawMatch(profile, makeDefaultChannels(profile.songId));
  return Math.round(Math.max(0, Math.min(1, (rawMatch(profile, channels) - fresh) / (100 - fresh))) * 100);
}
