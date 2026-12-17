import React, { useEffect } from 'react';
import { ChannelSettings } from '../types/audio';

interface SignalFlowXRayProps {
  isOpen: boolean;
  onClose: () => void;
  channelId?: number;
  channelName?: string;
  /** When given, each stop on the path shows this channel's current setting. */
  channelSettings?: ChannelSettings;
}

interface Stop {
  label: string;
  /** Tailwind text/border colours, matching the console's own controls */
  text: string;
  border: string;
  main: string;
  sub: string;
  /** A send: a copy of the signal leaves here; the main path carries on */
  send?: boolean;
  /** Something on this stop could be why the channel is silent */
  warn?: boolean;
}

const db = (v: number) => (v <= -59 ? '-∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
const eqDb = (v: number) => (Math.abs(v) < 0.5 ? '0' : `${v > 0 ? '+' : ''}${Math.round(v)}`);
const pan = (v: number) => (Math.abs(v) < 0.05 ? 'C' : `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`);
const hz = (v: number) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);

/** The path through one channel, in the same order and words as Learn's Signal Flow step. */
function stops(ch?: ChannelSettings): Stop[] {
  const inputs = ch ? [ch.phantom48V && '+48V', ch.hiZ && 'Hi-Z', ch.phaseInvert && 'Ø INV'].filter(Boolean).join(' · ') : '';
  return [
    { label: 'INPUT', text: 'text-zinc-300', border: 'border-zinc-600', main: 'Mic or line', sub: inputs || 'cable in' },
    { label: 'GAIN', text: 'text-red-400', border: 'border-red-500/60', main: ch ? db(ch.gain) : 'Level in', sub: 'watch PEAK', warn: !!ch && ch.gain <= -59 },
    { label: 'LOW CUT', text: 'text-zinc-300', border: 'border-zinc-600', main: ch ? (ch.lowCut100Hz ? 'ON' : 'OFF') : 'On / off', sub: 'below 100 Hz' },
    { label: 'COMP', text: 'text-orange-400', border: 'border-orange-500/60', main: ch ? (ch.comp > 0 ? `${Math.round(ch.comp)}%` : 'OFF') : 'One knob', sub: 'evens out level' },
    {
      label: 'EQ',
      text: 'text-sky-400',
      border: 'border-sky-500/60',
      main: ch ? `${eqDb(ch.eqHigh)} / ${eqDb(ch.eqMid)} / ${eqDb(ch.eqLow)}` : 'HIGH MID LOW',
      sub: ch ? `MID at ${hz(ch.eqMidFreq)} Hz` : 'shapes tone'
    },
    { label: 'AUX SEND', text: 'text-emerald-400', border: 'border-emerald-500/60', main: ch ? db(ch.aux1Pre) : 'Pre-fader', sub: 'to monitors', send: true },
    { label: 'MUTE', text: 'text-zinc-300', border: 'border-zinc-600', main: ch ? (ch.mute ? 'MUTED' : 'off') : 'On / off', sub: 'silences channel', warn: !!ch?.mute },
    { label: 'PAN', text: 'text-yellow-400', border: 'border-yellow-500/60', main: ch ? pan(ch.pan) : 'L — R', sub: 'left to right' },
    { label: 'FADER', text: 'text-zinc-100', border: 'border-zinc-400', main: ch ? db(ch.faderLevel) : 'Level', sub: '0 dB is home', warn: !!ch && ch.faderLevel <= -59 },
    { label: 'FX SEND', text: 'text-purple-400', border: 'border-purple-500/60', main: ch ? db(ch.fxPost) : 'Post-fader', sub: 'to the effect', send: true },
    { label: 'MAIN MIX', text: 'text-meter-400', border: 'border-meter-500/70', main: 'All channels', sub: 'to speakers' }
  ];
}

export const SignalFlowXRay: React.FC<SignalFlowXRayProps> = ({
  isOpen,
  onClose,
  channelId = 1,
  channelName = 'Drums',
  channelSettings
}) => {
  // Close on ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  const path = stops(channelSettings);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Signal flow for channel ${channelId}`}
        className="bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl max-w-5xl w-full p-4 sm:p-6 relative flex flex-col gap-4 text-zinc-200 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-3">
          <div>
            <span className="font-mono text-[11px] font-bold text-meter-400">SIGNAL FLOW</span>
            <h2 className="font-display text-2xl font-bold leading-tight text-zinc-100">
              Channel {channelId}: {channelName}
            </h2>
            <p className="font-mono text-xs text-zinc-400 mt-1">
              The path sound takes through this channel, left to right{channelSettings ? ', with its settings right now' : ''}.
            </p>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 w-8 h-8 flex items-center justify-center bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-sm font-mono font-bold transition-colors"
            title="Close (Esc)"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* The path: equal boxes that wrap on small screens instead of scrolling sideways */}
        <ol className="flex flex-wrap items-center gap-y-3 font-mono">
          {path.map((s, i) => (
            <li key={s.label} className="flex items-center">
              <div
                className={`w-[6.75rem] h-[4.75rem] flex flex-col items-center justify-center gap-0.5 rounded-lg border px-1 text-center ${
                  s.send ? `border-dashed ${s.border} bg-zinc-950` : `${s.border} bg-zinc-950/80`
                } ${s.warn ? 'ring-2 ring-amber-400/70' : ''}`}
              >
                <span className={`text-[10px] font-bold tracking-wide ${s.text}`}>{s.label}</span>
                <span className={`text-[13px] font-bold leading-tight ${s.warn ? 'text-amber-300' : 'text-zinc-100'}`}>{s.main}</span>
                <span className="text-[10px] leading-tight text-zinc-400">{s.sub}</span>
              </div>
              {i < path.length - 1 && (
                <span aria-hidden className="w-4 text-center text-zinc-500">
                  {path[i + 1].send || s.send ? '⤳' : '→'}
                </span>
              )}
            </li>
          ))}
        </ol>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs leading-relaxed">
          <div className="rounded-lg border border-dashed border-emerald-500/50 bg-emerald-950/15 p-3">
            <span className="font-bold text-emerald-300">AUX SEND (MON): before the fader</span>
            <p className="text-zinc-300 mt-1">
              A copy for the stage monitors. Moving the channel fader doesn't change what the musician hears.
            </p>
          </div>
          <div className="rounded-lg border border-dashed border-purple-500/50 bg-purple-950/15 p-3">
            <span className="font-bold text-purple-300">FX SEND: after the fader</span>
            <p className="text-zinc-300 mt-1">
              A copy for the built-in effect. Pull the fader down and the reverb or delay goes down with it.
            </p>
          </div>
        </div>

        <p className="font-mono text-xs text-zinc-400">
          <span className="font-bold text-zinc-300">No sound? </span>
          Work down the path: cable, GAIN and +48V, MUTE and SOLO, channel fader, MAIN MIX fader.
          {channelSettings && ' Anything that could be silencing this channel is outlined in amber.'}
        </p>
      </div>
    </div>
  );
};
