export interface StemDefinition {
  id: number;
  name: string;
  type: 'drums' | 'bass' | 'vocal' | 'guitar' | 'synth' | 'perc';
  color: string;
  data?: string; // Optional Base64 data URL if provided by user
  url?: string; // Optional static audio file path/URL
  gainFactor?: number; // Optional gain scaling factor (e.g. 10^(-3/20) for -3dB)
}

export interface SongDefinition {
  id: string;
  title: string;
  bpm: number;
  key: string;
  stems: StemDefinition[];
  stemGainDb?: number; // Optional default gain adjustment in dB
  durationSec?: number; // Loop length of recorded songs, shown while the audio is still loading
  edgeFadeMs?: number; // Tiny fade in/out baked into each stem's start and end when it loads, so the loop point never clicks
}

export interface ChannelSettings {
  id: number;
  name: string;
  type: string;
  // Preamp & Input
  gain: number; // -20dB to +40dB
  phantom48V: boolean;
  hiZ: boolean;
  phaseInvert: boolean;
  lowCut100Hz: boolean;
  // One-knob compressor (0 = off, 100 = maximum squash)
  comp: number;
  // 3-Band EQ
  eqHigh: number; // -15 to +15 dB (8kHz shelf)
  eqMid: number;  // -15 to +15 dB (peaking)
  eqMidFreq: number; // 200Hz to 8000Hz (sweepable)
  eqLow: number;  // -15 to +15 dB (120Hz shelf)
  // Sends
  aux1Pre: number; // -60 to +10 dB (Pre-fader monitor send)
  fxPost: number;  // -60 to +10 dB (Post-fader internal FX send)
  // Master routing
  pan: number; // -1 (Full L) to +1 (Full R)
  mute: boolean;
  soloPfl: boolean;
  faderLevel: number; // -60 to +10 dB (0 = Unity)
}

export interface MasterSettings {
  mainFader: number; // -60 to +10 dB
  aux1Master: number; // -60 to +10 dB
  fxReturn: number; // -60 to +10 dB
  fxMute: boolean;
  fxType: 'plate' | 'hall' | 'delay' | 'chorus';
  phonesLevel: number; // 0 to 100%
  chorusIntensity?: number; // 0 to 100% (Modulation depth & rate)
  // Graphic EQ on the main mix (fold-out panel under the console)
  fxDecay?: number; // plate & hall reverb length, 0-100 (50 = default)
  geqMode?: 'off' | '10' | '31';
  geq10?: number[]; // dB per band, 10 octave bands
  geq31?: number[]; // dB per band, 31 third-octave bands
}

export interface ScenarioItem {
  id: number;
  title: string;
  problem: string; // what the student sees and hears (no answers)
  /** Extra context shown under the problem (not an answer). */
  note?: string;
  hint: string;    // points toward the fix without giving it away
  /** Channel with a condenser mic: it stays silent until +48V is on. */
  condenserChannel?: number;
  /** Channel that rings with feedback while the problem is unsolved. */
  feedbackChannel?: number;
  /** Channels whose EQ is greyed out and locked while this scenario is open (the fix is elsewhere). */
  lockEqChannels?: number[];
  setupState: {
    channels: Partial<ChannelSettings>[];
    master?: Partial<MasterSettings>;
    songId?: string;
  };
  /**
   * Checks the console. `passed` solves it. When not passed, feedback is only shown to the student
   * if score >= 50, so those messages must be nudges ("almost") rather than answers.
   */
  targetValidation: (channels: ChannelSettings[], master: MasterSettings) => {
    passed: boolean;
    score: number;
    feedback: string;
  };
}

/** A student's own creative mix, built in the My Mix tab. */
export interface MyMix {
  songId: string;
  channels: ChannelSettings[];
  master: MasterSettings;
  explanation: string;
}

