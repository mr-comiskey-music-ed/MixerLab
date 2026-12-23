import React from 'react';
import { useMeter } from '../utils/meterStore';
import { CompKnob, CompKnobProps } from './CompKnob';
import { MeterLadder, METER_SEGMENTS } from './MeterLadder';

// The console's moving lights, shared by the analog console, the digital console, and Learn.
// Each one listens for its own reading, so the knobs and faders around it don't redraw.

const steps = (level: number) => Math.round(level * METER_SEGMENTS) / METER_SEGMENTS;

/** The round light beside a channel's name: red while it clips. */
export const ClipDot: React.FC<{ channel: number }> = ({ channel }) => {
  const clipped = useMeter((m) => m.channels[channel].clipped);
  return (
    <div
      className={`w-2 h-2 rounded-full flex-shrink-0 ${
        clipped ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)] animate-ping' : 'bg-zinc-800'
      }`}
      title={clipped ? 'PEAK / CLIPPING' : 'Normal'}
    />
  );
};

/** The SIG and PEAK boxes beside GAIN. */
export const SigPeakLights: React.FC<{ channel: number }> = ({ channel }) => {
  const hasSignal = useMeter((m) => m.channels[channel].hasSignal);
  const clipped = useMeter((m) => m.channels[channel].clipped);
  const box = 'px-1 py-0.5 rounded text-[6.5px] font-mono font-bold border';
  const off = 'bg-zinc-900 text-zinc-600 border-zinc-800';
  return (
    <div className="flex flex-col gap-1 items-center justify-center">
      <div
        className={`${box} ${hasSignal ? 'bg-emerald-500 text-zinc-950 border-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.8)]' : off}`}
        title={hasSignal ? 'Signal Active (-24dB or higher)' : 'No Signal'}
      >
        SIG
      </div>
      <div
        className={`${box} ${clipped ? 'bg-red-600 text-white border-red-400 shadow-[0_0_8px_rgba(239,68,68,0.9)] animate-pulse' : off}`}
        title={clipped ? 'PEAK / CLIPPING DETECTED' : 'Peak Indicator (Normal)'}
      >
        PEAK
      </div>
    </div>
  );
};

/** The compressor knob with its live gain-reduction light. */
export const LiveCompKnob: React.FC<Omit<CompKnobProps, 'gainReductionDb'> & { channel: number }> = ({ channel, ...knob }) => {
  const gr = useMeter((m) => Math.round(m.channels[channel].compGr * 2) / 2);
  return <CompKnob {...knob} gainReductionDb={gr} />;
};

/** MASTER SECTION title row: PEAK, and SOLO while a channel is soloed. */
export const MasterHeader: React.FC = () => {
  const clipped = useMeter((m) => m.masterClipped);
  const solo = useMeter((m) => m.pflActive);
  return (
    <div className="flex items-center justify-between border-b border-zinc-800 pb-1">
      <span className="text-xs font-mono font-bold text-red-500 uppercase tracking-wider">MASTER SECTION</span>
      <div className="flex items-center gap-1.5">
        <div
          className={`px-1.5 py-1 rounded text-[8px] font-mono font-bold border ${
            clipped
              ? 'bg-red-600 text-white border-red-400 shadow-[0_0_12px_rgba(239,68,68,0.9)] animate-pulse'
              : 'bg-zinc-900 text-zinc-600 border-zinc-800'
          }`}
          title={clipped ? 'MASTER PEAK / CLIPPING DETECTED' : 'Master Peak (Normal)'}
        >
          PEAK
        </div>
        {solo && (
          <span className="text-[9px] font-mono font-bold bg-amber-500 text-zinc-950 px-1 py-0.5 rounded animate-pulse">SOLO</span>
        )}
      </div>
    </div>
  );
};

/** The main mix's left and right meters. */
export const StereoMeters: React.FC<{ height: number; width: number }> = ({ height, width }) => {
  const left = useMeter((m) => steps(m.masterL));
  const right = useMeter((m) => steps(m.masterR));
  const clipped = useMeter((m) => m.masterClipped);
  return (
    <>
      <span className="text-[9px] font-mono text-center text-zinc-400 font-bold">STEREO VU METERS (L / R)</span>
      <div className="flex justify-center gap-4">
        <MeterLadder level={left} clipped={clipped} height={height} width={width} showLabels />
        <MeterLadder level={right} clipped={clipped} height={height} width={width} />
      </div>
    </>
  );
};
