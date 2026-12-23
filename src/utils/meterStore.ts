import { useSyncExternalStore } from 'react';

/**
 * Live meter readings and the song position, kept outside React. The whole console used to redraw 60 times
 * a second to move a few lights, which took nearly all of a Chromebook's processor. Now only the light that
 * changed redraws: read a value with `useMeter`, and return something small (a number or true/false).
 */
export interface ChannelMeter {
  level: number;
  clipped: boolean;
  hasSignal: boolean;
  compGr: number;
}
export interface MeterLevels {
  channels: ChannelMeter[];
  masterL: number;
  masterR: number;
  masterClipped: boolean;
  pflActive: boolean;
}

const QUIET: MeterLevels = {
  channels: Array.from({ length: 6 }, () => ({ level: 0, clipped: false, hasSignal: false, compGr: 0 })),
  masterL: 0,
  masterR: 0,
  masterClipped: false,
  pflActive: false
};

let levels = QUIET;
let playTime = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** New readings (null = nothing is playing, so every light goes out). */
export function publishMeters(next: MeterLevels | null, time?: number) {
  const now = next ?? QUIET;
  if (now === levels && (time === undefined || time === playTime)) return;
  levels = now;
  if (time !== undefined) playTime = time;
  notify();
}
export const getPlayTime = () => playTime;
export const setPlayTime = (t: number) => publishMeters(levels, t);

export const useMeter = <T extends number | boolean>(pick: (m: MeterLevels) => T): T =>
  useSyncExternalStore(subscribe, () => pick(levels));
/** The song position in seconds, in steps of a tenth. */
export const usePlayTime = (): number => useSyncExternalStore(subscribe, () => Math.floor(playTime * 10) / 10);