/** Everything a student's submission code carries. Nothing is stored anywhere else. */
export interface StudentSubmission {
  timestamp: string;
  student: {
    name: string;
  };
  scores: {
    scenarios: Record<number, number>; // scenario id -> points
    whatChanged: number;               // best correct answers out of 8 (What Changed? drill)
    whatChangedDone?: boolean;         // finished a set, even with 0 right (absent in older codes when 0)
    matchScores: Record<string, number>; // reference id -> best % match
    learnCompleted: boolean;
    learnSteps?: number[];             // Mixer Academy steps finished (1-based); absent in older codes
    totalPercentage: number;
    eqWizard?: EqWizardScores;
    eqMeta?: EqWizardMeta;             // tries and best-run time per level (absent in older codes)
  };
  myMix?: MyMix;
  // which challenges (and, optionally, which levels of them) this code was graded against
  assignment?: { letters: string; title: string; levels?: string };
  legacy?: boolean; // decoded from an older (pre-compression) code
  /** Name in the code a teacher brought in with Teacher Tools, when it differs from this student's name (key `o`). */
  restoredFrom?: string;
}

/** EQ Wizard: best % on each of the 6 levels per section (-1 = not tried yet). */
export type EqSectionId = 'freqid' | 'freqband' | 'freqtweak';
export type EqWizardScores = Record<EqSectionId, number[]>;
export const EQ_SECTIONS: { id: EqSectionId; label: string; blurb: string }[] = [
  { id: 'freqid', label: 'FREQ TONE ID', blurb: 'Name the frequency of a test tone' },
  { id: 'freqband', label: 'FREQ BAND ID', blurb: 'Hear what was boosted or cut in real music' },
  { id: 'freqtweak', label: 'FREQ TWEAK', blurb: 'Turn the EQ knobs to fix a sound' }
];
export const EQ_LEVELS = 6;
/** Mixer Academy (Learn) has this many steps. */
export const LEARN_STEPS = 11;
export const EQ_QUESTIONS = 8;
/** Per EQ Wizard level: times finished, and seconds the best run took (-1 = none). */
export type EqWizardMeta = Record<EqSectionId, { tries: number[]; secs: number[] }>;
export const emptyEqMeta = (): EqWizardMeta => ({
  freqid: { tries: Array(EQ_LEVELS).fill(0), secs: Array(EQ_LEVELS).fill(-1) },
  freqband: { tries: Array(EQ_LEVELS).fill(0), secs: Array(EQ_LEVELS).fill(-1) },
  freqtweak: { tries: Array(EQ_LEVELS).fill(0), secs: Array(EQ_LEVELS).fill(-1) }
});

export const emptyEqScores = (): EqWizardScores => ({
  freqid: Array(EQ_LEVELS).fill(-1),
  freqband: Array(EQ_LEVELS).fill(-1),
  freqtweak: Array(EQ_LEVELS).fill(-1)
});

/** The app's main tabs, in the order they appear. */
export type TabId = 'learn' | 'console' | 'scenarios' | 'whatchanged' | 'match' | 'mymix' | 'eqwizard' | 'grades';

/** The tabs grouped under CHALLENGES (shown as sub-tabs). */
export type ChallengeTabId = 'scenarios' | 'whatchanged' | 'match' | 'mymix';
export const CHALLENGE_TABS: { id: ChallengeTabId; label: string }[] = [
  { id: 'scenarios', label: 'SCENARIOS' },
  { id: 'whatchanged', label: 'WHAT CHANGED?' },
  { id: 'match', label: 'MATCH THE MIX' },
  { id: 'mymix', label: 'MY MIX' }
];
export const isChallengeTab = (t: TabId): t is ChallengeTabId => CHALLENGE_TABS.some(c => c.id === t);

/** Each top tab has a level-meter colour, running green → yellow → orange → red across the tab bar like a meter ladder. */
export type MeterAccent = 'green' | 'yellow' | 'orange' | 'red';
export const tabAccent = (t: TabId | 'challenges'): MeterAccent =>
  t === 'learn' || t === 'console' ? 'green' : t === 'eqwizard' ? 'orange' : t === 'grades' ? 'red' : 'yellow';
