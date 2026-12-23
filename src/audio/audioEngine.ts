import { ChannelSettings, MasterSettings } from '../types/audio';
import type { MeterLevels } from '../utils/meterStore';
import { BUILTIN_SONGS, DEFAULT_SONG_ID } from './songs';
import { GEQ_10, GEQ_31, GEQ_10_Q, GEQ_31_Q } from './eqBands';
import { CONSOLE_LOW_HZ, CONSOLE_HIGH_HZ } from './eqCorners';

export interface ChannelNodes {
  preampGain: GainNode;
  saturator: WaveShaperNode;
  hizFilter: BiquadFilterNode;
  phantomGain: GainNode;
  lowCut: BiquadFilterNode;
  lowCut2: BiquadFilterNode;
  phaseGain: GainNode;
  compressor: DynamicsCompressorNode;
  compMakeup: GainNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  preFadeTap: GainNode;
  aux1Send: GainNode;
  muteGain: GainNode;
  soloGain: GainNode;
  testTrim: GainNode;
  panner: StereoPannerNode;
  channelFader: GainNode;
  postFadeTap: GainNode;
  fxSend: GainNode;
  postFaderOut: GainNode;
  analyser: AnalyserNode;
  rtaAnalyser: AnalyserNode;
  peakAnalyser: AnalyserNode;
  sourceNode: AudioBufferSourceNode | null;
}

/**
 * One-knob compressor curve. A single 0-100 knob sets threshold and ratio
 * together, the way compact mixers do it. Turning the
 * knob up lowers the THRESHOLD and raises the RATIO, so more of the signal gets
 * squashed, and harder. Like real hardware, the threshold is fixed, so a quiet
 * channel (low GAIN) needs more knob before the light comes on.
 */
const BUILT_IN_MAKEUP_DB = [0, 0.47, 2.45, 5.03, 7.85, 10.77, 13.74, 16.75, 19.76, 22.79, 25.82];

export function compCurve(amount: number) {
  const a = Math.max(0, Math.min(100, amount)) / 100;
  const threshold = -50 * a;                 // 0 dB (off) down to -50 dB
  const ratio = 1 + 9 * Math.pow(a, 1.2);    // 1:1 (off) up to 10:1
  const knee = 6;
  const attack = 0.025 - 0.02 * a;           // 25 ms gentle -> 5 ms grabby
  const release = 0.2 - 0.08 * a;            // 200 ms -> 120 ms
  // The Web Audio compressor secretly adds its own fixed make-up gain. We cancel
  // it so the knob alone never makes a channel louder (see AUTO_MAKEUP_FRACTION).
  // Values measured in Chrome for this curve at 0, 10, 20 ... 100 on the knob.
  const pos = a * 10;
  const i = Math.min(9, Math.floor(pos));
  const builtInMakeupDb = BUILT_IN_MAKEUP_DB[i] + (BUILT_IN_MAKEUP_DB[i + 1] - BUILT_IN_MAKEUP_DB[i]) * (pos - i);
  return { threshold, ratio, knee, attack, release, builtInMakeupDb };
}

/**
 * Automatic make-up gain: gives back the level the compressor takes
 * away (based on the recent average gain reduction), so turning COMP up makes
 * a part more even and controlled rather than just quieter.
 */
export const AUTO_MAKEUP_FRACTION = 1.0;

/** Gain reduction (dB, positive number) -> indicator light color. */
export type CompLightLevel = 'off' | 'green' | 'yellow' | 'red';
/** Reverb length multiplier for the decay knob: 0 -> 0.42x, 50 -> 1x (original), 100 -> 2.4x. */
export const reverbDecayScale = (percent: number) => Math.pow(2, ((percent - 50) / 50) * 1.25);
export const PLATE_BASE_SECONDS = 2.0;
export const HALL_BASE_SECONDS = 3.4;

export function compLightLevel(grDb: number): CompLightLevel {
  if (grDb < 1) return 'off';
  if (grDb < 6) return 'green';
  if (grDb < 15) return 'yellow';
  return 'red';
}

export class AudioEngine {
  public ctx: AudioContext | null = null;
  public channels: ChannelNodes[] = [];
  public channelSettings: ChannelSettings[] = [];
  public currentSongId: string = DEFAULT_SONG_ID;
  public stemBuffers: AudioBuffer[] = [];
  public isPlaying: boolean = false;
  public isLooping: boolean = true;
  public startTime: number = 0;
  public pauseOffset: number = 0;
  public loopDuration: number = 8.0;
  public onDurationChange?: (duration: number) => void;
  private cachedSongBuffers: Map<string, AudioBuffer[]> = new Map();
  private pendingSongLoads: Map<string, Promise<AudioBuffer[]>> = new Map();

  // Master nodes
  public masterFader: GainNode | null = null;
  public masterAnalyserL: AnalyserNode | null = null;
  public masterAnalyserR: AnalyserNode | null = null;
  public masterSplitter: ChannelSplitterNode | null = null;
  public aux1MasterGain: GainNode | null = null;
  public phonesGain: GainNode | null = null;

  // Graphic EQ on the main mix: OFF / 10-band / 31-band paths, only one open at a time
  private geq10Filters: BiquadFilterNode[] = [];
  private geq31Filters: BiquadFilterNode[] = [];
  private geqIn: GainNode | null = null;
  private geqMode: 'off' | '10' | '31' = 'off';
  private geqOffGain: GainNode | null = null;
  private geq10Gain: GainNode | null = null;
  private geq31Gain: GainNode | null = null;

  // DSP FX Multi-Processor
  public fxBusGain: GainNode | null = null;
  public fxReturnGain: GainNode | null = null;
  public fxMuteGain: GainNode | null = null;
  public currentFxType: 'plate' | 'hall' | 'delay' | 'chorus' = 'plate';

  // Plate Reverb nodes
  public plateSendGain: GainNode | null = null;
  public plateConvolver: ConvolverNode | null = null;
  public plateFilter: BiquadFilterNode | null = null;

  // Hall Reverb nodes
  public hallSendGain: GainNode | null = null;
  public hallConvolver: ConvolverNode | null = null;
  public hallFilter: BiquadFilterNode | null = null;

  // Delay nodes
  public delaySendGain: GainNode | null = null;
  public fxDelayNode: DelayNode | null = null;
  public fxFeedbackGain: GainNode | null = null;
  public fxFilterNode: BiquadFilterNode | null = null;
  public currentDelayTime: number = 0.375; // 375ms (160 BPM / dotted eighth at 120)
  private tapHistory: number[] = [];

  // Chorus nodes
  public chorusSendGain: GainNode | null = null;
  public chorusDelayNode: DelayNode | null = null;
  public chorusLfo: OscillatorNode | null = null;
  public chorusLfoGain: GainNode | null = null;
  public chorusFilterNode: BiquadFilterNode | null = null;
  public chorusDelayNodeR: DelayNode | null = null;
  public chorusLfoGainR: GainNode | null = null;
  public chorusFilterNodeR: BiquadFilterNode | null = null;
  public currentChorusIntensity: number = 50; // 0 to 100%
  public currentReverbDecay: number = 50;     // 0 to 100%, 50 = original reverb length
  private reverbRebuildTimer: ReturnType<typeof setTimeout> | null = null;

  // Feedback simulator nodes
  public feedbackGain: GainNode | null = null;
  public feedbackFilter: BiquadFilterNode | null = null;

  // Scenario simulation: the channel with a condenser mic (silent without +48V), if any
  public condenserChannelId: number | null = null;

  public setCondenserChannel(id: number | null) {
    this.condenserChannelId = id;
    this.channelSettings.forEach((cs, i) => cs && this.applyPhantom(i, cs));
  }

