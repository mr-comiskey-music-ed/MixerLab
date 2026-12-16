import React, { useEffect, useRef } from 'react';
import { EQ_QUESTIONS } from '../../types/audio';

/**
 * Desktop keyboard shortcuts for a quiz screen. `keys` maps a key name (' ', 'ArrowLeft', ',' …)
 * to an action; typing in a text box or slider is left alone.
 */
export function useHotkeys(keys: Record<string, () => void>) {
  const ref = useRef(keys);
  ref.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const action = ref.current[e.key];
      if (!action) return;
      e.preventDefault();
      if (e.repeat) return;
      // A just-clicked button would also "click" on Space; drop focus so only the shortcut runs
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Small keyboard reminder, shown on larger screens only. */
export const KeyHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="hidden md:block text-[11px] font-mono text-zinc-500">⌨ {children}</span>
);

/** Header for a running level: title, question count, progress dots. */
export const QuizHeader: React.FC<{
  section: string;
  title: string;
  qIndex: number;
  results: (number | null)[];
  onQuit: () => void;
}> = ({ section, title, qIndex, results, onQuit }) => {
  // Quitting mid-run throws the run away, so ask once answers have been given.
  const [confirming, setConfirming] = React.useState(false);
  const started = results.some((r) => r !== null);
  return (
  <div className="flex flex-col gap-3">
    {confirming && (
      <div role="alertdialog" aria-label="Quit this level?" className="flex flex-wrap items-center gap-2 rounded-lg border border-orange-500/50 bg-orange-950/30 px-3 py-2">
        <span className="flex-1 min-w-[12rem] font-mono text-[12px] text-zinc-200">Quit this level? This run won't be saved.</span>
        <button onClick={onQuit} className="px-3 py-1.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-mono text-xs font-bold">Quit</button>
        <button autoFocus onClick={() => setConfirming(false)} className="px-3 py-1.5 rounded-md border border-zinc-600 text-zinc-200 hover:bg-zinc-800 font-mono text-xs font-bold">Keep going</button>
      </div>
    )}
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <button
          onClick={() => (started ? setConfirming(true) : onQuit())}
          className="h-9 px-3 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono text-xs font-bold whitespace-nowrap"
          title="Back to the levels"
        >
          ✕ Quit level
        </button>
        <div>
          <span className="text-[10px] font-mono font-bold text-orange-400 uppercase">{section}</span>
          <h2 className="text-xl font-bold text-zinc-100 leading-tight">{title}</h2>
        </div>
      </div>
      <span className="text-xs font-mono font-bold text-zinc-300">
        QUESTION {Math.min(qIndex + 1, EQ_QUESTIONS)} OF {EQ_QUESTIONS}
      </span>
    </div>
    <div className="flex gap-1.5">
      {results.map((r, i) => (
        <div
          key={i}
          className={`h-1.5 flex-1 rounded-full ${
            r === null ? (i === qIndex ? 'bg-orange-500' : 'bg-zinc-800') : r >= 90 ? 'bg-emerald-500' : r > 0 ? 'bg-amber-500' : 'bg-rose-500'
          }`}
        />
      ))}
    </div>
  </div>
  );
};

export const HeadphonesNote: React.FC = () => (
  <div className="text-xs font-mono text-amber-300 bg-amber-950/30 border border-amber-800/50 rounded-lg px-3 py-2">
    🎧 Headphones needed: laptop and Chromebook speakers can't play the lowest notes. Start with the volume low.
  </div>
);

