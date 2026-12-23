import React from 'react';

interface MeterLadderProps {
  level: number; // 0.0 to 1.0
  clipped: boolean;
  height?: number;
  width?: number;
  showLabels?: boolean;
}

/** LED segments in the ladder (LiveMeters rounds levels to this, so it redraws only when a light changes). */
export const METER_SEGMENTS = 12;
const LABELS = ['+6', '+3', '0', '-3', '-6', '-12', '-18', '-24', '-30', '-40'];

/** A stereo-bus LED meter: green, then amber, then red, with a clip light on top. */
export const MeterLadder: React.FC<MeterLadderProps> = ({ level, clipped, height = 130, width = 10, showLabels = false }) => {
  const activeSegments = Math.min(METER_SEGMENTS, Math.max(0, Math.round(level * METER_SEGMENTS)));

  return (
    <div className="flex items-center gap-1 select-none">
      {showLabels && (
        <div className="flex flex-col justify-between text-[8px] font-mono text-zinc-500 text-right pr-0.5" style={{ height }}>
          {LABELS.map((l) => (
            <span key={l} className="leading-none">{l}</span>
          ))}
        </div>
      )}

      <div
        className="flex flex-col justify-between bg-zinc-950 p-[2px] rounded border border-zinc-800 shadow-inner"
        style={{ height, width }}
      >
        {/* Clip LED at the top */}
        <div
          className={`w-full h-2 rounded-xs ${
            clipped ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)] animate-pulse' : 'bg-zinc-850'
          }`}
          title="Clip Indicator (1.5s Hold)"
        />

        {/* Segments from top (loud) to bottom (quiet) */}
        {Array.from({ length: METER_SEGMENTS }, (_, i) => {
          const segIndex = METER_SEGMENTS - 1 - i; // 0 is the bottom
          const color =
            segIndex >= METER_SEGMENTS - 2
              ? 'bg-rose-500 shadow-[0_0_5px_rgba(244,63,94,0.9)]'
              : segIndex >= METER_SEGMENTS - 4
              ? 'bg-amber-400 shadow-[0_0_4px_rgba(251,191,36,0.8)]'
              : 'bg-emerald-500 shadow-[0_0_4px_rgba(16,185,129,0.7)]';
          return <div key={i} className={`w-full h-1 rounded-xs ${segIndex < activeSegments ? color : 'bg-zinc-900 opacity-60'}`} />;
        })}
      </div>
    </div>
  );
};