  private applyPhantom(index: number, s: ChannelSettings) {
    const ch = this.channels[index];
    if (!ch || !this.ctx) return;
    let level = this.condenserChannelId === s.id && !s.phantom48V ? 0.0001 : 1.0;
    // Feedback scenario: the over-boosted vocal is trimmed down so the problem isn't a jolt
    if (this.feedbackTrim && this.feedbackTrim.id === s.id) level *= this.feedbackTrim.linear;
    ch.phantomGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.02);
  }

  // Scenario simulation: acoustic feedback, a ringing tone at the given frequency
  private screech: { osc: OscillatorNode; lfo: OscillatorNode } | null = null;
  private feedbackTrim: { id: number; linear: number } | null = null;

  /** Ring level (linear, into the main fader) and how long it takes to swell in from silence. */
  private static readonly SCREECH_LEVEL = 0.035;
  private static readonly SCREECH_FADE_IN_SEC = 3;

  /** The ring is only heard while the song plays. It fades in over 3 seconds so it never jumps out at the student. */
  private refreshScreech() {
    if (!this.ctx || !this.feedbackGain || !this.screech) return;
    const g = this.feedbackGain.gain;
    const now = this.ctx.currentTime;
    const target = AudioEngine.SCREECH_LEVEL;
    g.cancelScheduledValues(now);
    if (this.isPlaying) {
      const current = Math.min(g.value, target);
      g.setValueAtTime(current, now);
      // Only the remaining part of the swell, so repeated knob moves don't restart it
      g.linearRampToValueAtTime(target, now + AudioEngine.SCREECH_FADE_IN_SEC * (1 - current / target));
    } else {
      g.setTargetAtTime(0, now, 0.03);
    }
  }

  public setFeedbackScreech(on: boolean, freq = 2500, trimChannelId?: number, trimDb = 0) {
    if (!this.ctx || !this.feedbackGain) return;
    const t = this.ctx.currentTime;
    const trim = on && trimChannelId !== undefined && trimDb !== 0 ? { id: trimChannelId, linear: Math.pow(10, trimDb / 20) } : null;
    if (this.feedbackTrim?.id !== trim?.id || this.feedbackTrim?.linear !== trim?.linear) {
      this.feedbackTrim = trim;
      this.channelSettings.forEach((cs, i) => cs && this.applyPhantom(i, cs));
    }
    if (on) {
      if (!this.screech) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        const lfo = this.ctx.createOscillator(); // slight wobble, like a real feedback ring
        lfo.frequency.value = 5.5;
        const lfoDepth = this.ctx.createGain();
        lfoDepth.gain.value = freq * 0.004;
        lfo.connect(lfoDepth).connect(osc.frequency);
        osc.connect(this.feedbackGain);
        osc.start();
        lfo.start();
        this.screech = { osc, lfo };
      }
      this.screech.osc.frequency.setTargetAtTime(freq, t, 0.05);
      this.refreshScreech();
    } else {
      this.feedbackGain.gain.cancelScheduledValues(t);
      this.feedbackGain.gain.setTargetAtTime(0, t, 0.05);
      if (this.screech) {
        const { osc, lfo } = this.screech;
        this.screech = null;
        setTimeout(() => { try { osc.stop(); lfo.stop(); } catch { /* already stopped */ } }, 300);
      }
    }
  }

  // Isolated channel playback for Learn section (plays only specified channel e.g. Channel 1)
  public isolatedChannel: number | null = null;

  public setIsolatedChannel(channel: number | null) {
    this.isolatedChannel = channel;
    this.updateSoloState();
  }

  // Clip state trackers (1.5 second hold)
  public channelClipTimes: number[] = [0, 0, 0, 0, 0, 0];
  // Smoothed compressor gain reduction per channel (dB, positive) for the indicator lights
  private compGrSmoothed: number[] = [0, 0, 0, 0, 0, 0];
  // Slow running average of gain reduction per channel (drives auto make-up gain)
  private compGrAverage: number[] = [0, 0, 0, 0, 0, 0];
  public masterClipTime: number = 0;

  constructor() {
    // Lazy initialized on first user gesture
  }

  public init() {
    if (this.ctx) return;
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    // 'balanced': slightly bigger audio chunks than the default, so a busy Chromebook is less likely to crackle
    this.ctx = new AudioContextClass({ latencyHint: 'balanced' });

    this.setupMasterNodes();
    this.setupFeedbackSimulator();
    this.setupChannels();
  }

  /** Load the current song if it isn't here or on its way. Called by the tabs that need one (the EQ Wizard has its own clips). */
  public ensureSong() {
    if (!this.cachedSongBuffers.has(this.currentSongId) && !this.pendingSongLoads.has(this.currentSongId)) {
      this.loadSong(this.currentSongId, true);
    }
  }

  // ---------- Resting ----------
  // The sound engine keeps computing silence (and draining the battery) while nothing plays, so it is
  // paused after a while and woken by the next sound.
  private restTimer: ReturnType<typeof setTimeout> | null = null;
  /** Other players sharing this engine (the EQ Wizard) say when they start and stop. */
  public otherPlaying = false;

  public wake() {
    if (this.restTimer) clearTimeout(this.restTimer);
    this.restTimer = null;
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  }

  /** Nothing is playing now: rest once the reverb and echo tails are long gone. */
  public restSoon() {
    if (this.restTimer) clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => {
      this.restTimer = null;
      if (!this.isPlaying && !this.otherPlaying && this.ctx?.state === 'running') this.ctx.suspend();
    }, 20000);
  }

  private setupMasterNodes() {
    if (!this.ctx) return;

    // Master Bus
    this.masterFader = this.ctx.createGain();
    this.masterFader.gain.value = 1.0; // 0 dB

    this.masterSplitter = this.ctx.createChannelSplitter(2);
    this.masterAnalyserL = this.ctx.createAnalyser();
    this.masterAnalyserR = this.ctx.createAnalyser();
    this.masterAnalyserL.fftSize = 128;
    this.masterAnalyserL.smoothingTimeConstant = 0.0;
    this.masterAnalyserR.fftSize = 128;
    this.masterAnalyserR.smoothingTimeConstant = 0.0;

    // Main mix -> graphic EQ (off / 10 / 31 band) -> meters & speakers
    const geqIn = this.ctx.createGain();
    const geqOut = this.ctx.createGain();
    this.masterFader.connect(geqIn);
    this.geqIn = geqIn;
    const buildChain = (freqs: number[], q: number) => {
      const filters = freqs.map((f) => {
        const bf = this.ctx!.createBiquadFilter();
        bf.type = 'peaking';
        bf.frequency.value = f;
        bf.Q.value = q;
        bf.gain.value = 0;
        return bf;
      });
      filters.reduce((prev, f) => { prev.connect(f); return f; });
      return filters; // joined to the mix only while that EQ is on (see setGeqMode)
    };
    this.geq10Filters = buildChain(GEQ_10, GEQ_10_Q);
    this.geq31Filters = buildChain(GEQ_31, GEQ_31_Q);
    this.geqOffGain = this.ctx.createGain();
    this.geq10Gain = this.ctx.createGain();
    this.geq31Gain = this.ctx.createGain();
    this.geqOffGain.gain.value = 1;
    this.geq10Gain.gain.value = 0;
    this.geq31Gain.gain.value = 0;
    geqIn.connect(this.geqOffGain);
    this.geq10Filters[this.geq10Filters.length - 1].connect(this.geq10Gain);
    this.geq31Filters[this.geq31Filters.length - 1].connect(this.geq31Gain);
    [this.geqOffGain, this.geq10Gain, this.geq31Gain].forEach((g) => g.connect(geqOut));

    geqOut.connect(this.masterSplitter);
    this.masterSplitter.connect(this.masterAnalyserL, 0);
    this.masterSplitter.connect(this.masterAnalyserR, 1);

    // Phones / Control Room
    this.phonesGain = this.ctx.createGain();
    this.phonesGain.gain.value = 0.8;
    geqOut.connect(this.phonesGain);
    this.phonesGain.connect(this.ctx.destination);

    // Aux 1 Master Bus
    this.aux1MasterGain = this.ctx.createGain();
    this.aux1MasterGain.gain.value = 1.0;

    // FX Master Return & Mute
    this.fxBusGain = this.ctx.createGain();
    this.fxReturnGain = this.ctx.createGain();
    this.fxReturnGain.gain.value = 0.7;
    this.fxMuteGain = this.ctx.createGain();
    this.fxMuteGain.gain.value = 1.0;
    this.fxReturnGain.connect(this.fxMuteGain);
    this.fxMuteGain.connect(this.masterFader);

    // 1. Plate Reverb Engine (Authentic Shimmering Steel Plate Diffusion)
    this.plateSendGain = this.ctx.createGain();
    this.plateSendGain.gain.value = 1.0;
    this.plateConvolver = this.ctx.createConvolver();
    this.plateConvolver.buffer = this.createPlateImpulseResponse(this.ctx);
    this.plateFilter = this.ctx.createBiquadFilter();
    this.plateFilter.type = 'highpass';
    this.plateFilter.frequency.value = 180;

    this.fxBusGain.connect(this.plateSendGain);
    this.plateSendGain.connect(this.plateFilter);
    this.plateFilter.connect(this.plateConvolver);
    this.plateConvolver.connect(this.fxReturnGain);

    // 2. Hall Reverb Engine (Spacious Concert Hall with Air Absorption Damping)
    this.hallSendGain = this.ctx.createGain();
    this.hallSendGain.gain.value = 0.0;
    this.hallConvolver = this.ctx.createConvolver();
    this.hallConvolver.buffer = this.createHallImpulseResponse(this.ctx);
    this.hallFilter = this.ctx.createBiquadFilter();
    this.hallFilter.type = 'lowpass';
    this.hallFilter.frequency.value = 4500;

    this.fxBusGain.connect(this.hallSendGain);
    this.hallSendGain.connect(this.hallFilter);
    this.hallFilter.connect(this.hallConvolver);
    this.hallConvolver.connect(this.fxReturnGain);

    // 3. Dedicated Warm Analog Delay Engine (Responsive Tap Tempo)
    this.delaySendGain = this.ctx.createGain();
    this.delaySendGain.gain.value = 0.0;
    this.fxDelayNode = this.ctx.createDelay(2.5);
    this.fxDelayNode.delayTime.value = this.currentDelayTime;
    this.fxFeedbackGain = this.ctx.createGain();
    this.fxFeedbackGain.gain.value = 0.44;
    this.fxFilterNode = this.ctx.createBiquadFilter();
    this.fxFilterNode.type = 'lowpass';
    this.fxFilterNode.frequency.value = 4200;
    const delayHp = this.ctx.createBiquadFilter();
    delayHp.type = 'highpass';
    delayHp.frequency.value = 130;

    this.fxBusGain.connect(this.delaySendGain);
    this.delaySendGain.connect(this.fxDelayNode);
    this.fxDelayNode.connect(this.fxFilterNode);
    this.fxFilterNode.connect(delayHp);
    delayHp.connect(this.fxFeedbackGain);
    this.fxFeedbackGain.connect(this.fxDelayNode);
    delayHp.connect(this.fxReturnGain);

    // 4. Juno-style stereo chorus: two short delay lines swept by ONE slow triangle LFO in opposite
    //    directions (no feedback), darkened a little like the bucket-brigade chips in the Juno-60.
    //    The result is a wide, thick doubling, not a pitchy wobble or a flanger sweep.
    this.chorusSendGain = this.ctx.createGain();
    this.chorusSendGain.gain.value = 0.0;
    this.chorusDelayNode = this.ctx.createDelay(0.05);
    this.chorusDelayNodeR = this.ctx.createDelay(0.05);
    this.chorusDelayNode.delayTime.value = 0.0036;
    this.chorusDelayNodeR.delayTime.value = 0.0036;
    this.chorusLfo = this.ctx.createOscillator();
    this.chorusLfo.type = 'triangle';
    this.chorusLfo.frequency.value = 0.6;
    this.chorusLfoGain = this.ctx.createGain();
    this.chorusLfoGainR = this.ctx.createGain();
    this.chorusLfoGain.gain.value = 0.001;
    this.chorusLfoGainR.gain.value = -0.001; // opposite direction on the right
    this.chorusLfo.connect(this.chorusLfoGain);
    this.chorusLfo.connect(this.chorusLfoGainR);
    this.chorusLfoGain.connect(this.chorusDelayNode.delayTime);
    this.chorusLfoGainR.connect(this.chorusDelayNodeR.delayTime);
    this.chorusLfo.start();

    this.chorusFilterNode = this.ctx.createBiquadFilter();
    this.chorusFilterNode.type = 'lowpass';
    this.chorusFilterNode.frequency.value = 7000;
    this.chorusFilterNodeR = this.ctx.createBiquadFilter();
    this.chorusFilterNodeR.type = 'lowpass';
    this.chorusFilterNodeR.frequency.value = 7000;
    const chorusMerge = this.ctx.createChannelMerger(2);

    this.fxBusGain.connect(this.chorusSendGain);
    this.chorusSendGain.connect(this.chorusDelayNode);
    this.chorusSendGain.connect(this.chorusDelayNodeR);
    this.chorusDelayNode.connect(this.chorusFilterNode);
    this.chorusDelayNodeR.connect(this.chorusFilterNodeR);
    this.chorusFilterNode.connect(chorusMerge, 0, 0);
    this.chorusFilterNodeR.connect(chorusMerge, 0, 1);
    chorusMerge.connect(this.fxReturnGain);
  }

  private setupFeedbackSimulator() {
    if (!this.ctx) return;
    // Acoustic Feedback Resonator Node (screech at 3.15 kHz)
    this.feedbackFilter = this.ctx.createBiquadFilter();
    this.feedbackFilter.type = 'peaking';
    this.feedbackFilter.frequency.value = 3150;
    this.feedbackFilter.Q.value = 18;
    this.feedbackFilter.gain.value = 24;

    this.feedbackGain = this.ctx.createGain();
    this.feedbackGain.gain.value = 0.0; // Muted by default

    // Connect feedback to master bus
    this.feedbackFilter.connect(this.feedbackGain);
    if (this.masterFader) {
      this.feedbackGain.connect(this.masterFader);
    }
  }

  private makeDistortionCurve(amount: number = 10): Float32Array<ArrayBuffer> {
    const n_samples = 257; // odd, so silence in is exactly silence out (an even count left a tiny constant offset on every channel)
    const buffer = new ArrayBuffer(n_samples * 4);
    const curve = new Float32Array(buffer);
    const deg = Math.PI / 180;
    const maxVal = ((3 + amount) * 20 * deg) / (Math.PI + amount);
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / (n_samples - 1) - 1;
      // Soft saturation curve with hard clipping at high overdrive, normalized
      const raw = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
      curve[i] = raw / maxVal;
    }
    return curve;
  }

  private setupChannels() {
    if (!this.ctx) return;
    this.channels = [];

    const distortionCurve = this.makeDistortionCurve(10);

    for (let i = 0; i < 6; i++) {
      // Preamp Gain (-20dB to +40dB)
      const preampGain = this.ctx.createGain();
      preampGain.gain.value = 1.0;

      // Saturator WaveShaper
      const saturator = this.ctx.createWaveShaper();
      saturator.curve = distortionCurve;
      saturator.oversample = '2x';

      // 48V Phantom Power (silences a scenario's condenser mic until +48V is on)
      const phantomGain = this.ctx.createGain();
      phantomGain.gain.value = 1.0;

      // Hi-Z filter (Ch 1-2 instrument impedance simulation)
      const hizFilter = this.ctx.createBiquadFilter();
      hizFilter.type = 'lowpass';
      hizFilter.frequency.value = 20000; // default fully open

      // 100Hz Low Cut (Highpass with cascaded 2-stage filter for true console steep roll-off)
      const lowCut = this.ctx.createBiquadFilter();
      lowCut.type = 'highpass';
      lowCut.frequency.value = 10; // bypassed initially
      lowCut.Q.value = 0.707;

      const lowCut2 = this.ctx.createBiquadFilter();
      lowCut2.type = 'highpass';
      lowCut2.frequency.value = 10;
      lowCut2.Q.value = 0.707;

      // Phase Inverter (Ø)
      const phaseGain = this.ctx.createGain();
      phaseGain.gain.value = 1.0;

      // One-knob compressor (sits after the preamp/low cut, before the EQ)
      const compressor = this.ctx.createDynamicsCompressor();
      const offCurve = compCurve(0);
      compressor.threshold.value = offCurve.threshold;
      compressor.ratio.value = offCurve.ratio;
      compressor.knee.value = offCurve.knee;
      compressor.attack.value = offCurve.attack;
      compressor.release.value = offCurve.release;
      const compMakeup = this.ctx.createGain();
      compMakeup.gain.value = 1.0;

      // 3-Band EQ: Low and High operate as gentle shelving filters with fixed Q ~ 0.7
      const eqLow = this.ctx.createBiquadFilter();
      eqLow.type = 'lowshelf';
      eqLow.frequency.value = CONSOLE_LOW_HZ;
      eqLow.Q.value = 0.7;
      eqLow.gain.value = 0;

      const eqMid = this.ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = 2500;
      eqMid.Q.value = 1.4;
      eqMid.gain.value = 0;

      const eqHigh = this.ctx.createBiquadFilter();
      eqHigh.type = 'highshelf';
      eqHigh.frequency.value = CONSOLE_HIGH_HZ;
      eqHigh.Q.value = 0.7;
      eqHigh.gain.value = 0;

      // Pre-Fade Tap for Aux 1 & PFL (tapped post-EQ, pre-mute/fader)
      const preFadeTap = this.ctx.createGain();
      preFadeTap.gain.value = 1.0;

      const aux1Send = this.ctx.createGain();
      aux1Send.gain.value = 0.0; // Off by default (-inf)

      // Connect pre-fade Aux 1 to Aux 1 master
      preFadeTap.connect(aux1Send);
      if (this.aux1MasterGain) {
        aux1Send.connect(this.aux1MasterGain);
      }

      // Channel Mute & Dedicated Solo Bus Isolation Nodes
      const muteGain = this.ctx.createGain();
      muteGain.gain.value = 1.0;

      const soloGain = this.ctx.createGain();
      soloGain.gain.value = 1.0;

      const panner = this.ctx.createStereoPanner();
      panner.pan.value = 0;

      // Channel Fader
      const channelFader = this.ctx.createGain();
      channelFader.gain.value = 1.0; // 0 dB Unity

      // Post-Fade Tap for FX
      const postFadeTap = this.ctx.createGain();
      postFadeTap.gain.value = 1.0;

      const fxSend = this.ctx.createGain();
      fxSend.gain.value = 0.0; // Off by default

      if (this.fxBusGain) {
        fxSend.connect(this.fxBusGain);
      }

      // Learn's test noise is turned down (and faded in) here, after PEAK and COMP have seen its full level
      const testTrim = this.ctx.createGain();

      const postFaderOut = this.ctx.createGain();
      postFaderOut.gain.value = 1.0;

      // Peak / Post-Fader Analyser
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.3;

      // Pre-fader peak analyser for preamp clip detection
      const peakAnalyser = this.ctx.createAnalyser();
      peakAnalyser.fftSize = 128;
      peakAnalyser.smoothingTimeConstant = 0.0;
      preampGain.connect(peakAnalyser);

      // Ultra-low latency RTA analyser for Parametric EQ spectrum view
      const rtaAnalyser = this.ctx.createAnalyser();
      rtaAnalyser.fftSize = 2048; // 1024 bins: DigitalConsole reads exactly 1024
      rtaAnalyser.smoothingTimeConstant = 0.0;
      rtaAnalyser.minDecibels = -90;
      rtaAnalyser.maxDecibels = -10;

      // Connect audio chain
      preampGain.connect(saturator);
      saturator.connect(phantomGain);
      phantomGain.connect(hizFilter);
      hizFilter.connect(lowCut);
      lowCut.connect(lowCut2);
      lowCut2.connect(phaseGain);
      phaseGain.connect(compressor);
      compressor.connect(compMakeup);
      compMakeup.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);

      // Post-EQ splits to preFadeTap and rtaAnalyser
      eqHigh.connect(preFadeTap);
      eqHigh.connect(rtaAnalyser);

      // Main signal path: preFadeTap -> muteGain -> soloGain -> panner -> channelFader
      preFadeTap.connect(muteGain);
      muteGain.connect(soloGain);
      soloGain.connect(testTrim);
      testTrim.connect(panner);
      panner.connect(channelFader);
      channelFader.connect(postFadeTap);

      postFadeTap.connect(fxSend);
      postFadeTap.connect(postFaderOut);
      postFaderOut.connect(analyser);

      if (this.masterFader) {
        postFaderOut.connect(this.masterFader);
      }

      this.channels.push({
        preampGain,
        saturator,
        hizFilter,
        phantomGain,
        lowCut,
        lowCut2,
        phaseGain,
        compressor,
        compMakeup,
        eqLow,
        eqMid,
        eqHigh,
        preFadeTap,
        aux1Send,
        muteGain,
        soloGain,
        testTrim,
        panner,
        channelFader,
        postFadeTap,
        fxSend,
        postFaderOut,
        analyser,
        rtaAnalyser,
        peakAnalyser,
        sourceNode: null
      });
    }
  }

  /** Called as the current song downloads (progress 0..1). `loading` goes false when it's ready. */
  public onLoadProgress?: (state: { loading: boolean; progress: number }) => void;
  private loadFractions: Map<string, number[]> = new Map();

  private emitLoadProgress(songId: string) {
    if (songId !== this.currentSongId) return;
    const fr = this.loadFractions.get(songId);
    if (!fr) return;
    const progress = fr.reduce((a, b) => a + b, 0) / fr.length;
    this.onLoadProgress?.({ loading: true, progress });
  }

  public async fetchAndDecodeAudio(
    url: string,
    gainFactor: number = 1.0,
    onProgress?: (fraction: number) => void
  ): Promise<AudioBuffer> {
    if (!this.ctx) this.init();
    const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL)
      ? import.meta.env.BASE_URL
      : '/';
    const normalizedUrl = url.startsWith('/')
      ? `${baseUrl.replace(/\/$/, '')}${url}`
      : url;

    const res = await fetch(encodeURI(normalizedUrl));
    if (!res.ok) {
      throw new Error(`Failed to fetch audio from ${normalizedUrl}: ${res.statusText}`);
    }
    // Stream the download so we can report progress (download = first 90%, decode = last 10%)
    let arrayBuffer: ArrayBuffer;
    const total = Number(res.headers.get('content-length')) || 0;
    if (res.body && total > 0 && onProgress) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress(Math.min(0.9, (received / total) * 0.9));
      }
      const merged = new Uint8Array(received);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.length;
      }
      arrayBuffer = merged.buffer as ArrayBuffer;
    } else {
      arrayBuffer = await res.arrayBuffer();
    }
    onProgress?.(0.9);
    const audioBuffer = await this.ctx!.decodeAudioData(arrayBuffer);
    onProgress?.(1);

    // Apply per-stem gain reduction (e.g. -3dB or -5.5dB)
    if (gainFactor !== 1.0) {
      for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
        const channelData = audioBuffer.getChannelData(c);
        for (let i = 0; i < channelData.length; i++) {
          channelData[i] *= gainFactor;
        }
      }
    }

    return audioBuffer;
  }

  /** Decoded songs kept in memory (most recent last). Older ones are dropped to save memory on Chromebooks. */
  private static readonly MAX_CACHED_SONGS = 2;

  private touchCache(songId: string) {
    const bufs = this.cachedSongBuffers.get(songId);
    if (!bufs) return;
    this.cachedSongBuffers.delete(songId);
    this.cachedSongBuffers.set(songId, bufs);
    while (this.cachedSongBuffers.size > AudioEngine.MAX_CACHED_SONGS) {
      const oldest = this.cachedSongBuffers.keys().next().value as string;
      if (oldest === this.currentSongId) break;
      this.cachedSongBuffers.delete(oldest);
    }
  }

  /**
   * Tiny fade in at the start and out at the end of the loop, baked into the decoded stems, so
   * the loop point and the first/last sample never click. Fades end exactly where the loop does.
   */
  private applyEdgeFades(buffers: AudioBuffer[], fadeMs: number) {
    const loopSec = buffers[0]?.duration ?? 0;
    for (const buf of buffers) {
      const fadeN = Math.round((fadeMs / 1000) * buf.sampleRate);
      const endN = Math.min(buf.length, Math.round(loopSec * buf.sampleRate));
      const n = Math.min(fadeN, Math.floor(endN / 2));
      if (n < 2) continue;
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < n; i++) {
          const g = i / n;
          d[i] *= g;
          d[endN - 1 - i] *= g;
        }
      }
    }
  }

  /** Silence for all six channels while a song is still downloading: one short shared buffer, looped. */
  private silentStems(): AudioBuffer[] {
    const sr = this.ctx!.sampleRate || 44100;
    const quiet = this.ctx!.createBuffer(2, Math.floor(sr / 4), sr);
    return Array.from({ length: 6 }, () => quiet);
  }

  /** Downloads and decodes a song's six stems (with their level trims). */
  public async preloadSong(songId: string): Promise<AudioBuffer[]> {
    if (this.cachedSongBuffers.has(songId)) {
      return this.cachedSongBuffers.get(songId)!;
    }
    if (this.pendingSongLoads.has(songId)) {
      return this.pendingSongLoads.get(songId)!;
    }
    const song = BUILTIN_SONGS.find(s => s.id === songId);
    if (!song) return [];
    if (!this.ctx) this.init();

    const loadPromise = (async () => {
      try {
        const fractions: number[] = song.stems.map(() => 0);
        this.loadFractions.set(songId, fractions);
        const buffers = await Promise.all(
          song.stems.map((stem, i) => {
            if (!stem.url) {
              fractions[i] = 1;
              return Promise.resolve(this.silentStems()[0]);
            }
            return this.fetchAndDecodeAudio(stem.url, stem.gainFactor ?? 1, (f) => {
              fractions[i] = f;
              this.emitLoadProgress(songId);
            });
          })
        );
        if (song.edgeFadeMs) this.applyEdgeFades(buffers, song.edgeFadeMs);
        this.cachedSongBuffers.set(songId, buffers);
        this.touchCache(songId);
        return buffers;
      } finally {
        this.loadFractions.delete(songId);
        this.pendingSongLoads.delete(songId);
      }
    })();

    this.pendingSongLoads.set(songId, loadPromise);
    return loadPromise;
  }

  /** Stems loaded over the song (test noise, a student's own file) until the next song request. */
  private customStems = new Map<number, AudioBuffer>();

  public async loadSong(songId: string, keepCustomStems = false): Promise<AudioBuffer[]> {
    if (!this.ctx) this.init();
    this.currentSongId = songId;
    if (!keepCustomStems) {
      this.customStems.clear();
      this.testTrims.clear();
    } // a new song request drops any test signal (Learn reloads its own)
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.stop();
    }
    this.pauseOffset = 0;

    const song = BUILTIN_SONGS.find(s => s.id === songId);

    // Already in memory: switch instantly
    if (this.cachedSongBuffers.has(songId)) {
      this.stemBuffers = this.cachedSongBuffers.get(songId)!;
      this.touchCache(songId);
      this.loopDuration = this.stemBuffers[0]?.duration || 8.0;
      if (this.onDurationChange) {
        this.onDurationChange(this.loopDuration);
      }
      this.onLoadProgress?.({ loading: false, progress: 1 });
      if (wasPlaying) {
        this.play(0);
      }
      return this.stemBuffers;
    }

    // Silence while the song downloads
    this.loopDuration = song?.durationSec ?? 30;
    this.stemBuffers = this.silentStems().map((b, i) => this.customStems.get(i) ?? b);
    if (this.onDurationChange) {
      this.onDurationChange(this.loopDuration);
    }

    this.onLoadProgress?.({ loading: true, progress: 0 });
    this.emitLoadProgress(songId);

    try {
      const buffers = await this.preloadSong(songId);
      if (this.currentSongId === songId) {
        this.onLoadProgress?.({ loading: false, progress: 1 });
        // Keep any test signal loaded while the song was downloading (Learn's noise on Channel 1)
        this.stemBuffers = this.customStems.size ? buffers.map((b, i) => this.customStems.get(i) ?? b) : buffers;
        this.loopDuration = buffers[0]?.duration || 8.0;
        if (this.onDurationChange) {
          this.onDurationChange(this.loopDuration);
        }
        if (this.isPlaying) {
          this.play(this.getCurrentTime());
        } else if (wasPlaying) {
          this.play(0);
        }
      }
      return buffers;
    } catch (err) {
      console.error(`Failed to load song ${songId}:`, err);
      if (this.currentSongId === songId) this.onLoadProgress?.({ loading: false, progress: 0 });
      return this.stemBuffers;
    }
  }

  public loadCustomStem(channelIndex: number, audioBuffer: AudioBuffer, isTestSignal = false) {
    if (channelIndex < 0 || channelIndex >= 6) return;
    if (!isTestSignal) this.testTrims.delete(channelIndex);
    // Copy first so the cached song buffers stay untouched (Learn loads test noise here)
    this.stemBuffers = [...this.stemBuffers];
    this.stemBuffers[channelIndex] = audioBuffer;
    this.customStems.set(channelIndex, audioBuffer);
    if (audioBuffer.duration > this.loopDuration) {
      this.loopDuration = audioBuffer.duration;
    }
    if (this.isPlaying) {
      this.stop();
      this.play();
    }
  }

  // Trim for a loud test signal (Learn's noise), per channel. It fades in over 2 seconds every time it starts,
  // so it never jumps out at a student wearing headphones.
  private testTrims = new Map<number, number>();
  private static readonly TEST_FADE_SEC = 2;

  /** Load test noise that plays `trimDb` quieter than its own level, after the channel's PEAK light and compressor. */
  public loadTestSignal(channelIndex: number, buffer: AudioBuffer, trimDb: number) {
    this.testTrims.set(channelIndex, Math.pow(10, trimDb / 20));
    this.loadCustomStem(channelIndex, buffer, true);
  }

  private startTestFades() {
    const now = this.ctx!.currentTime;
    this.channels.forEach((ch, i) => {
      const g = ch.testTrim.gain;
      const trim = this.testTrims.get(i);
      g.cancelScheduledValues(now);
      if (trim === undefined) {
        g.setValueAtTime(1, now);
        return;
      }
      g.setValueAtTime(0, now);
      g.linearRampToValueAtTime(trim / 4, now + AudioEngine.TEST_FADE_SEC / 2);
      g.linearRampToValueAtTime(trim, now + AudioEngine.TEST_FADE_SEC);
    });
  }

  /** Fetch a song's files into the browser's cache without decoding them, so opening it later is quick. */
  private prefetched = new Set<string>();
  public async prefetchSong(songId: string) {
    if (this.prefetched.has(songId) || this.cachedSongBuffers.has(songId) || this.pendingSongLoads.has(songId)) return;
    this.prefetched.add(songId);
    for (const stem of BUILTIN_SONGS.find((s) => s.id === songId)?.stems ?? []) {
      if (!stem.url) continue;
      try {
        await (await fetch(encodeURI(stem.url), { priority: 'low' } as RequestInit)).arrayBuffer();
      } catch {
        this.prefetched.delete(songId);
        return; // no harm done: the song downloads when it's opened
      }
    }
  }

  public async decodeAudioFile(file: File): Promise<AudioBuffer> {
    if (!this.ctx) this.init();
    const arrayBuffer = await file.arrayBuffer();
    return await this.ctx!.decodeAudioData(arrayBuffer);
  }

  public play(offsetSec: number = 0) {
    if (!this.ctx) this.init();
    this.wake();

    this.stopSources();

    const startTime = this.ctx!.currentTime;
    this.startTime = startTime - (offsetSec % this.loopDuration);
    this.isPlaying = true;
    this.refreshScreech();
    this.updateSoloState();
    this.startTestFades();

    for (let i = 0; i < 6; i++) {
      if (this.isolatedChannel !== null && i !== this.isolatedChannel) {
        continue;
      }
      const buffer = this.stemBuffers[i];
      if (!buffer) continue;

      const source = this.ctx!.createBufferSource();
      source.buffer = buffer;
      source.loop = this.isLooping;
      source.loopStart = 0;
      source.loopEnd = this.loopDuration;

      source.connect(this.channels[i].preampGain);
      source.start(0, offsetSec % this.loopDuration);

      this.channels[i].sourceNode = source;
    }
  }

  public pause() {
    if (!this.isPlaying) return;
    this.pauseOffset = this.getCurrentTime();
    this.stopSources();
    this.isPlaying = false;
    this.restSoon();
    this.refreshScreech();
  }

  public stop() {
    this.stopSources();
    this.pauseOffset = 0;
    this.isPlaying = false;
    this.restSoon();
    this.refreshScreech();
  }

  private stopSources() {
    for (let i = 0; i < this.channels.length; i++) {
      if (this.channels[i].sourceNode) {
        try {
          this.channels[i].sourceNode!.stop();
          this.channels[i].sourceNode!.disconnect();
        } catch {
          // Already stopped
        }
        this.channels[i].sourceNode = null;
      }
    }
  }

  public getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    const elapsed = this.ctx.currentTime - this.startTime;
    return this.isLooping ? elapsed % this.loopDuration : Math.min(elapsed, this.loopDuration);
  }

  public seek(targetSec: number) {
    const wasPlaying = this.isPlaying;
    this.pauseOffset = targetSec;
    if (wasPlaying) {
      this.play(targetSec);
    }
  }

  // Make-up gain after the compressor: cancel the built-in make-up, then give back
  // part of the recent average gain reduction.
  private compMakeupLinear(index: number, amount: number): number {
    if (amount <= 0) return 1.0;
    const cc = compCurve(amount);
    const db = AUTO_MAKEUP_FRACTION * (this.compGrAverage[index] || 0) - cc.builtInMakeupDb;
    return Math.pow(10, db / 20);
  }

  // Update channel hardware parameters from UI
  public updateChannel(index: number, s: ChannelSettings) {
    if (!this.ctx || !this.channels[index]) return;
    this.channelSettings[index] = s;
    const ch = this.channels[index];

    // Preamp Gain (-60dB to +20dB -> linear factor, -60dB = 0 / -inf)
    const preampLinear = s.gain <= -59 ? 0 : Math.pow(10, s.gain / 20);
    ch.preampGain.gain.setTargetAtTime(preampLinear, this.ctx.currentTime, 0.02);

    // True Solo logic: isolated playback of soloed channel(s)
    this.updateSoloState();

    // 48V Phantom Power: a scenario's condenser mic is silent until +48V is on
    this.applyPhantom(index, s);

    // Hi-Z Switch: Ensure clean and transparent frequency response (20kHz) by default for all channels
    if (s.id <= 2) {
      ch.hizFilter.frequency.setTargetAtTime(20000, this.ctx.currentTime, 0.02);
    }

    // Low Cut (Highpass Filter):
    // In Learn Section: 150Hz cutoff with cascaded steep roll-off (24dB/octave) so bottom-end drop
    // is immediately obvious on White Noise, Pink Noise, and drums.
    // In Standard Console: 100Hz cutoff (24dB/octave standard console HPF).
    const isLearnCh1 = this.isolatedChannel !== null && index === 0;
    const cutFreq = s.lowCut100Hz ? (isLearnCh1 ? 150 : 100) : 10;
    const cutQ = s.lowCut100Hz ? (isLearnCh1 ? 1.05 : 0.707) : 0.707;
    ch.lowCut.frequency.setTargetAtTime(cutFreq, this.ctx.currentTime, 0.02);
    ch.lowCut.Q.setTargetAtTime(cutQ, this.ctx.currentTime, 0.02);
    ch.lowCut2.frequency.setTargetAtTime(cutFreq, this.ctx.currentTime, 0.02);
    ch.lowCut2.Q.setTargetAtTime(cutQ, this.ctx.currentTime, 0.02);

    // Phase Invert (Ø)
    ch.phaseGain.gain.setTargetAtTime(s.phaseInvert ? -1.0 : 1.0, this.ctx.currentTime, 0.02);

    // One-knob compressor
    const cc = compCurve(s.comp ?? 0);
    const now = this.ctx.currentTime;
    ch.compressor.threshold.setTargetAtTime(cc.threshold, now, 0.03);
    ch.compressor.ratio.setTargetAtTime(cc.ratio, now, 0.03);
    ch.compressor.knee.setTargetAtTime(cc.knee, now, 0.03);
    ch.compressor.attack.setTargetAtTime(cc.attack, now, 0.03);
    ch.compressor.release.setTargetAtTime(cc.release, now, 0.03);
    if ((s.comp ?? 0) <= 0) {
      // Compressor off: forget the running average of gain reduction
      this.compGrAverage[index] = 0;
    }
    ch.compMakeup.gain.setTargetAtTime(this.compMakeupLinear(index, s.comp ?? 0), now, 0.03);

    // 3-Band EQ: Low and High operate as shelving filters (Web Audio ignores Q on shelves; the slope is fixed)
    ch.eqLow.type = 'lowshelf';
    ch.eqLow.frequency.setTargetAtTime(CONSOLE_LOW_HZ, this.ctx.currentTime, 0.02);
    ch.eqLow.Q.setTargetAtTime(0.7, this.ctx.currentTime, 0.02);
    ch.eqLow.gain.setTargetAtTime(s.eqLow, this.ctx.currentTime, 0.02);

    ch.eqMid.type = 'peaking';
    ch.eqMid.gain.setTargetAtTime(s.eqMid, this.ctx.currentTime, 0.02);
    ch.eqMid.frequency.setTargetAtTime(s.eqMidFreq || 2500, this.ctx.currentTime, 0.02);

    ch.eqHigh.type = 'highshelf';
    ch.eqHigh.frequency.setTargetAtTime(CONSOLE_HIGH_HZ, this.ctx.currentTime, 0.02);
    ch.eqHigh.Q.setTargetAtTime(0.7, this.ctx.currentTime, 0.02);
    ch.eqHigh.gain.setTargetAtTime(s.eqHigh, this.ctx.currentTime, 0.02);

    // Aux 1 Pre-Fade Send
    const aux1Linear = s.aux1Pre <= -59 ? 0 : Math.pow(10, s.aux1Pre / 20);
    ch.aux1Send.gain.setTargetAtTime(aux1Linear, this.ctx.currentTime, 0.02);

    // Channel Mute: sets manual channel mute gain
    ch.muteGain.gain.setTargetAtTime(s.mute ? 0.0 : 1.0, this.ctx.currentTime, 0.02);

    // Pan
    ch.panner.pan.setTargetAtTime(s.pan, this.ctx.currentTime, 0.02);

    // Channel Fader
    const faderLinear = s.faderLevel <= -59 ? 0 : Math.pow(10, s.faderLevel / 20);
    ch.channelFader.gain.setTargetAtTime(faderLinear, this.ctx.currentTime, 0.02);

    // FX Post-Fade Send
    const fxLinear = s.fxPost <= -59 ? 0 : Math.pow(10, s.fxPost / 20);
    ch.fxSend.gain.setTargetAtTime(fxLinear, this.ctx.currentTime, 0.02);

  }

  /** Only the graphic EQ in use is joined to the mix: 41 idle filters cost about a fifth of the audio work. */
  private setGeqMode(mode: 'off' | '10' | '31') {
    if (!this.ctx || !this.geqIn || mode === this.geqMode) return;
    const chains = { '10': this.geq10Filters, '31': this.geq31Filters };
    const before = this.geqMode;
    this.geqMode = mode;
    if (mode !== 'off') this.geqIn.connect(chains[mode][0]);
    const now = this.ctx.currentTime;
    this.geqOffGain?.gain.setTargetAtTime(mode === 'off' ? 1 : 0, now, 0.02);
    this.geq10Gain?.gain.setTargetAtTime(mode === '10' ? 1 : 0, now, 0.02);
    this.geq31Gain?.gain.setTargetAtTime(mode === '31' ? 1 : 0, now, 0.02);
    if (before !== 'off') {
      setTimeout(() => {
        if (this.geqMode !== before) {
          try { this.geqIn?.disconnect(chains[before][0]); } catch { /* already apart */ }
        }
      }, 300);
    }
  }

  public updateMaster(m: MasterSettings) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // Main Fader
    const mainLinear = m.mainFader <= -59 ? 0 : Math.pow(10, m.mainFader / 20);
    this.masterFader?.gain.setTargetAtTime(mainLinear, now, 0.02);

    // Aux 1 Master
    const aux1Linear = m.aux1Master <= -59 ? 0 : Math.pow(10, m.aux1Master / 20);
    this.aux1MasterGain?.gain.setTargetAtTime(aux1Linear, now, 0.02);

    // FX Return
    const fxReturnLinear = m.fxReturn <= -59 ? 0 : Math.pow(10, m.fxReturn / 20);
    this.fxReturnGain?.gain.setTargetAtTime(fxReturnLinear, now, 0.02);
    this.fxMuteGain?.gain.setTargetAtTime(m.fxMute ? 0 : 1.0, now, 0.02);

    // Phones
    const phonesLinear = (m.phonesLevel / 100) * 1.2;
    this.phonesGain?.gain.setTargetAtTime(phonesLinear, now, 0.02);

    // Graphic EQ on the main mix
    const mode = m.geqMode || 'off';
    this.setGeqMode(mode);
    if (mode === '10') this.geq10Filters.forEach((f, i) => f.gain.setTargetAtTime(m.geq10?.[i] ?? 0, now, 0.02));
    if (mode === '31') this.geq31Filters.forEach((f, i) => f.gain.setTargetAtTime(m.geq31?.[i] ?? 0, now, 0.02));

    // Reverb length (plate & hall decay knob)
    this.setReverbDecay(m.fxDecay ?? 50);

    // FX Algorithm Emulation (Plate, Hall, Delay, Chorus)
    this.setFxType(m.fxType);
    if (m.chorusIntensity !== undefined) {
      this.setChorusIntensity(m.chorusIntensity);
    }
  }

  // Procedural Reverb Impulse Response Synthesizers
  // EMT 140 Style Lush Studio Plate Reverb
  private createPlateImpulseResponse(ctx: AudioContext, scale = 1): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const duration = 2.4 * scale;
    const length = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    // 20ms gentle diffusion bloom envelope (eliminates harsh "struck metal" transient click)
    const attackSamples = Math.floor(sampleRate * 0.020);

    // Highpass filter coefficients (~220 Hz biquad Butterworth to eliminate tubby rumble and metallic boing)
    const hpCutoff = 220;
    const hpW = (2 * Math.PI * hpCutoff) / sampleRate;
    const hpAlpha = Math.sin(hpW) / 2;
    const hpCos = Math.cos(hpW);
    const hpB0 = (1 + hpCos) / 2;
    const hpB1 = -(1 + hpCos);
    const hpB2 = (1 + hpCos) / 2;
    const hpA0 = 1 + hpAlpha;
    const hpA1 = -2 * hpCos;
    const hpA2 = 1 - hpAlpha;

    let lpL = 0, lpR = 0;
    let lX1 = 0, lX2 = 0, lY1 = 0, lY2 = 0;
    let rX1 = 0, rX2 = 0, rY1 = 0, rY2 = 0;

    let energySum = 0;

    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;

      // Soft cosine-squared onset for smooth, transparent plate excitation
      const attack = i < attackSamples 
        ? Math.sin((i / attackSamples) * (Math.PI / 2)) 
        : 1.0;

      // Silky exponential decay curve (~2.0s tail)
      const decay = Math.exp(-t * (2.15 / scale));
      const env = attack * decay;

      // High-density Gaussian random noise (4-sample central limit theorem)
      // Eliminates discrete graininess and provides continuous, shimmering diffusion
      const nL = (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 0.5;
      const nR = (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 0.5;

      // Smooth time-dependent damping (high frequencies gently absorb into warmth)
      const damp = Math.min(0.80, 0.18 + (t / duration) * 0.62);
      lpL += (1 - damp) * (nL - lpL);
      lpR += (1 - damp) * (nR - lpR);

      // Apply 220Hz high-pass filter
      const lOut = (hpB0 / hpA0) * lpL + (hpB1 / hpA0) * lX1 + (hpB2 / hpA0) * lX2 - (hpA1 / hpA0) * lY1 - (hpA2 / hpA0) * lY2;
      lX2 = lX1; lX1 = lpL; lY2 = lY1; lY1 = lOut;

      const rOut = (hpB0 / hpA0) * lpR + (hpB1 / hpA0) * rX1 + (hpB2 / hpA0) * rX2 - (hpA1 / hpA0) * rY1 - (hpA2 / hpA0) * rY2;
      rX2 = rX1; rX1 = lpR; rY2 = rY1; rY1 = rOut;

      const sampleL = lOut * env;
      const sampleR = rOut * env;

      left[i] = sampleL;
      right[i] = sampleR;

      energySum += sampleL * sampleL + sampleR * sampleR;
    }

    // Energy normalization to smooth musical reverb level
    const rms = Math.sqrt(energySum / (length * 2));
    const targetRms = 0.085;
    const gainFactor = rms > 0 ? targetRms / rms : 1.0;

    for (let i = 0; i < length; i++) {
      left[i] *= gainFactor;
      right[i] *= gainFactor;
    }

    return buffer;
  }

  private createHallImpulseResponse(ctx: AudioContext, scale = 1): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const duration = 3.6 * scale;
    const decayTime = 3.4 * scale;
    const length = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    const predelaySamples = Math.floor(sampleRate * 0.028); // 28ms predelay
    const bloomSamples = Math.floor(sampleRate * 0.050); // 50ms reflection bloom

    const earlyReflections = [
      { delay: Math.floor(sampleRate * 0.032), l: 0.5, r: 0.25 },
      { delay: Math.floor(sampleRate * 0.046), l: 0.3, r: 0.45 },
      { delay: Math.floor(sampleRate * 0.060), l: -0.38, r: 0.32 },
      { delay: Math.floor(sampleRate * 0.076), l: 0.32, r: -0.35 },
      { delay: Math.floor(sampleRate * 0.095), l: -0.26, r: 0.26 },
      { delay: Math.floor(sampleRate * 0.120), l: 0.20, r: -0.22 },
    ];

    let lLowPass = 0;
    let rLowPass = 0;

    for (let i = 0; i < length; i++) {
      if (i < predelaySamples) {
        left[i] = 0;
        right[i] = 0;
        continue;
      }

      const t = (i - predelaySamples) / sampleRate;
      const attack = Math.min(1.0, (i - predelaySamples) / bloomSamples);
      const decay = Math.exp(-t * (2.6 / decayTime));
      const env = attack * decay;

      const rawL = Math.random() * 2 - 1;
      const rawR = Math.random() * 2 - 1;

      // Strong air absorption: concert halls absorb high frequencies over distance
      const damp = Math.min(0.92, 0.40 + (t / duration) * 0.52);
      lLowPass += (1 - damp) * (rawL - lLowPass);
      rLowPass += (1 - damp) * (rawR - rLowPass);

      left[i] = lLowPass * env * 1.3;
      right[i] = rLowPass * env * 1.3;
    }

    for (const er of earlyReflections) {
      if (er.delay < length) {
        left[er.delay] += er.l * 0.4;
        right[er.delay] += er.r * 0.4;
      }
    }

    return buffer;
  }

  public tapTempo(): { delaySec: number; bpm: number } {
    if (!this.ctx) {
      this.init();
    }
    const now = performance.now();
    // If more than 2.2 seconds since previous tap, reset tap sequence
    if (this.tapHistory.length > 0 && (now - this.tapHistory[this.tapHistory.length - 1] > 2200)) {
      this.tapHistory = [];
    }
    this.tapHistory.push(now);
    if (this.tapHistory.length > 5) {
      this.tapHistory.shift();
    }

    if (this.tapHistory.length >= 2) {
      let totalDiff = 0;
      for (let i = 1; i < this.tapHistory.length; i++) {
        totalDiff += (this.tapHistory[i] - this.tapHistory[i - 1]) / 1000;
      }
      const avgInterval = totalDiff / (this.tapHistory.length - 1);
      // Clamp between 0.06s (1000 BPM) and 1.8s (33.3 BPM)
      const clamped = Math.min(1.8, Math.max(0.06, avgInterval));
      this.setDelayTime(clamped);
    }

    const bpm = Math.round(60 / this.currentDelayTime);
    return {
      delaySec: this.currentDelayTime,
      bpm
    };
  }

  public setDelayTime(seconds: number) {
    this.currentDelayTime = Math.min(1.8, Math.max(0.06, seconds));
    if (this.fxDelayNode && this.ctx) {
      this.fxDelayNode.delayTime.setTargetAtTime(this.currentDelayTime, this.ctx.currentTime, 0.02);
    }
  }

  public getDelayInfo(): { delayMs: number; bpm: number } {
    return {
      delayMs: Math.round(this.currentDelayTime * 1000),
      bpm: Math.round(60 / this.currentDelayTime)
    };
  }

  /** Reverb length knob (0-100, 50 = the original plate/hall settings). Rebuilds the reverb tails shortly after the knob stops moving. */
  public setReverbDecay(percent: number) {
    const p = Math.max(0, Math.min(100, percent));
    if (p === this.currentReverbDecay) return;
    this.currentReverbDecay = p;
    if (!this.ctx) return;
    if (this.reverbRebuildTimer) clearTimeout(this.reverbRebuildTimer);
    this.reverbRebuildTimer = setTimeout(() => {
      if (!this.ctx) return;
      const scale = reverbDecayScale(this.currentReverbDecay);
      if (this.plateConvolver) this.plateConvolver.buffer = this.createPlateImpulseResponse(this.ctx, scale);
      if (this.hallConvolver) this.hallConvolver.buffer = this.createHallImpulseResponse(this.ctx, scale);
    }, 120);
  }

  public setChorusIntensity(intensity: number) {
    this.currentChorusIntensity = Math.max(0, Math.min(100, intensity));
    if (!this.ctx || !this.chorusLfoGain || !this.chorusLfoGainR || !this.chorusLfo) return;
    const now = this.ctx.currentTime;
    const norm = this.currentChorusIntensity / 100;

    // Sweep depth: +/-0.8 ms (subtle shimmer) to +/-2.2 ms (full ensemble), around a 3.6 ms centre,
    // roughly the range of the Juno's chorus. Kept small on purpose: bigger swings turn into vibrato.
    const depth = 0.0008 + norm * (0.0022 - 0.0008);
    this.chorusLfoGain.gain.setTargetAtTime(depth, now, 0.03);
    this.chorusLfoGainR.gain.setTargetAtTime(-depth, now, 0.03);

    // Rate: about 0.5 Hz (Juno "I") up to about 0.9 Hz (Juno "II")
    this.chorusLfo.frequency.setTargetAtTime(0.5 + norm * 0.4, now, 0.03);
  }

  public setFxType(type: 'plate' | 'hall' | 'delay' | 'chorus', customDelay?: number) {
    if (!this.ctx) return;
    this.currentFxType = type;
    const now = this.ctx.currentTime;
    const fade = 0.03;

    this.plateSendGain?.gain.setTargetAtTime(type === 'plate' ? 1.0 : 0.0, now, fade);
    this.hallSendGain?.gain.setTargetAtTime(type === 'hall' ? 1.0 : 0.0, now, fade);
    this.delaySendGain?.gain.setTargetAtTime(type === 'delay' ? 1.0 : 0.0, now, fade);
    this.chorusSendGain?.gain.setTargetAtTime(type === 'chorus' ? 1.0 : 0.0, now, fade);

    if (type === 'delay') {
      if (customDelay) {
        this.setDelayTime(customDelay);
      } else {
        this.setDelayTime(this.currentDelayTime);
      }
    } else if (type === 'chorus') {
      this.setChorusIntensity(this.currentChorusIntensity);
    }
  }

  // Real-time peak meter & 1.5s clip-hold extraction
  private readonly meterBuf = new Uint8Array(128);
  private peakOf(a: AnalyserNode): number {
    a.getByteTimeDomainData(this.meterBuf);
    let peak = 0;
    for (const v of this.meterBuf) peak = Math.max(peak, Math.abs(v - 128) / 128);
    return peak;
  }

  public getMeterLevels(pflActive: boolean): MeterLevels {
    const now = performance.now();

    const channelMeters = this.channels.map((ch, idx) => {
      // Measure pre-fader input gain level via peakAnalyser for clip detection
      const prePeak = this.peakOf(ch.peakAnalyser);

      // Check clip: triggers when pre-fader peak exceeds ~0.88 or preamp gain is driven hot (gain linear >= 5.0 with signal)
      if (prePeak >= 0.88 || (ch.preampGain.gain.value >= 5.0 && prePeak > 0.02)) {
        this.channelClipTimes[idx] = now + 1500; // 1.5s clip hold
      }
      const clipped = now < this.channelClipTimes[idx];

      // Measure pre/post level for signal presence (-24dB corresponds to linear approx 0.063)
      const hasSignal = prePeak >= 0.063 || this.isPlaying;

      // Measure post-fader level for meter display
      const postPeak = this.peakOf(ch.analyser);

      const effectiveSignal = hasSignal || postPeak >= 0.063;

      // Compressor gain reduction: instant attack, slow fall so the light is readable
      const grNow = Math.max(0, -(ch.compressor.reduction || 0));
      const prevGr = this.compGrSmoothed[idx] || 0;
      const gr = grNow >= prevGr ? grNow : prevGr * 0.9 + grNow * 0.1;
      this.compGrSmoothed[idx] = gr;

      // Auto make-up gain follows the average gain reduction (about a 1 second window)
      const compOn = (this.channelSettings[idx]?.comp ?? 0) > 0;
      if (compOn && this.ctx) {
        this.compGrAverage[idx] = this.compGrAverage[idx] * 0.98 + grNow * 0.02;
        const amount = this.channelSettings[idx]?.comp ?? 0;
        ch.compMakeup.gain.setTargetAtTime(this.compMakeupLinear(idx, amount), this.ctx.currentTime, 0.25);
      }

      return {
        level: Math.min(postPeak * 1.3, 1.0),
        clipped,
        hasSignal: effectiveSignal,
        compGr: gr
      };
    });

    // Master stereo playback meter (reflects true solo isolation on master bus)
    let mL = 0;
    let mR = 0;

    if (this.masterAnalyserL && this.masterAnalyserR) {
      mL = Math.min(this.peakOf(this.masterAnalyserL) * 1.3, 1.0);
      mR = Math.min(this.peakOf(this.masterAnalyserR) * 1.3, 1.0);
    }

    if (mL > 0.96 || mR > 0.96) {
      this.masterClipTime = now + 1500;
    }
    const masterClipped = now < this.masterClipTime;

    return {
      channels: channelMeters,
      masterL: mL,
      masterR: mR,
      masterClipped,
      pflActive
    };
  }

  // True Solo Isolation: when any solo is active, strictly isolates the selected channel(s)
  public updateSoloState() {
    if (!this.ctx || this.channels.length === 0) return;
    const now = this.ctx.currentTime;
    const anySoloed = this.channelSettings.some(c => Boolean(c && c.soloPfl));

    for (let i = 0; i < this.channels.length; i++) {
      const cSet = this.channelSettings[i];
      const ch = this.channels[i];
      if (!ch) continue;

      let soloMultiplier = 1.0;
      if (this.isolatedChannel !== null) {
        // Strict single-channel isolation for Learn section
        soloMultiplier = (i === this.isolatedChannel) ? 1.0 : 0.0;
      } else if (anySoloed) {
        // Only channels with solo active pass audio through the solo bus
        soloMultiplier = (cSet && cSet.soloPfl) ? 1.0 : 0.0;
      }
      ch.soloGain.gain.setTargetAtTime(soloMultiplier, now, 0.015);
    }
  }

  // Get frequency spectrum for Parametric EQ canvas RTA
  public getChannelFrequencyData(channelIndex: number, array: Uint8Array<ArrayBuffer>) {
    if (this.channels[channelIndex]) {
      this.channels[channelIndex].rtaAnalyser.getByteFrequencyData(array);
    }
  }

  public updateAllChannels(channels: ChannelSettings[]) {
    this.channelSettings = [...channels];
    channels.forEach((ch, idx) => {
      this.updateChannel(idx, ch);
    });
    this.updateSoloState();
  }
}

export const audioEngine = new AudioEngine();
