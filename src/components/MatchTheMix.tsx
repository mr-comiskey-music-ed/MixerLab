import React, { useState } from 'react';
import { ChannelSettings } from '../types/audio';
import { BUILTIN_SONGS } from '../audio/songs';
import { announce } from '../utils/announce';
import {
  REFERENCE_PROFILES, ReferenceProfile, ReferenceChange, MatchRounds, ChangeKind,
  finalMatchScore, isMatchDone, judgeMatch, matchGradePct, movedCount
} from '../utils/matchMix';

interface MatchTheMixProps {
  channels: ChannelSettings[];
  activeProfileId: string | null;
  listening: 'A' | 'B';
  isPlaying: boolean;
  /** The song is still downloading (progress 0 to 1). */
  songLoading: boolean;
  songLoadProgress: number;
  matchScores: Record<string, number>;
  matchRounds: MatchRounds;
  /** The references this assignment includes (default: all of them). */
  profiles?: ReferenceProfile[];
  onStartProfile: (profile: ReferenceProfile) => void;
  onListen: (which: 'A' | 'B') => void;
  onPlay: () => void;
  onPause: () => void;
  onCheck: (profileId: string, score: number) => void;
  onFinalize: (profileId: string, score: number) => void;
  onStartOver: () => void;
  /** Where to go once every reference is finalized. */
  nextPart?: { label: string; go: () => void };
}

