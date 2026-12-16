import React from 'react';

/**
 * Assignment checklist (only when a student opened an assignment link). One checkbox chip per assigned part, in
 * order, ticked when done; the next one is highlighted, and a "Next" button takes the student straight there.
 * Many students didn't know where to go next or thought they were done before they were.
 */
export interface AssignmentStep {
  id: string;
  short: string;    // chip label, e.g. "Tone ID"
  label: string;    // used in "Next: …" and the grade report list
  done: boolean;
  count?: string;   // e.g. "2/6" while partly done
  here: boolean;    // the student is on this step right now
  go: () => void;
}

/** Each part keeps the colour of the tab it lives on, so a chip looks the same whichever tab is open. */
const stepAccent = (id: string) =>
  id === 'learn' ? 'green' : id.startsWith('freq') ? 'orange' : id === 'turnin' ? 'red' : 'yellow';

/** The first step not done yet (the last step, Turn In, once everything else is done). */
export const nextStepOf = (steps: AssignmentStep[]) => steps.find((s) => !s.done) ?? null;

export const AssignmentBar: React.FC<{ title: string; steps: AssignmentStep[] }> = ({ title, steps }) => {
  const next = nextStepOf(steps);
  const work = steps.slice(0, -1); // everything except Turn In
  const doneN = work.filter((s) => s.done).length;
  const here = steps.find((s) => s.here);
  // The step on screen is finished and there's somewhere else to be: make the Next button hard to miss
  const nudge = !!next && !next.here && (!here || here.done);
  return (
    <div className="w-full border-b border-zinc-800 bg-zinc-950/80 px-4 py-2">
      <div className="max-w-6xl mx-auto flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-[11px] font-mono text-zinc-400 shrink-0">
          ASSIGNMENT: <strong className="text-zinc-100">{title}</strong>
        </span>
        {/* Phones: just "Step 2 of 5" */}
        <span className="sm:hidden text-[11px] font-mono font-bold text-zinc-300">
          {doneN === work.length ? '✓ All done' : `Step ${doneN + 1} of ${work.length}${next && next.id !== 'turnin' ? `: ${next.short}` : ''}`}
        </span>
        <div className="hidden sm:flex flex-wrap items-center gap-1">
          {steps.map((s, i) => {
            const isNext = next?.id === s.id;
            return (
              <React.Fragment key={s.id}>
                {i > 0 && <span className="text-zinc-600 text-xs">›</span>}
                <button
                  data-accent={stepAccent(s.id)}
                  onClick={s.go}
                  title={s.done ? `Done: ${s.label}` : `Go to ${s.label}`}
                  className={`flex items-center gap-1.5 rounded-md border py-0.5 pl-1.5 pr-2 text-[12px] font-mono font-bold leading-tight transition-colors ${
                    s.done
                      ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300'
                      : isNext
                        ? 'border-meter-400 bg-meter-500/20 text-meter-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  } ${s.here ? 'ring-1 ring-zinc-300/60' : ''}`}
                >
                  <span
                    aria-hidden
                    className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[3px] border text-[10px] leading-none ${
                      s.done ? 'border-emerald-500 bg-emerald-600 text-white' : isNext ? 'border-meter-300 bg-zinc-900' : 'border-zinc-500 bg-zinc-900'
                    }`}
                  >
                    {s.done ? '✓' : ''}
                  </span>
                  {s.short}
                  {!s.done && s.count && <span className="font-normal opacity-70">{s.count}</span>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        {next && !next.here && (
          <button
            data-accent={stepAccent(next.id)}
            onClick={next.go}
            className={`ml-auto shrink-0 px-3 py-1 rounded-md bg-meter-500 hover:bg-meter-400 text-zinc-950 text-xs font-bold ${nudge ? 'animate-pulse' : ''}`}
          >
            {next.id === 'turnin' ? 'All done: get your code ›' : `Next: ${next.label} ›`}
          </button>
        )}
      </div>
    </div>
  );
};

/** Grade Report: what's left before the code is complete, with a button to each, or a clear "turn it in" note. */
export const ReportSteps: React.FC<{ steps: AssignmentStep[] }> = ({ steps }) => {
  const left = steps.filter((s) => s.id !== 'turnin' && !s.done);
  if (!left.length)
    return (
      <div className="rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200">
        <strong className="block text-emerald-300">✓ Every part of this assignment is done.</strong>
        Type your name, generate your code, and paste it into Google Classroom to turn it in.
      </div>
    );
  return (
    <div data-accent="yellow" className="rounded-lg border-2 border-meter-600/70 bg-meter-950/30 px-4 py-3 text-sm text-zinc-200 flex flex-col gap-2">
      <div>
        <strong className="block text-meter-300 text-base">Not finished yet!</strong>
        <span className="text-xs text-zinc-400">Your code only has what you've finished. Do these first, then come back here for your code:</span>
      </div>
      {left.map((s) => (
        <button
          key={s.id}
          onClick={s.go}
          className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-meter-400 text-left font-bold"
        >
          <span>
            {s.label}
            {s.count && <span className="ml-2 text-xs font-mono font-normal text-zinc-400">{s.count} done</span>}
          </span>
          <span className="text-meter-300">Go ›</span>
        </button>
      ))}
    </div>
  );
};
