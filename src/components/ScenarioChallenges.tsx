import React, { useState, useEffect, useRef, useMemo } from 'react';
import { audioEngine } from '../audio/audioEngine';
import { ScenarioItem, ChannelSettings, MasterSettings } from '../types/audio';
import { announce } from '../utils/announce';
import { SCENARIOS, checkScenario, isRinging } from '../utils/scenarios';

interface ScenarioChallengesProps {
  channels: ChannelSettings[];
  master: MasterSettings;
  onApplyScenarioState: (setup: ScenarioItem['setupState']) => void;
  onRecordScenarioScore: (scenarioId: number, score: number) => void;
  completedScenarios: Record<number, number>;
  /** The scenarios this assignment includes (default: all of them). */
  scenarios?: ScenarioItem[];
  initialScenarioId?: number;
  onScenarioChange?: (scenarioId: number) => void;
  /** The console. On wide screens it sits to the right of the pinned scenario card. */
  children?: React.ReactNode;
}

/*
 * Troubleshooting scenarios, written for Card Game (Indie):
 *   1 Drums · 2 Bass · 3 E Guits · 4 A Guit · 5 Piano & Organ · 6 Vocals
 * Each starts from a zeroed console plus the overrides in setupState.
 */
/** While the feedback problem is active, the boosted vocal is pulled down this much so starting the scenario isn't a jolt. */
const FEEDBACK_VOCAL_TRIM_DB = -12;

