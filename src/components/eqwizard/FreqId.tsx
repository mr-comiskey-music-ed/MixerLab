import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EQ_QUESTIONS } from '../../types/audio';
import { GEQ_31, formatHz } from '../../audio/eqBands';
import { eqWizardPlayer } from '../../audio/eqWizardAudio';
import { GraphicEQ, GeqOverlay } from '../GraphicEQ';
import { FREQ_ID_LEVELS, makeFreqIdQuestions, bandScore, levelPct, COLORS } from './levels';
import { QuizHeader, HeadphonesNote, LevelResults, useHotkeys, KeyHint } from './QuizParts';
import { postToneScore, ToneBoardLevel } from '../../utils/toneBoard';
import { announce } from '../../utils/announce';

interface Props {
  levelIndex: number;
  best: number;
  onDone: (pct: number, seconds: number) => void; // seconds this run took
  onQuit: () => void;
  onNextLevel?: () => void; // the next assigned level not done yet
  nextLevelLabel?: string;
}

export const FreqId: React.FC<Props> = ({ levelIndex, best, onDone, onQuit, onNextLevel, nextLevelLabel }) => {
  const level = FREQ_ID_LEVELS[levelIndex];
  const [questions, setQuestions] = useState(() => makeFreqIdQuestions(level, EQ_QUESTIONS));
  const [qIndex, setQIndex] = useState(0);
  const [picks, setPicks] = useState<(string | null)[]>(() => Array(EQ_QUESTIONS).fill(null));
  const [finished, setFinished] = useState(false);
  const [board, setBoard] = useState<ToneBoardLevel | null>(null); // everyone's average and high score, after this run
  const startedAt = useRef(Date.now()); // when this run began (for the teacher's time column)
  const [, force] = useState(0);

  useEffect(() => {
    eqWizardPlayer.onChange = () => force((n) => n + 1);
    return () => {
      eqWizardPlayer.stopAll();
      eqWizardPlayer.onChange = undefined;
    };
  }, []);

  const q = questions[qIndex];
  const picked = picks[qIndex];
  const scoreFor = (i: number, pick: string | null) => {
    if (pick === null) return null;
    const qq = questions[i];
    return level.kind === 'bands' ? bandScore(Number(pick), Number(qq.answer)) : pick === qq.answer ? 100 : 0;
  };
  const results = picks.map((p, i) => scoreFor(i, p));
  const accuracy = Math.round(results.reduce<number>((a, r) => a + (r ?? 0), 0) / EQ_QUESTIONS);
  const levelScore = levelPct(accuracy);

  const play = () => eqWizardPlayer.playTone(q.freq);
  useHotkeys({ ' ': () => !finished && play() });

  const answerLabel = (ans: string) =>
    level.kind === 'bands' ? `${formatHz(level.bands![Number(ans)])} Hz band` : level.regions!.find((r) => r.id === ans)?.label || ans;

  // Overlays: either named regions on the 31-band, or one box per band
  const overlays: GeqOverlay[] = useMemo(() => {
    if (level.kind === 'regions') {
      return level.regions!.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        label: r.label,
        sub: r.sub,
        color: r.color,
        state:
          picked === null ? 'idle' : r.id === q.answer ? 'correct' : r.id === picked ? 'wrong' : 'faded'
      }));
    }
    return level.bands!.map((_, i) => {
      const pickedIdx = picked === null ? null : Number(picked);
      const ans = Number(q.answer);
      let state: GeqOverlay['state'] = 'idle';
      let partialText: string | undefined;
      if (pickedIdx !== null) {
        if (i === ans) state = 'correct';
        else if (i === pickedIdx) {
          const sc = bandScore(pickedIdx, ans);
          state = sc > 0 ? 'partial' : 'wrong';
          partialText = sc > 0 ? `${sc}%` : undefined;
        } else state = 'faded';
      }
      return { id: String(i), from: i, to: i, label: '', color: COLORS.band, state, partialText };
    });
  }, [level, q, picked]);

  const choose = (id: string) => {
    if (picked !== null) return;
    const next = [...picks];
    next[qIndex] = id;
    setPicks(next);
    const sc = scoreFor(qIndex, id) ?? 0;
    announce(sc >= 100 ? 'Correct.' : sc > 0 ? `Close: ${sc} percent. The right answer is now highlighted.` : 'Not quite. The right answer is now highlighted.');
  };

  const goNext = () => {
    eqWizardPlayer.stopAll();
    if (qIndex < EQ_QUESTIONS - 1) {
      setQIndex(qIndex + 1);
    } else {
      setFinished(true);
      setBoard(null);
      postToneScore(levelIndex + 1, levelScore).then((b) => setBoard(b?.find((x) => x.level === levelIndex + 1) ?? null));
      onDone(levelScore, Math.round((Date.now() - startedAt.current) / 1000));
    }
  };

  const retry = () => {
    setQuestions(makeFreqIdQuestions(level, EQ_QUESTIONS));
    setPicks(Array(EQ_QUESTIONS).fill(null));
    setQIndex(0);
    setFinished(false);
    startedAt.current = Date.now();
  };

  if (finished) {
    return (
      <LevelResults
        section="Freq Tone ID"
        title={level.title}
        score={levelScore}
        accuracy={accuracy}
        best={best}
        review={questions.map((qq, i) => ({ text: `${qq.freq} Hz → ${answerLabel(qq.answer)}`, pct: results[i] ?? 0 }))}
        extra={
          board && board.runs > 0 && board.top !== null ? (
            <div className="w-full rounded-lg border border-orange-800/60 bg-orange-950/20 px-3 py-2 text-xs font-mono text-orange-200">
              {levelScore >= board.top ? (
                <strong className="block text-orange-300">🏆 {levelScore > board.top ? 'New high score!' : 'You tied the high score!'}</strong>
              ) : null}
              Everyone on MixerLab: average {board.avg}% · high score {board.top}% · {board.runs} run{board.runs === 1 ? '' : 's'}
            </div>
          ) : null
        }
        onRetry={retry}
        onBack={onQuit}
        onNext={onNextLevel}
        nextLabel={nextLevelLabel}
      />
    );
  }

  const bands = level.kind === 'bands' ? level.bands! : GEQ_31;
  // After answering, the faders for the right region / band slide up to show where the tone was
  const revealFor = () => {
    if (level.kind === 'bands') return { from: Number(q.answer), to: Number(q.answer), db: 9 };
    // Region levels: lift only the one fader closest to the actual tone
    let nearest = 0;
    GEQ_31.forEach((f, i) => {
      if (Math.abs(Math.log(f / q.freq)) < Math.abs(Math.log(GEQ_31[nearest] / q.freq))) nearest = i;
    });
    return { from: nearest, to: nearest, db: 9 };
  };
  const sc = results[qIndex];

  return (
    <div className="w-full max-w-5xl mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-4 sm:p-6 flex flex-col gap-4">
      <QuizHeader section="Freq Tone ID" title={level.title} qIndex={qIndex} results={results} onQuit={onQuit} />
      {level.headphones && <HeadphonesNote />}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-sm text-zinc-300">{level.blurb} Click your answer on the EQ.</span>
        <KeyHint>Space bar plays the tone</KeyHint>
      </div>

      <GraphicEQ
        bands={bands}
        overlays={overlays}
        onPickOverlay={choose}
        disabled={picked !== null}
        dimOutside={level.focus}
        reveal={picked !== null ? revealFor() : null}
        height={level.kind === 'bands' ? 170 : 200}
      />

      {/* Play Tone in the middle, Next on its own at the right, so the two are never mixed up */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <span />
        <button
          onClick={play}
          className="px-8 py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-zinc-950 font-bold text-sm"
        >
          🔊 {eqWizardPlayer.isPlaying ? 'Playing…' : 'Play Tone'}
        </button>
        <div className="flex justify-end">
          <div className="pl-3 border-l border-zinc-700">
            <button
              onClick={goNext}
              disabled={picked === null}
              className={`px-6 py-2.5 rounded-xl font-bold text-sm ${
                picked === null ? 'bg-zinc-800 text-zinc-600 cursor-not-allowed' : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {qIndex < EQ_QUESTIONS - 1 ? 'Next →' : 'See Results →'}
            </button>
          </div>
        </div>
      </div>

      {picked !== null && (
        <div
          className={`rounded-lg border px-3 py-2.5 text-sm ${
            sc === 100 ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200' : sc ? 'bg-amber-950/30 border-amber-800/60 text-amber-200' : 'bg-rose-950/20 border-rose-900/60 text-rose-200'
          }`}
        >
          <strong>{sc === 100 ? 'Nice ears!' : sc ? `Close, ${sc}% credit.` : 'Not quite.'}</strong> The tone was{' '}
          <strong>{q.freq} Hz</strong>: {answerLabel(q.answer)}. Play it again to lock in the sound and train your ears.
        </div>
      )}
    </div>
  );
};
