import React, { useState } from 'react';
import { ChannelSettings, MasterSettings } from '../types/audio';
import { BUILTIN_SONGS } from '../audio/songs';
import { makeDefaultChannels, makeDefaultMaster } from '../utils/mixDefaults';
import { announce } from '../utils/announce';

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

interface MatchTheMixProps {
  channels: ChannelSettings[];
  activeProfileId: string | null;
  listening: 'A' | 'B';
  isPlaying: boolean;
  matchScores: Record<string, number>;
  /** The references this assignment includes (default: all of them). */
  profiles?: ReferenceProfile[];
  onStartProfile: (profile: ReferenceProfile) => void;
  onListen: (which: 'A' | 'B') => void;
  onPlay: () => void;
  onPause: () => void;
  onSaveMatchScore: (profileId: string, percentage: number) => void;
  onTryAgain: () => void;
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

function channelMatch(ch: ChannelSettings, t: ReferenceTarget): number {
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

const describePan = (p: number) => (Math.abs(p) < 0.05 ? 'center' : p < 0 ? 'left' : 'right');

export const MatchTheMix: React.FC<MatchTheMixProps> = ({
  channels,
  activeProfileId,
  listening,
  isPlaying,
  matchScores,
  profiles,
  onStartProfile,
  onListen,
  onPlay,
  onPause,
  onSaveMatchScore,
  onTryAgain
}) => {
  const [evaluationResult, setEvaluationResult] = useState<{
    overallScore: number;
    breakdown: { name: string; score: number; notes: string[] }[];
  } | null>(null);

  const list = profiles && profiles.length ? profiles : REFERENCE_PROFILES;
  const currentProfile = list.find((p) => p.id === activeProfileId) || list[0];
  const song = BUILTIN_SONGS.find((s) => s.id === currentProfile.songId);

  const [needsMoves, setNeedsMoves] = useState(false);

  const handleEvaluateMix = () => {
    // "Trying" means moving something: an untouched console doesn't earn the 50% for trying
    const touched = channels.some((c) => c.faderLevel !== 0 || c.pan !== 0 || c.eqLow !== 0 || c.eqHigh !== 0 || c.mute);
    if (!touched) {
      setEvaluationResult(null);
      setNeedsMoves(true);
      return;
    }
    setNeedsMoves(false);
    const breakdown = currentProfile.targets.map((target) => {
      const ch = channels.find((c) => c.id === target.channelId);
      if (!ch) return { name: `Ch ${target.channelId}`, score: 0, notes: ['Channel missing'] };

      // A muted channel is effectively -∞
      const fader = ch.mute ? -60 : ch.faderLevel;
      const faderDiff = Math.abs(fader - target.targetFader);
      const panDiff = Math.abs(ch.pan - target.targetPan);
      const lowDiff = Math.abs(ch.eqLow - target.targetLow);
      const highDiff = Math.abs(ch.eqHigh - target.targetHigh);

      const chScore = Math.round(channelMatch(ch, target));

      // Hints point a direction without revealing the exact setting
      const notes: string[] = [];
      if (faderDiff > 2.5) notes.push(fader > target.targetFader ? 'Too loud' : 'Too quiet');
      if (panDiff > 0.25) {
        if (Math.abs(target.targetPan) < 0.05) notes.push('Should be closer to center');
        else notes.push(`Should sit more to the ${describePan(target.targetPan)}`);
      }
      if (lowDiff > 3) notes.push(ch.eqLow > target.targetLow ? 'Too much low end' : 'Needs more low end');
      if (highDiff > 3) notes.push(ch.eqHigh > target.targetHigh ? 'Too bright' : 'Needs more brightness');
      if (notes.length === 0) notes.push('Close match!');

      return { name: ch.name, score: chScore, notes };
    });

    const overall = matchScore(currentProfile, channels);
    setEvaluationResult({ overallScore: overall, breakdown });
    announce(`Your mix is ${overall} percent of the way to the reference.`);
    onSaveMatchScore(currentProfile.id, overall);
  };

  const bestForProfile = matchScores[currentProfile.id];

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col gap-6 pb-2">
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-6 shadow-xl flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <div className="flex flex-col">
            <span className="text-xs font-mono font-bold text-meter-400 uppercase">
              CRITICAL LISTENING LAB
            </span>
            <h2 className="text-2xl font-bold text-zinc-100 mt-0.5">
              MATCH THE MIX (BLIND A/B)
            </h2>
          </div>
          <span className="text-xs font-mono text-zinc-400">
            BEST SCORE ON THIS MIX:{' '}
            <strong className="text-emerald-400">{bestForProfile !== undefined ? `${bestForProfile}%` : '—'}</strong>
          </span>
        </div>

        {/* Reference picker */}
        <div className="flex flex-wrap items-center gap-2">
          {list.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                if (p.id === activeProfileId) return;
                setEvaluationResult(null);
                setNeedsMoves(false);
                onStartProfile(p);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors ${
                p.id === activeProfileId
                  ? 'bg-meter-500/15 text-meter-300 border-meter-400'
                  : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:bg-zinc-750'
              }`}
            >
              {p.name}
              {matchScores[p.id] !== undefined && (
                <span className="ml-1.5 text-emerald-300">{matchScores[p.id]}%</span>
              )}
            </button>
          ))}
        </div>

        <div className="text-xs text-zinc-300 leading-relaxed bg-zinc-950 p-3 rounded border border-zinc-850 flex flex-col gap-1.5">
          <span>
            <strong className="text-meter-300">Song:</strong> {song?.title}
          </span>
          <span>{currentProfile.description}</span>
          <span className="text-zinc-400">
            <strong className="text-zinc-300">How it works:</strong> A is a hidden reference mix. B is your mix. The console
            below only ever shows <em>your</em> settings, so you have to match A by ear. Only the{' '}
            <strong className="text-zinc-200">faders, pan, LOW EQ and HIGH EQ</strong> count toward your score.
          </span>
        </div>

        {/* A/B switcher */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 bg-zinc-950 p-3 sm:p-4 rounded-lg border border-zinc-800">
          <button
            onClick={isPlaying ? onPause : onPlay}
            className={`px-4 py-3 rounded-lg font-mono font-bold text-sm transition-colors ${
              isPlaying ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950' : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
            }`}
          >
            {isPlaying ? '❚❚ PAUSE' : '▶ PLAY'}
          </button>

          <div className="flex flex-1 rounded-lg overflow-hidden border border-zinc-700">
            <button
              onClick={() => onListen('A')}
              className={`flex-1 px-4 py-3 font-mono font-bold text-sm transition-all ${
                listening === 'A'
                  ? 'bg-zinc-200 text-zinc-950 shadow-[inset_0_0_12px_rgba(0,0,0,0.25)]'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-750'
              }`}
            >
              A · REFERENCE
            </button>
            <button
              onClick={() => onListen('B')}
              className={`flex-1 px-4 py-3 font-mono font-bold text-sm transition-all ${
                listening === 'B'
                  ? 'bg-meter-400 text-zinc-950 shadow-[inset_0_0_12px_rgba(0,0,0,0.25)]'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-750'
              }`}
            >
              B · YOUR MIX
            </button>
          </div>

          <button
            onClick={handleEvaluateMix}
            className="px-5 py-3 bg-meter-500 hover:bg-meter-400 text-zinc-950 font-mono font-bold text-xs rounded-lg shadow-lg border border-meter-300/50 transition-colors"
          >
            CHECK MY MATCH
          </button>
        </div>

        <p className="text-[11px] font-mono text-zinc-500 -mt-2">
          {listening === 'A'
            ? 'Now hearing A (reference). Touching any console control switches you back to B.'
            : 'Now hearing B (your mix). Adjust the console below, then flip back to A to compare.'}
        </p>

        {needsMoves && (
          <div className="text-xs font-mono text-amber-300 bg-amber-950/30 border border-amber-800/50 rounded-lg px-3 py-2">
            Your console is still at zero. Listen to A, then move the faders, pan, LOW and HIGH EQ before checking.
          </div>
        )}

        {/* Evaluation Breakdown */}
        {evaluationResult && (
          <div className="bg-zinc-950 p-4 sm:p-5 rounded-lg border border-meter-500/50 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-lg sm:text-xl font-display font-bold tracking-wider text-meter-400">HOW CLOSE ARE YOU?</span>
              <span className="text-2xl font-mono font-extrabold text-meter-400">{evaluationResult.overallScore}%</span>
            </div>

            <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
              {evaluationResult.breakdown.map((item, i) => (
                <div
                  key={i}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono p-2 bg-zinc-900 rounded border border-zinc-850"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold text-zinc-200 w-32 truncate">{item.name}</span>
                    <span className="text-zinc-400">{item.notes.join(' · ')}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-20 bg-zinc-800 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${item.score > 80 ? 'bg-emerald-400' : item.score > 50 ? 'bg-amber-400' : 'bg-rose-400'}`}
                        style={{ width: `${item.score}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-zinc-500 font-mono flex-1 min-w-[200px]">
                The score is how far your mix has come from a fresh console to the reference. Your best on each
                reference counts toward your grade: 50% for trying it, plus up to 50% more for how close you get. Keep adjusting and check again, or start over from a fresh console.
              </p>
              <button
                onClick={() => {
                  setEvaluationResult(null);
                  setNeedsMoves(false);
                  onTryAgain();
                }}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono font-bold text-xs border border-zinc-600"
                title="Reset the console to zero and try this reference again (your best score is kept)"
              >
                ↺ TRY AGAIN
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