export const ScenarioChallenges: React.FC<ScenarioChallengesProps> = ({
  channels,
  master,
  onApplyScenarioState,
  onRecordScenarioScore,
  completedScenarios,
  scenarios,
  initialScenarioId,
  onScenarioChange,
  children
}) => {
  const list = scenarios && scenarios.length ? scenarios : SCENARIOS;
  const [activeScenarioId, setActiveScenarioId] = useState<number>(() =>
    list.some((s) => s.id === initialScenarioId) ? initialScenarioId! : list[0].id
  );
  const [showHint, setShowHint] = useState(false);
  const [solved, setSolved] = useState<{ score: number; feedback: string } | null>(null);
  const prevPassedRef = useRef<boolean>(false);
  const recordScoreRef = useRef(onRecordScenarioScore);
  recordScoreRef.current = onRecordScenarioScore;

  const currentScenario = list.find((s) => s.id === activeScenarioId) || list[0];
  const result = useMemo(() => checkScenario(currentScenario, channels, master), [channels, master, currentScenario]);

  // Start Scenario 1 in its broken state when the tab opens
  useEffect(() => {
    onScenarioChange?.(activeScenarioId);
    if (!completedScenarios[currentScenario.id]) onApplyScenarioState(currentScenario.setupState);
  }, []);

  const handleLoadScenario = (sc: ScenarioItem) => {
    setActiveScenarioId(sc.id);
    setSolved(null);
    setShowHint(false);
    prevPassedRef.current = false;
    onScenarioChange?.(sc.id);
    onApplyScenarioState(sc.setupState);
  };

  const idx = list.findIndex((s) => s.id === activeScenarioId);
  const nextScenario = list[idx + 1];

  // Feedback scenario: the vocal rings while the problem is unsolved
  useEffect(() => {
    const id = currentScenario.feedbackChannel;
    const c = id ? channels.find((x) => x.id === id) : undefined;
    audioEngine.setFeedbackScreech(!!c && isRinging(c), c?.eqMidFreq || 2500, id, FEEDBACK_VOCAL_TRIM_DB);
  }, [channels, currentScenario]);
  useEffect(() => () => audioEngine.setFeedbackScreech(false), []);

  // Check the console whenever it changes
  useEffect(() => {
    if (!result.passed) {
      if (!prevPassedRef.current) setSolved(null);
      return;
    }
    setSolved({ score: result.score, feedback: result.feedback });
    recordScoreRef.current(currentScenario.id, result.score);
    if (prevPassedRef.current) return;
    prevPassedRef.current = true;
    announce(`Solved. ${result.feedback}`);

    // Just solved: end any knob or fader drag so a still-moving hand can't un-solve it, then show the result.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.getSelection()?.removeAllRanges();
    const sliders = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"]'));
    sliders.forEach((sl) => { sl.disabled = true; sl.blur(); });
    const swallow = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); };
    const blocked = ['mousemove', 'pointermove', 'touchmove', 'input', 'change'] as const;
    blocked.forEach((evt) => window.addEventListener(evt, swallow, { capture: true }));
    ['pointerup', 'mouseup', 'touchend', 'pointercancel'].forEach((t) => {
      window.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
      document.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
    });
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      blocked.forEach((evt) => window.removeEventListener(evt, swallow, { capture: true }));
      sliders.forEach((sl) => { sl.disabled = false; });
      ['pointerup', 'mouseup', 'touchend'].forEach((t) => window.removeEventListener(t, restore, { capture: true }));
    };
    ['pointerup', 'mouseup', 'touchend'].forEach((t) => window.addEventListener(t, restore, { capture: true }));
    setTimeout(restore, 1000);
    // Wide screens keep the card pinned beside the console; narrow ones scroll back up to it.
    if (!window.matchMedia('(min-width: 1024px)').matches) {
      document.getElementById('scenarios-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [result, currentScenario]);

  const nudge = !solved && !result.passed && result.score >= 50 ? result.feedback : null;

  // Narrow screens: once the scenario card scrolls away, a slim task bar stays pinned over the console.
  const briefingRef = useRef<HTMLDivElement>(null);
  const [briefingVisible, setBriefingVisible] = useState(true);
  const [barOpen, setBarOpen] = useState(false);
  useEffect(() => {
    const el = briefingRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setBriefingVisible(e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => setBarOpen(false), [activeScenarioId]);

  const isSolvedId = (id: number) => (completedScenarios[id] ?? 0) >= 100;
  const prevScenario = list[idx - 1];

  return (
    <div
      id="scenarios-top"
      className="w-full scroll-mt-4 lg:grid lg:grid-cols-[19rem_auto] lg:justify-center lg:items-start lg:gap-5"
    >
      {/* Scenario card: pinned beside the console on wide screens */}
      <aside className="w-full max-w-5xl mx-auto flex flex-col gap-3 pb-4 lg:sticky lg:top-2 lg:max-h-[calc(100vh-1rem)] lg:overflow-y-auto lg:pb-2">
        <div>
          <span className="font-mono text-xs font-bold text-meter-400 uppercase tracking-wider">Real-World Problem Solving</span>
          <p className="font-mono text-xs text-zinc-400 mt-0.5">Something is wrong with the mix. Find it and fix it on the console.</p>
        </div>

        {/* Scenario picker: previous / dropdown / next */}
        <div className="flex items-stretch gap-1.5">
          <button
            onClick={() => prevScenario && handleLoadScenario(prevScenario)}
            disabled={!prevScenario}
            aria-label="Previous scenario"
            className="w-10 shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 font-mono text-lg hover:border-zinc-500 disabled:opacity-30 disabled:hover:border-zinc-700 transition-colors"
          >
            ‹
          </button>
          <select
            value={activeScenarioId}
            onChange={(e) => {
              const sc = list.find((x) => x.id === Number(e.target.value));
              if (sc) handleLoadScenario(sc);
            }}
            aria-label="Choose a scenario"
            className="min-w-0 flex-1 h-10 rounded-lg border border-meter-400/70 bg-zinc-900 px-2.5 font-display text-[15px] font-semibold tracking-wide text-meter-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-meter-300"
          >
            {list.map((sc, i) => (
              <option key={sc.id} value={sc.id} className="bg-zinc-900 text-zinc-100">
                {i + 1}. {sc.title}{isSolvedId(sc.id) ? '  ✓' : ''}
              </option>
            ))}
          </select>
          <button
            onClick={() => nextScenario && handleLoadScenario(nextScenario)}
            disabled={!nextScenario}
            aria-label="Next scenario"
            className="w-10 shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 font-mono text-lg hover:border-zinc-500 disabled:opacity-30 disabled:hover:border-zinc-700 transition-colors"
          >
            ›
          </button>
        </div>

        {/* Briefing */}
        <div ref={briefingRef} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="font-mono text-[11px] font-bold text-meter-400">
                SCENARIO {idx + 1} OF {list.length}
                {isSolvedId(currentScenario.id) && <span className="text-zinc-400"> · ✓ solved</span>}
              </span>
              <h2 className="text-2xl font-bold text-zinc-100 leading-tight text-balance">{currentScenario.title}</h2>
            </div>
            <button
              onClick={() => handleLoadScenario(currentScenario)}
              className="shrink-0 px-2.5 py-1 rounded border border-zinc-700 bg-zinc-850 hover:bg-zinc-800 text-zinc-300 font-mono text-[11px] font-bold transition-colors"
              title="Put the console back the way this scenario started"
            >
              RESET
            </button>
          </div>

          <p className="font-mono text-sm leading-relaxed text-zinc-200 max-w-3xl">{currentScenario.problem}</p>

          {currentScenario.note && <p className="font-mono text-[12px] leading-relaxed text-zinc-400 max-w-3xl">{currentScenario.note}</p>}

          {showHint ? (
            <p className="font-mono text-[13px] leading-relaxed text-zinc-300 border border-meter-500/40 bg-meter-500/10 rounded-lg px-3 py-2 max-w-3xl">
              <span className="font-bold text-meter-300">Hint: </span>
              {currentScenario.hint}
            </p>
          ) : (
            !solved && (
              <button
                onClick={() => setShowHint(true)}
                className="self-start px-3 py-1.5 rounded-lg border border-meter-600/70 text-meter-300 hover:bg-meter-500/10 font-mono text-xs font-bold transition-colors"
              >
                Show a hint
              </button>
            )
          )}

          {nudge && (
            <p className="font-mono text-[13px] text-orange-300 max-w-3xl">
              <span className="font-bold">Almost: </span>
              {nudge}
            </p>
          )}

          {solved && (
            <div className="flex flex-col gap-2.5 rounded-lg border border-meter-500/60 bg-meter-950/40 px-3 py-2.5">
              <p className="font-mono text-[13px] text-zinc-200 max-w-3xl">
                <span className="font-bold text-meter-300">✓ Solved. </span>
                {solved.feedback}
              </p>
              {nextScenario ? (
                <button
                  onClick={() => handleLoadScenario(nextScenario)}
                  className="self-start px-4 py-1.5 rounded-lg bg-meter-400 hover:bg-meter-300 text-zinc-950 font-mono font-extrabold text-xs transition-colors"
                >
                  NEXT SCENARIO →
                </button>
              ) : (
                <span className="font-mono text-xs font-bold text-meter-300">That's all {list.length}!</span>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className="min-w-0">
        {/* Narrow screens: slim pinned task bar once the card has scrolled away */}
        {!briefingVisible && (
          <div className="lg:hidden sticky top-0 z-30 -mx-4 px-4 py-2 bg-zinc-950/95 border-b border-zinc-800 backdrop-blur-sm">
            <button
              onClick={() => setBarOpen((o) => !o)}
              aria-expanded={barOpen}
              className="w-full text-left flex items-start gap-2"
            >
              <span className="flex-1 min-w-0">
                <span className="block font-mono text-[11px] font-bold text-meter-400">
                  SCENARIO {idx + 1}: {currentScenario.title.toUpperCase()}
                  {(solved || isSolvedId(currentScenario.id)) && <span className="text-zinc-400"> · ✓ SOLVED</span>}
                </span>
                <span className={`font-mono text-[12px] leading-snug text-zinc-300 ${barOpen ? 'block' : 'line-clamp-1'}`}>
                  {currentScenario.problem}
                </span>
                {barOpen && showHint && (
                  <span className="block mt-1 font-mono text-[12px] leading-snug text-zinc-400">
                    <span className="font-bold text-meter-300">Hint: </span>
                    {currentScenario.hint}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-zinc-400 pt-0.5">{barOpen ? 'less ▴' : 'more ▾'}</span>
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
};