/** End-of-level card. */
export const LevelResults: React.FC<{
  section: string;
  title: string;
  score: number;
  accuracy: number;
  best: number;
  review: { text: string; pct: number }[];
  extra?: React.ReactNode; // e.g. the everyone-on-MixerLab average and high score
  onRetry: () => void;
  onBack: () => void;
  onNext?: () => void; // the next level not done yet, when there is one
  nextLabel?: string;
}> = ({ section, title, score, accuracy, best, review, extra, onRetry, onBack, onNext, nextLabel }) => (
  <div className="w-full max-w-xl mx-auto bg-zinc-900 border border-zinc-800 rounded-2xl p-6 flex flex-col items-center gap-4 text-center">
    <div className={`w-16 h-16 rounded-full flex items-center justify-center text-3xl ${score >= 70 ? 'bg-emerald-500' : 'bg-zinc-700'}`}>
      {score >= 70 ? '🏆' : '🎧'}
    </div>
    <div>
      <span className="text-[11px] font-mono font-bold text-zinc-400 uppercase tracking-widest">
        {section} · {title}
      </span>
      <div className="text-5xl font-mono font-extrabold text-zinc-100 mt-2">{score}%</div>
      <span className="block text-xs font-mono text-zinc-300 mt-1">50% for finishing + {Math.round(accuracy / 2)}% for accuracy ({accuracy}% right)</span>
      <span className="text-xs font-mono text-zinc-500">Best on this level: {Math.max(best, score)}% (goes on your grade report)</span>
    </div>
    {extra}
    <div className="w-full flex flex-col gap-1 text-left">
      {review.map((r, i) => (
        <div
          key={i}
          className={`text-xs font-mono px-2.5 py-1.5 rounded border flex justify-between gap-2 ${
            r.pct >= 90 ? 'border-emerald-800/60 text-emerald-200 bg-emerald-950/20' : r.pct > 0 ? 'border-amber-800/60 text-amber-200 bg-amber-950/20' : 'border-rose-900/60 text-rose-200 bg-rose-950/20'
          }`}
        >
          <span>
            Q{i + 1}: {r.text}
          </span>
          <span className="font-bold">{r.pct}%</span>
        </div>
      ))}
    </div>
    <div className="flex gap-3 w-full">
      <button onClick={onBack} className="flex-1 py-3 rounded-xl border border-zinc-700 text-zinc-300 font-bold text-sm hover:bg-zinc-800">
        All Levels
      </button>
      <button
        onClick={onRetry}
        className={`flex-1 py-3 rounded-xl font-bold text-sm ${
          onNext ? 'border border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'bg-orange-500 hover:bg-orange-400 text-zinc-950'
        }`}
      >
        Retry Level
      </button>
      {onNext && (
        <button onClick={onNext} className="flex-1 py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-zinc-950 font-bold text-sm">
          Next: {nextLabel} ›
        </button>
      )}
    </div>
  </div>
);

/** A/B switch used by Freq Band ID and Freq Tweak. */
export const ABSwitch: React.FC<{
  which: 'A' | 'B';
  labels: [string, string];
  isPlaying: boolean;
  loading?: boolean;
  onPlay: () => void;
  onStop: () => void;
  onWhich: (w: 'A' | 'B') => void;
}> = ({ which, labels, isPlaying, loading, onPlay, onStop, onWhich }) => (
  <div className="flex flex-col sm:flex-row items-stretch gap-3">
    <button
      onClick={isPlaying ? onStop : onPlay}
      disabled={loading}
      className={`px-5 py-3 rounded-lg font-mono font-bold text-sm transition-colors ${
        loading ? 'bg-zinc-700 text-zinc-400' : isPlaying ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950' : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
      }`}
    >
      {loading ? 'LOADING…' : isPlaying ? '■ STOP' : '▶ PLAY'}
    </button>
    <div className="flex flex-1 rounded-lg overflow-hidden border border-zinc-700">
      {(['A', 'B'] as const).map((w, i) => (
        <button
          key={w}
          onClick={() => onWhich(w)}
          className={`flex-1 px-4 py-3 font-mono font-bold text-sm transition-all ${
            which === w ? (w === 'A' ? 'bg-sky-500 text-zinc-950' : 'bg-orange-500 text-zinc-950') : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-750'
          }`}
        >
          {w} · {labels[i]}
        </button>
      ))}
    </div>
  </div>
);

/** Shown when the EQ Wizard audio couldn't be downloaded (school Wi-Fi drops, a blocked request…). */
export const LoadError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div className="flex flex-col items-center gap-3 py-8 text-center">
    <span className="text-sm text-amber-300">The audio for this question didn't download. Check your internet connection.</span>
    <button onClick={onRetry} className="px-5 py-2 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white font-bold text-sm">
      Try again
    </button>
  </div>
);