const GROUPS: { label: string; kinds: ChangeKind[] }[] = [
  { label: 'Panning', kinds: ['pan'] },
  { label: 'Volume', kinds: ['fader'] },
  { label: 'EQ', kinds: ['eqLow', 'eqHigh'] }
];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const panText = (p: number) => (Math.abs(p) < 0.05 ? 'center' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 64)}`);
const dbText = (v: number) => (v <= -50 ? 'off' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
const valueText = (kind: ChangeKind, v: number) => (kind === 'pan' ? panText(v) : dbText(Math.abs(v) < 0.05 ? 0 : v));

/** What the reference did, in words (shown only after the mix is finalized). */
function answerText(c: ReferenceChange): string {
  if (c.kind === 'pan') return `Panned ${Math.abs(c.value) < 0.6 ? 'partway ' : ''}${c.value < 0 ? 'left' : 'right'}`;
  if (c.kind === 'fader') return c.value > 0 ? 'Turned up' : 'Turned down';
  return `${c.kind === 'eqLow' ? 'LOW' : 'HIGH'} EQ ${c.value > 0 ? 'boosted' : 'cut'}`;
}

export const MatchTheMix: React.FC<MatchTheMixProps> = ({
  channels,
  activeProfileId,
  listening,
  isPlaying,
  songLoading,
  songLoadProgress,
  matchScores,
  matchRounds,
  profiles,
  onStartProfile,
  onListen,
  onPlay,
  onPause,
  onCheck,
  onFinalize,
  onStartOver,
  nextPart
}) => {
  const list = profiles && profiles.length ? profiles : REFERENCE_PROFILES;
  const profile = list.find((p) => p.id === activeProfileId) || list[0];
  const song = BUILTIN_SONGS.find((s) => s.id === profile.songId);
  const round = matchRounds[profile.id];
  const finalized = !!round?.final;

  // The feedback shown is the mix as it was when the button was pressed, not the console right now
  const [feedback, setFeedback] = useState<{ id: string; final: boolean; result: ReturnType<typeof judgeMatch> } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const shown = feedback?.id === profile.id && feedback.final === finalized ? feedback.result : null;
  const moved = movedCount(channels);
  const canCheck = moved >= 2;

  const open = (p: ReferenceProfile) => {
    setConfirming(false);
    onStartProfile(p);
  };
  const check = () => {
    const result = judgeMatch(profile, channels);
    setFeedback({ id: profile.id, final: false, result });
    onCheck(profile.id, result.score);
    announce(`Score at your check: ${matchGradePct(result.score)} percent.`);
  };
  const finalize = () => {
    const result = judgeMatch(profile, channels);
    const score = finalMatchScore(result.score, round!.check);
    setConfirming(false);
    setFeedback({ id: profile.id, final: true, result });
    onFinalize(profile.id, score);
    announce(`Final score: ${matchGradePct(score)} percent.`);
  };

  const at = list.indexOf(profile);
  const nextMix = [...list.slice(at + 1), ...list.slice(0, at)].find((p) => !isMatchDone(matchScores, matchRounds, p.id));
  const counts = GROUPS.map((g) => ({ ...g, n: profile.changes.filter((c) => g.kinds.includes(c.kind)).length })).filter((g) => g.n);
  const score = matchScores[profile.id];
  const big = 'px-5 py-3 bg-meter-500 hover:bg-meter-400 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:border-zinc-700 text-zinc-950 font-mono font-bold text-xs rounded-lg shadow-lg border border-meter-300/50 transition-colors';
  const quiet = 'px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono font-bold text-xs border border-zinc-600 transition-colors';

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col gap-6 pb-2">
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-6 shadow-xl flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <div className="flex flex-col">
            <span className="text-xs font-mono font-bold text-meter-400 uppercase">CRITICAL LISTENING LAB</span>
            <h2 className="text-2xl font-bold text-zinc-100 mt-0.5">MATCH THE MIX (BLIND A/B)</h2>
          </div>
          <span className="text-xs font-mono text-zinc-400">
            {finalized ? 'FINAL SCORE' : 'SCORE SO FAR'}:{' '}
            <strong className="text-zinc-100">{score !== undefined ? `${matchGradePct(score)}%` : '—'}</strong>
          </span>
        </div>

        {/* Reference picker */}
        <div className="flex flex-wrap items-center gap-2">
          {list.map((p) => (
            <button
              key={p.id}
              onClick={() => p.id !== activeProfileId && open(p)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors ${
                p.id === activeProfileId
                  ? 'bg-meter-500/15 text-meter-300 border-meter-400'
                  : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:bg-zinc-750'
              }`}
            >
              {isMatchDone(matchScores, matchRounds, p.id) && '✓ '}
              {p.name}
              {matchScores[p.id] !== undefined && <span className="ml-1.5 text-zinc-100">{matchGradePct(matchScores[p.id])}%</span>}
            </button>
          ))}
        </div>

        <div className="text-xs text-zinc-300 leading-relaxed bg-zinc-950 p-3 rounded border border-zinc-850 flex flex-col gap-1.5">
          <span>
            <strong className="text-meter-300">Song:</strong> {song?.title}
          </span>
          <span>{profile.description}</span>
          <span>
            <strong className="text-meter-300">Your console starts at zero. The reference has {profile.changes.length} changes:</strong>{' '}
            {counts.map((g) => (g.label === 'Panning' ? plural(g.n, 'part') + ' panned' : g.label === 'Volume' ? plural(g.n, 'volume change') : plural(g.n, 'EQ boost or cut'))).join(', ')}.
          </span>
          <span className="text-zinc-400">
            <strong className="text-zinc-300">How it works:</strong> A is a hidden reference mix. B is your mix, on the console below. Match A by ear.
            You get one check with a score and some hints, then you can keep working before you finalize.
          </span>
        </div>

        {/* A/B switcher */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 bg-zinc-950 p-3 sm:p-4 rounded-lg border border-zinc-800">
          <button
            onClick={isPlaying ? onPause : onPlay}
            disabled={songLoading && !isPlaying}
            className={`min-w-[9rem] px-4 py-3 rounded-lg font-mono font-bold text-sm transition-colors ${
              songLoading
                ? 'bg-zinc-800 text-zinc-300'
                : isPlaying ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950' : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
            }`}
          >
            {songLoading ? `LOADING ${Math.round(songLoadProgress * 100)}%` : isPlaying ? '❚❚ PAUSE' : '▶ PLAY'}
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

          {!round && (
            <button onClick={check} disabled={!canCheck} className={big}>
              CHECK MY MATCH
            </button>
          )}
          {round && !finalized && (
            <button onClick={() => setConfirming(true)} className={big}>
              FINALIZE MIX
            </button>
          )}
        </div>

        <p className="text-[11px] font-mono text-zinc-500 -mt-2">
          {listening === 'A'
            ? 'Now hearing A (reference). Touching any console control switches you back to B.'
            : 'Now hearing B (your mix). Adjust the console below, then flip back to A to compare.'}
          {!round && !canCheck && ' Move at least two controls to check.'}
        </p>

        {/* Between the check and FINALIZE: a score and broad hints, no part names */}
        {round && !finalized && (
          <div className="bg-zinc-950 p-4 sm:p-5 rounded-lg border border-meter-500/50 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <span className="text-lg sm:text-xl font-display font-bold tracking-wider text-meter-400">SCORE AT YOUR CHECK</span>
              <span className="text-2xl font-mono font-extrabold text-meter-400">{matchGradePct(round.check)}%</span>
            </div>
            {shown && (
              <ul className="flex flex-col gap-1.5 text-[13px] font-mono text-zinc-200">
                {counts.map((g) => {
                  const right = shown.changes.filter((c) => g.kinds.includes(c.kind) && c.right).length;
                  return (
                    <li key={g.label}>
                      <strong className="inline-block w-20 text-zinc-100">{g.label}</strong>
                      {right === g.n ? 'Sounds right.' : `${right} of ${g.n} right.`}
                    </li>
                  );
                })}
                {shown.strays.length > 0 && <li>You also moved something the reference left alone.</li>}
              </ul>
            )}
            <p className="text-[13px] font-mono text-zinc-300">
              Listen again and keep working. Improvements you make now earn 75% of their points, and your score can't go down.
            </p>
            {confirming ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 p-3">
                <span className="flex-1 min-w-[12rem] text-[13px] font-mono text-zinc-100">This locks in your score and shows the answers. Ready?</span>
                <button onClick={finalize} className={big}>YES, FINALIZE</button>
                <button onClick={() => setConfirming(false)} className={quiet}>NOT YET</button>
              </div>
            ) : (
              <button onClick={onStartOver} className={`${quiet} self-start`} title="Put every control back to zero (your check still counts)">
                ↺ START MY MIX OVER
              </button>
            )}
          </div>
        )}

        {/* Finalized: the score, what the reference did, and where to go next */}
        {finalized && (
          <div className="bg-zinc-950 p-4 sm:p-5 rounded-lg border border-meter-500/50 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div>
                <span className="block text-lg sm:text-xl font-display font-bold tracking-wider text-meter-400">FINAL SCORE</span>
                {score !== round!.check && (
                  <span className="text-[11px] font-mono text-zinc-400">At your check: {matchGradePct(round!.check)}%</span>
                )}
              </div>
              <span className="text-2xl font-mono font-extrabold text-meter-400">{matchGradePct(score ?? round!.check)}%</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-mono font-bold text-zinc-400">WHAT THE REFERENCE DID</span>
              {profile.changes.map((c, i) => {
                const mine = shown?.changes[i];
                const name = song?.stems[c.channelId - 1]?.name ?? `Ch ${c.channelId}`;
                return (
                  <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono p-2 bg-zinc-900 rounded border border-zinc-850">
                    <span className="font-bold text-zinc-200 w-28 truncate">{name}</span>
                    <span className="flex-1 min-w-[10rem] text-zinc-300">{answerText(c)} ({valueText(c.kind, c.value)})</span>
                    {mine && (
                      <span className={mine.right ? 'text-emerald-300' : 'text-amber-300'}>
                        {mine.right ? '✓ Got it' : `Yours: ${valueText(c.kind, mine.yours)}`}
                      </span>
                    )}
                  </div>
                );
              })}
              {shown && shown.strays.length > 0 && (
                <p className="text-xs font-mono text-zinc-400">You also moved something the reference left alone on: {shown.strays.join(', ')}.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-zinc-400 font-mono flex-1 min-w-[200px]">
                50% for trying it, plus up to 50% for how close you got. This is the score on Turn In. You can still flip between A and B to compare.
              </p>
              {nextMix ? (
                <button onClick={() => open(nextMix)} className={big}>NEXT MIX: {nextMix.name.split(':')[0].toUpperCase()} →</button>
              ) : (
                nextPart && <button onClick={nextPart.go} className={big}>NEXT: {nextPart.label.toUpperCase()} →</button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
