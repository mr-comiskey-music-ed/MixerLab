import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { StudentSubmission, ChannelSettings, MasterSettings, MyMix, ScenarioItem, TabId, ChallengeTabId, isChallengeTab, CHALLENGE_TABS, tabAccent, EqSectionId, EqWizardScores, emptyEqScores, EqWizardMeta, emptyEqMeta, LEARN_STEPS } from './types/audio';
import { AssignmentBar, AssignmentStep } from './components/AssignmentBar';
import { GeqFoldout } from './components/GeqFoldout';
import { readAssignmentFromUrl, isEverything, assignedLevels, ASSIGNMENT_ITEMS } from './utils/assignment';
import { audioEngine } from './audio/audioEngine';
import { BUILTIN_SONGS, DEFAULT_SONG_ID } from './audio/songs';
import { TransportHeader } from './components/TransportHeader';
import { AnalogConsole } from './components/AnalogConsole';
import { DigitalConsole } from './components/DigitalConsole';
import { SignalFlowXRay } from './components/SignalFlowXRay';
import { ScenarioChallenges } from './components/ScenarioChallenges';
import { SCENARIOS } from './utils/scenarios';
import { WhatChanged } from './components/WhatChanged';
import { WHAT_CHANGED_QUESTIONS, WHAT_CHANGED_SONG_ID } from './utils/whatChanged';
import { ChallengeTabs } from './components/ChallengeTabs';
import { publishMeters, getPlayTime, setPlayTime } from './utils/meterStore';
import { MatchTheMix } from './components/MatchTheMix';
import { REFERENCE_PROFILES, ReferenceProfile, MatchRounds, buildReferenceMix, isMatchDone } from './utils/matchMix';
import { MyMix as MyMixPanel, MY_MIX_MIN_WORDS } from './components/MyMix';
import { LearnMixer } from './components/LearnMixer';
import { makeDefaultChannels, makeDefaultMaster } from './utils/mixDefaults';
import { type WorkSnapshot, hasWork, myMixHasWork, loadSaved, writeSaved } from './utils/autosave';
import { SaveIndicator, RestorePrompt, UndoFreshBar, type SaveStatus } from './components/AutosaveUI';

// Loaded only when first opened, so the console starts faster on Chromebooks.
const loadEqWizard = () => import('./components/eqwizard/EqWizard');
const loadGradeReport = () => import('./components/GradeReport');
const EqWizard = lazy(() => loadEqWizard().then((m) => ({ default: m.EqWizard })));
const GradeReport = lazy(() => loadGradeReport().then((m) => ({ default: m.GradeReport })));

// Kept out of the first download, then fetched quietly once the page has settled,
// so these tabs open at once on slow school Wi-Fi (the browser reuses the same module).
if (typeof window !== 'undefined') {
  const prefetch = () => {
    loadGradeReport().catch(() => {});
    loadEqWizard().catch(() => {});
  };
  window.addEventListener('load', () => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(prefetch, { timeout: 4000 });
    else setTimeout(prefetch, 1500);
  });
}
const TabLoading = () => <p className="w-full text-center py-16 font-mono text-xs text-zinc-400">Loading…</p>;

type MixState = { channels: ChannelSettings[]; master: MasterSettings };

export default function App() {
  const [currentSongId, setCurrentSongId] = useState<string>(DEFAULT_SONG_ID);
  const songIdRef = useRef(DEFAULT_SONG_ID); // the same, but right away (a tab switch can change songs twice)
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [songLoad, setSongLoad] = useState<{ loading: boolean; progress: number }>({ loading: false, progress: 0 });
  const [duration, setDuration] = useState<number>(8.0);
  const [consoleView, setConsoleView] = useState<'analog' | 'digital'>('analog');
  const [activeTab, setActiveTab] = useState<TabId>('console');
  const [newHereDismissed, setNewHereDismissed] = useState(false);

  // The assignment comes from the link the teacher posted (no ?a= means everything).
  // Unassigned challenges are hidden.
  const assignment = useMemo(() => readAssignmentFromUrl(), []);
  const visibleChallenges = CHALLENGE_TABS.filter(t => assignment.items.includes(t.id));
  const visibleEqSections = (['freqid', 'freqband', 'freqtweak'] as EqSectionId[]).filter(s => assignment.items.includes(s));
  // Levels the assignment counts (all of them unless the teacher picked some)
  const scenarioIds = useMemo(() => assignedLevels(assignment, 'scenarios').map(l => Number(l.id)), [assignment]);
  const assignedScenarios = useMemo(() => SCENARIOS.filter(sc => scenarioIds.includes(sc.id)), [scenarioIds]);
  const assignedReferences = useMemo(() => {
    const ids = assignedLevels(assignment, 'match').map(l => l.id);
    return REFERENCE_PROFILES.filter(p => ids.includes(p.id));
  }, [assignment]);
  const eqLevelIndexes = useMemo(
    () => ({
      freqid: assignedLevels(assignment, 'freqid').map(l => Number(l.id) - 1),
      freqband: assignedLevels(assignment, 'freqband').map(l => Number(l.id) - 1),
      freqtweak: assignedLevels(assignment, 'freqtweak').map(l => Number(l.id) - 1)
    }),
    [assignment]
  );

  // Which challenge the CHALLENGES tab returns to
  const [lastChallengeTab, setLastChallengeTab] = useState<ChallengeTabId>(visibleChallenges[0]?.id ?? 'scenarios');
  const [selectedDigitalChannelIndex, setSelectedDigitalChannelIndex] = useState<number>(0);

  // Signal Flow Modal State
  const [xrayState, setXrayState] = useState<{ isOpen: boolean; channelId: number; channelName: string }>({
    isOpen: false,
    channelId: 1,
    channelName: 'Kick / Snare'
  });

  // Scorecard state (lives only in this browser tab; the submission code is the only record)
  const [scenariosCompleted, setScenariosCompleted] = useState<Record<number, number>>({});
  const [whatChangedBest, setWhatChangedBest] = useState<number>(0);
  const [whatChangedFinished, setWhatChangedFinished] = useState<boolean>(false);
  const [matchScores, setMatchScores] = useState<Record<string, number>>({});
  const [matchRounds, setMatchRounds] = useState<MatchRounds>({}); // checked / finalized
  const [learnSteps, setLearnSteps] = useState<number[]>([]);
  const [eqScores, setEqScores] = useState<EqWizardScores>(() => emptyEqScores());
  const [eqMeta, setEqMeta] = useState<EqWizardMeta>(() => emptyEqMeta());
  const [activeScenarioId, setActiveScenarioId] = useState<number>(() => assignedScenarios[0]?.id ?? SCENARIOS[0].id);

  // Mixer state
  const [channels, setChannels] = useState<ChannelSettings[]>(() => makeDefaultChannels(DEFAULT_SONG_ID));
  const [master, setMaster] = useState<MasterSettings>(() => makeDefaultMaster());

  // Match the Mix: which reference is open, A/B state, and each reference's in-progress mix
  const [matchProfileId, setMatchProfileId] = useState<string | null>(null);
  const [matchListening, setMatchListening] = useState<'A' | 'B'>('B');
  const matchWorkRef = useRef<Record<string, MixState>>({});

  // The console and song as they were before Learn borrowed them (put back on the way out)
  const beforeLearnRef = useRef<(MixState & { songId: string }) | null>(null);

  // My Mix: the student's own creative mix (kept separate so other tabs can't overwrite it)
  const [myMix, setMyMix] = useState<MyMix | null>(null);

  // ---------- Autosave (kept in this browser only; see utils/autosave.ts) ----------
  // If an earlier session was saved, ask before doing anything. Autosave stays off until the
  // student answers, so a fresh empty console can never overwrite their saved work.
  const [restoreOffer, setRestoreOffer] = useState(() => loadSaved());
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const snapshot: WorkSnapshot = useMemo(
    () => ({
      scenarios: scenariosCompleted,
      whatChangedBest,
      whatChangedFinished,
      matchScores,
      matchRounds,
      learnSteps,
      eqScores,
      eqMeta,
      myMix
    }),
    [scenariosCompleted, whatChangedBest, whatChangedFinished, matchScores, matchRounds, learnSteps, eqScores, eqMeta, myMix]
  );
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const autosaveOn = restoreOffer === null;

  const saveNow = useCallback(() => {
    const snap = snapshotRef.current;
    if (!hasWork(snap)) return; // never overwrite a good save with an empty session
    if (writeSaved(snap)) {
      setSaveStatus('saved');
      setSavedAt(Date.now());
    } else {
      setSaveStatus('failed');
    }
  }, []);

  // Save shortly after the student stops changing things
  useEffect(() => {
    if (!autosaveOn) return;
    const timer = window.setTimeout(saveNow, 1500);
    return () => window.clearTimeout(timer);
  }, [snapshot, autosaveOn, saveNow]);

  // Save right away when the tab is hidden or closed, so a quick close doesn't lose the last change
  useEffect(() => {
    if (!autosaveOn) return;
    const flush = () => saveNow();
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [autosaveOn, saveNow]);

  // Only warn on leaving when the browser can't save (otherwise leaving is safe)
  useEffect(() => {
    if (saveStatus !== 'failed') return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!hasWork(snapshotRef.current)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveStatus]);

  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const masterRef = useRef(master);
  masterRef.current = master;

  // When non-null, the speakers play this mix instead of the console (blind A/B listening).
  const auditionRef = useRef<MixState | null>(null);

  const applyAudition = useCallback((mix: MixState | null) => {
    auditionRef.current = mix;
    const target = mix || { channels: channelsRef.current, master: masterRef.current };
    audioEngine.updateAllChannels(target.channels);
    audioEngine.updateMaster(target.master);
  }, []);

  // Load a whole mix into the console (and the speakers)
  const loadMixIntoConsole = useCallback((mix: MixState) => {
    channelsRef.current = mix.channels;
    masterRef.current = mix.master;
    setChannels(mix.channels);
    setMaster(mix.master);
    auditionRef.current = null;
    audioEngine.updateAllChannels(mix.channels);
    audioEngine.updateMaster(mix.master);
  }, []);

  useEffect(() => {
    // Learn decides for itself what plays (Channel 1 alone, or the whole band on the SOLO step)
    if (activeTab !== 'learn') audioEngine.setIsolatedChannel(null);

    if (activeTab === 'scenarios') {
      const currentSc = SCENARIOS.find(s => s.id === activeScenarioId) || SCENARIOS[0];
      audioEngine.setCondenserChannel(currentSc.condenserChannel ?? null);
      handleApplyScenarioState(currentSc.setupState);
    } else {
      audioEngine.setCondenserChannel(null);
    }
  }, [activeTab, activeScenarioId]);

  // Download the song only once a tab that plays it is open: an EQ Wizard assignment (which has its own
  // short clips) skips about 6 MB. The very first tab is a placeholder: the app moves to Learn or the
  // assignment's first part right away (see "An assignment link opens" below).
  const settledRef = useRef(false);
  useEffect(() => {
    if (!settledRef.current) {
      settledRef.current = true;
      return;
    }
    if (activeTab !== 'eqwizard' && activeTab !== 'grades') audioEngine.ensureSong();
  }, [activeTab]);

  // In Challenges, fetch the open Match the Mix song quietly once the current song is in, so it's (nearly) there
  // when the student gets to it. Only into the browser's own cache: nothing extra is kept in memory.
  useEffect(() => {
    if (!isChallengeTab(activeTab) || songLoad.loading) return;
    const next = assignedReferences.find(p => !isMatchDone(matchScores, matchRounds, p.id) && p.songId !== songIdRef.current);
    if (!next) return;
    const t = window.setTimeout(() => audioEngine.prefetchSong(next.songId), 1500);
    return () => window.clearTimeout(t);
  }, [activeTab, songLoad.loading, currentSongId, matchRounds]);

  // Initialize engine on mount
  useEffect(() => {
    audioEngine.onLoadProgress = (state) => setSongLoad(state);
    audioEngine.onDurationChange = (dur) => setDuration(dur);
    audioEngine.init();
    channels.forEach((ch, idx) => audioEngine.updateChannel(idx, ch));
    audioEngine.updateMaster(master);
    setDuration(audioEngine.loopDuration);
  }, []);

  // Real-time animation loop for meters & playback scrubber
  useEffect(() => {
    let animId: number;
    let frame = 0;
    const updateLoop = () => {
      if (!audioEngine.isPlaying) {
        publishMeters(null);
      } else {
        const levels = audioEngine.getMeterLevels(channelsRef.current.some(c => c.soloPfl));
        // Lights at half the screen's rate still look instant, and cost half as much
        if (++frame % 2 === 0) publishMeters(levels, audioEngine.getCurrentTime());
      }
      animId = requestAnimationFrame(updateLoop);
    };
    animId = requestAnimationFrame(updateLoop);
    return () => cancelAnimationFrame(animId);
  }, []);

  // Touching the console always means "I want to hear MY mix", so it ends any A/B audition.
  const endAuditionForEdit = () => {
    if (auditionRef.current) {
      auditionRef.current = null;
      setMatchListening('B');
      audioEngine.updateMaster(masterRef.current);
    }
  };

  const handleUpdateChannel = useCallback((index: number, newSettings: ChannelSettings) => {
    const next = [...channelsRef.current];
    next[index] = newSettings;
    channelsRef.current = next;
    setChannels(next);
    endAuditionForEdit();
    audioEngine.updateAllChannels(next);
  }, []);

  const handleUpdateMaster = useCallback((newSettings: MasterSettings) => {
    masterRef.current = newSettings;
    setMaster(newSettings);
    endAuditionForEdit();
    audioEngine.updateAllChannels(channelsRef.current);
    audioEngine.updateMaster(newSettings);
  }, []);

  // Transport actions
  const handlePlay = () => {
    audioEngine.play(getPlayTime());
    setIsPlaying(true);
  };

  const handlePause = () => {
    audioEngine.pause();
    setIsPlaying(false);
  };

  const handleStop = () => {
    audioEngine.stop();
    setIsPlaying(false);
    setPlayTime(0);
  };

  const handleSeek = (time: number) => {
    setPlayTime(time);
    audioEngine.seek(time);
  };

  // Song switching (keeps every knob where it is, renames channels to match the new stems)
  const handleSelectSong = async (songId: string) => {
    songIdRef.current = songId;
    setCurrentSongId(songId);
    setPlayTime(0);
    const song = BUILTIN_SONGS.find(s => s.id === songId);
    if (song) {
      const renamed = channelsRef.current.map((ch, idx) => ({
        ...ch,
        name: song.stems[idx]?.name || ch.name,
        type: song.stems[idx]?.type || ch.type
      }));
      channelsRef.current = renamed;
      setChannels(renamed);
    }
    await audioEngine.loadSong(songId);
    setDuration(audioEngine.loopDuration);
  };

  // Custom stem file dropping per channel
  const handleLoadCustomStem = async (channelIndex: number, file: File) => {
    try {
      const buffer = await audioEngine.decodeAudioFile(file);
      audioEngine.loadCustomStem(channelIndex, buffer);
      setDuration(audioEngine.loopDuration);
      const next = [...channelsRef.current];
      next[channelIndex] = { ...next[channelIndex], name: file.name.replace(/\.[^/.]+$/, '').slice(0, 16) };
      channelsRef.current = next;
      setChannels(next);
    } catch (e) {
      console.error("Failed to decode audio stem file:", e);
    }
  };

  // Custom multitrack dropzone (loads up to 6 audio stems simultaneously)
  const handleLoadCustomMultitrack = async (files: FileList) => {
    const count = Math.min(files.length, 6);
    for (let i = 0; i < count; i++) {
      const file = files[i];
      try {
        const buffer = await audioEngine.decodeAudioFile(file);
        audioEngine.loadCustomStem(i, buffer);
        const next = [...channelsRef.current];
        next[i] = { ...next[i], name: file.name.replace(/\.[^/.]+$/, '').slice(0, 16) };
        channelsRef.current = next;
        setChannels(next);
      } catch (e) {
        console.error("Error loading multitrack stem:", e);
      }
    }
    setDuration(audioEngine.loopDuration);
  };

  // Apply scenario state (resets mixer to clean defaults first, then applies scenario overrides).
  // Scenarios are written for Card Game's channel layout (Vocals on Ch 6, etc.).
  const handleApplyScenarioState = (setup: ScenarioItem['setupState']) => {
    const songId = setup.songId || DEFAULT_SONG_ID;
    if (songId !== songIdRef.current) {
      handleSelectSong(songId);
    }

    const nextChannels = makeDefaultChannels(songId);
    if (setup.channels) {
      setup.channels.forEach((override) => {
        const idx = nextChannels.findIndex(c => c.id === override.id);
        if (idx !== -1) {
          nextChannels[idx] = { ...nextChannels[idx], ...override } as ChannelSettings;
        }
      });
    }
    const nextMaster = { ...makeDefaultMaster(), ...(setup.master || {}) };
    loadMixIntoConsole({ channels: nextChannels, master: nextMaster });
  };

  // ---------- Match the Mix ----------
  const openMatchProfile = (profile: ReferenceProfile) => {
    // Park the mix for the reference we're leaving so the student can come back to it
    if (matchProfileId) {
      matchWorkRef.current[matchProfileId] = { channels: channelsRef.current, master: masterRef.current };
    }
    if (profile.songId !== songIdRef.current) {
      handleSelectSong(profile.songId);
    }
    const saved = matchWorkRef.current[profile.id];
    loadMixIntoConsole(saved || { channels: makeDefaultChannels(profile.songId), master: makeDefaultMaster() });
    setMatchProfileId(profile.id);
    setMatchListening('B');
  };

  /** Start the current reference over from a fresh, zeroed console (the best score is kept). */
  const restartMatchProfile = () => {
    const profile = REFERENCE_PROFILES.find(p => p.id === matchProfileId);
    if (!profile) return;
    delete matchWorkRef.current[profile.id];
    loadMixIntoConsole({ channels: makeDefaultChannels(profile.songId), master: makeDefaultMaster() });
    setMatchListening('B');
  };

  const handleMatchListen = (which: 'A' | 'B') => {
    const profile = REFERENCE_PROFILES.find(p => p.id === matchProfileId);
    if (!profile) return;
    setMatchListening(which);
    applyAudition(which === 'A' ? buildReferenceMix(profile) : null);
  };

  // ---------- My Mix ----------
  const openMyMix = () => {
    if (myMix) {
      if (myMix.songId !== songIdRef.current) handleSelectSong(myMix.songId);
      loadMixIntoConsole({ channels: myMix.channels, master: myMix.master });
    } else {
      // A new My Mix shouldn't inherit the song another challenge picked (Match the Mix, What Changed?):
      // start on the default song; the student can still pick another from the song menu.
      const songId = activeTab === 'match' || activeTab === 'whatchanged' ? DEFAULT_SONG_ID : songIdRef.current;
      if (songId !== songIdRef.current) handleSelectSong(songId);
      const fresh = { channels: makeDefaultChannels(songId), master: makeDefaultMaster() };
      loadMixIntoConsole(fresh);
      setMyMix({ songId, ...fresh, explanation: '' });
    }
  };

  // Keep My Mix in sync with the console while the student is working on it
  useEffect(() => {
    if (activeTab !== 'mymix') return;
    setMyMix(prev => (prev ? { ...prev, channels, master, songId: currentSongId } : prev));
  }, [activeTab, channels, master, currentSongId]);

  // Teacher: listen to a student's submitted My Mix
  const handleListenToStudentMix = (mix: MyMix) => {
    if (isPlaying) handlePause();
    if (mix.songId !== songIdRef.current) handleSelectSong(mix.songId);
    loadMixIntoConsole({ channels: mix.channels, master: mix.master });
    setActiveTab('console');
  };

  // ---------- Teacher Tools: bring in a student's code (another computer, or a cleared browser) ----------
  // Adds the code's work to what's here, keeping the best score of each level. Teacher-only on purpose: a
  // student-facing restore box would make copying a classmate's work easy.
  const [broughtInName, setBroughtInName] = useState<string | null>(null);
  const handleBringInCode = (sub: StudentSubmission): string => {
    const sc = sub.scores;
    const maxMerge = <K extends string | number>(a: Record<K, number>, b: Record<K, number>) => {
      const out = { ...a } as Record<K, number>;
      for (const [k, v] of Object.entries(b) as [K, number][]) out[k] = Math.max(Number(out[k]) || 0, Number(v) || 0);
      return out;
    };
    setScenariosCompleted((prev) => maxMerge(prev, sc.scenarios));
    if (sc.whatChanged > 0 || sc.whatChangedDone) {
      setWhatChangedBest((prev) => Math.max(prev, sc.whatChanged));
      setWhatChangedFinished(true);
    }
    setMatchScores((prev) => maxMerge(prev, sc.matchScores));
    setMatchRounds((prev) => {
      const out = { ...prev };
      for (const [id, r] of Object.entries(sc.matchRounds ?? {})) if (!out[id] || r.final) out[id] = r;
      return out;
    });
    if (sc.learnSteps?.length) setLearnSteps((prev) => [...new Set([...prev, ...sc.learnSteps!])].sort((a, b) => a - b));
    if (sc.eqWizard) {
      const eq = sc.eqWizard;
      setEqScores((prev) => {
        const out = { ...prev };
        for (const sec of Object.keys(out) as EqSectionId[]) out[sec] = out[sec].map((v, i) => Math.max(v, eq[sec]?.[i] ?? -1));
        return out;
      });
      const meta = sc.eqMeta;
      if (meta)
        setEqMeta((prev) => {
          const out = { ...prev };
          for (const sec of Object.keys(out) as EqSectionId[])
            out[sec] = {
              tries: out[sec].tries.map((t, i) => Math.max(t, meta[sec]?.tries[i] ?? 0)),
              secs: out[sec].secs.map((t, i) => (t >= 0 ? t : meta[sec]?.secs[i] ?? -1)),
            };
          return out;
        });
    }
    // A My Mix that was only opened here (an assignment link can open straight onto it) doesn't count as work.
    const keepMine = !!myMix && myMixHasWork(myMix);
    if (sub.myMix && !keepMine) setMyMix(sub.myMix);
    setBroughtInName(sub.student.name || null);
    const levels = Object.keys(sc.scenarios).length + Object.keys(sc.matchScores).length;
    return `Done. ${sub.student.name || 'The student'}'s work is on this computer now (${levels} scenario and match score${levels === 1 ? '' : 's'}${sc.learnSteps?.length ? `, Learn ${sc.learnSteps.length}/${LEARN_STEPS}` : ''}${sub.myMix && !keepMine ? ', and their My Mix' : ''}). They keep going from here.${sub.myMix && keepMine ? ' Their My Mix was NOT brought in, because this computer already has one with work in it.' : ''}`;
  };

  // ---------- Restore / start fresh ----------
  const handleRestore = () => {
    if (!restoreOffer) return;
    const saved = restoreOffer.snapshot;
    setScenariosCompleted(saved.scenarios);
    setWhatChangedBest(saved.whatChangedBest);
    setWhatChangedFinished(saved.whatChangedFinished);
    setMatchScores(saved.matchScores);
    setMatchRounds(saved.matchRounds);
    setLearnSteps(saved.learnSteps);
    setEqScores(saved.eqScores);
    setEqMeta(saved.eqMeta);
    setMyMix(saved.myMix);
    // An assignment link can open straight onto My Mix: put the restored mix on the console
    if (saved.myMix && activeTab === 'mymix') {
      if (saved.myMix.songId !== songIdRef.current) handleSelectSong(saved.myMix.songId);
      loadMixIntoConsole({ channels: saved.myMix.channels, master: saved.myMix.master });
    }
    setSavedAt(restoreOffer.savedAt);
    setSaveStatus('saved');
    setRestoreOffer(null);
  };

  // Start Fresh leaves the old save in the browser until this visit's first save replaces it, so a
  // mis-click can be undone (see the Undo bar).
  const [setAside, setSetAside] = useState<typeof restoreOffer>(null);
  const handleStartFresh = () => {
    setSetAside(restoreOffer);
    setRestoreOffer(null);
  };
  const handleUndoFresh = () => {
    if (!setAside) return;
    setRestoreOffer(setAside);
    setSetAside(null);
  };
  useEffect(() => {
    if (setAside && saveStatus === 'saved' && savedAt && savedAt > setAside.savedAt) setSetAside(null);
  }, [setAside, saveStatus, savedAt]);

  // ---------- Tabs ----------
  const handleSelectTab = (requested: TabId | 'challenges') => {
    const tab: TabId = requested === 'challenges' ? lastChallengeTab : requested;
    if (tab === activeTab) return;
    if (isChallengeTab(tab) && !assignment.items.includes(tab)) return; // not part of this assignment
    if (tab === 'eqwizard' && visibleEqSections.length === 0) return;
    if (isChallengeTab(tab)) setLastChallengeTab(tab);
    if (isPlaying) {
      handlePause();
    }

    // Leaving a tab
    if (activeTab === 'match' && matchProfileId) {
      matchWorkRef.current[matchProfileId] = { channels: channelsRef.current, master: masterRef.current };
    }
    if (activeTab === 'match' || activeTab === 'whatchanged') {
      applyAudition(null);
      setMatchListening('B');
    }
    if (activeTab === 'learn') {
      // Learn has its own console and song, so its practice moves (SOLO left on, a panned channel...) stay in Learn
      const before = beforeLearnRef.current;
      beforeLearnRef.current = null;
      loadMixIntoConsole(before ?? { channels: makeDefaultChannels(DEFAULT_SONG_ID), master: makeDefaultMaster() });
      // Back to the song from before. This also drops Learn's test noise, so it runs even when the song is the same.
      // Tabs that pick their own song skip straight to it, to save a download.
      const ownSong =
        tab === 'scenarios' ? DEFAULT_SONG_ID
        : tab === 'whatchanged' ? WHAT_CHANGED_SONG_ID
        : tab === 'match' ? (assignedReferences.find(p => p.id === matchProfileId) || assignedReferences[0] || REFERENCE_PROFILES[0]).songId
        : tab === 'mymix' && myMix ? myMix.songId
        : before?.songId ?? DEFAULT_SONG_ID;
      handleSelectSong(ownSong);
    }

    // Entering a tab
    if (tab === 'learn') {
      // Learn is written around Card Game's drums, whatever song was open
      beforeLearnRef.current = { channels: channelsRef.current, master: masterRef.current, songId: songIdRef.current };
      if (songIdRef.current !== DEFAULT_SONG_ID) handleSelectSong(DEFAULT_SONG_ID);
      loadMixIntoConsole({ channels: makeDefaultChannels(DEFAULT_SONG_ID), master: makeDefaultMaster() });
    } else if (tab === 'scenarios') {
      // Set the problem up before the screen opens. Otherwise the console from the last tab gets checked
      // first, and guitars already panned apart "solve" the first scenario on their own.
      handleApplyScenarioState((SCENARIOS.find(s => s.id === activeScenarioId) || SCENARIOS[0]).setupState);
    } else if (tab === 'whatchanged') {
      if (songIdRef.current !== WHAT_CHANGED_SONG_ID) handleSelectSong(WHAT_CHANGED_SONG_ID);
    } else if (tab === 'match') {
      const profile = assignedReferences.find(p => p.id === matchProfileId) || assignedReferences[0] || REFERENCE_PROFILES[0];
      const saved = matchWorkRef.current[profile.id];
      if (profile.songId !== songIdRef.current) handleSelectSong(profile.songId);
      loadMixIntoConsole(saved || { channels: makeDefaultChannels(profile.songId), master: makeDefaultMaster() });
      setMatchProfileId(profile.id);
      setMatchListening('B');
    } else if (tab === 'mymix') {
      openMyMix();
    }

    setActiveTab(tab);
  };

  // ---------- Assignment checklist (only for assignment links) ----------
  const showAssignment = !isEverything(assignment);
  const [eqSection, setEqSection] = useState<EqSectionId>(visibleEqSections[0] ?? 'freqid');
  const [eqOpen, setEqOpen] = useState<{ id: EqSectionId; n: number } | null>(null);
  const goEqSection = (id: EqSectionId) => {
    handleSelectTab('eqwizard');
    setEqSection(id);
    setEqOpen({ id, n: Date.now() });
  };
  const myMixWords = myMix?.explanation.trim() ? myMix.explanation.trim().split(/\s+/).length : 0;
  const counted = (done: number, total: number) => ({ done: done >= total, count: total > 1 ? `${done}/${total}` : undefined });
  const SHORT: Partial<Record<string, string>> = { learn: 'Learn', freqid: 'Tone ID', freqband: 'Band ID', freqtweak: 'Tweak' };
  const assignmentSteps: AssignmentStep[] = !showAssignment
    ? []
    : [
        ...ASSIGNMENT_ITEMS.filter(i => assignment.items.includes(i.id)).map((i): AssignmentStep => {
          const label = i.label.replace(' (Learn)', '');
          const base = { id: i.id, short: SHORT[i.id] ?? label, label };
          if (i.id === 'learn')
            return { ...base, ...counted(learnSteps.length, LEARN_STEPS), here: activeTab === 'learn', go: () => handleSelectTab('learn') };
          if (i.id === 'freqid' || i.id === 'freqband' || i.id === 'freqtweak') {
            const id = i.id;
            const lv = eqLevelIndexes[id];
            return {
              ...base,
              ...counted(lv.filter(l => eqScores[id][l] >= 0).length, lv.length),
              here: activeTab === 'eqwizard' && eqSection === id,
              go: () => goEqSection(id)
            };
          }
          const tab = i.id as ChallengeTabId;
          const status =
            tab === 'scenarios'
              ? counted(assignedScenarios.filter(sc => (scenariosCompleted[sc.id] || 0) >= 100).length, assignedScenarios.length)
              : tab === 'match'
                ? counted(assignedReferences.filter(p => isMatchDone(matchScores, matchRounds, p.id)).length, assignedReferences.length)
                : tab === 'whatchanged'
                  ? { done: whatChangedFinished }
                  : { done: myMixWords >= MY_MIX_MIN_WORDS };
          return { ...base, ...status, here: activeTab === tab, go: () => handleSelectTab(tab) };
        }),
        { id: 'turnin', short: 'Turn In', label: 'Turn it in', done: false, here: activeTab === 'grades', go: () => handleSelectTab('grades') }
      ];
  // Learn's last button: the next unfinished assigned part (or Turn In), when there is an assignment.
  const nextAfterLearn = assignmentSteps.find(st => st.id !== 'learn' && !st.done) ?? null;

  // After the last Match the Mix reference: the next unfinished assigned part, or My Mix.
  const nextPart = assignmentSteps.find(st => st.id !== 'match' && !st.done);
  const nextAfterMatch = nextPart
    ? { label: nextPart.short, go: nextPart.go }
    : showAssignment ? undefined : { label: 'My Mix', go: () => handleSelectTab('mymix') };

  // An assignment link opens straight onto its first part (Learn first, when it's assigned).
  // Without an assignment, open on Learn. (Done here, after the audio engine starts, so Learn's
  // test noise can load into Channel 1.)
  useEffect(() => {
    if (!isEverything(assignment) && assignmentSteps.length) assignmentSteps[0].go();
    else handleSelectTab('learn');
  }, []);

  // Global Spacebar hotkey for Play / Pause
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        if (activeTab === 'eqwizard') return; // EQ Wizard has its own play buttons
        e.preventDefault();
        if (isPlaying) {
          handlePause();
        } else {
          handlePlay();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPlaying, activeTab]);

  // Scenarios can grey out a channel's EQ when the fix is somewhere else
  const lockedEqChannelIds =
    activeTab === 'scenarios' ? (SCENARIOS.find(s => s.id === activeScenarioId) || SCENARIOS[0]).lockEqChannels ?? [] : [];

  // Helper to render the interactive audio console bay
  const renderConsoleBay = (title?: string, matchMode = false) => (
    <div id="audio-console-bay" className="w-full flex flex-col items-center mt-6">
      {title && (
        <div className="w-full max-w-6xl mb-3 flex flex-wrap items-center justify-between gap-1 px-2">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-meter-400 animate-pulse" />
            <span className="text-sm font-display font-bold text-meter-400 uppercase tracking-wider">
              {title}
            </span>
          </div>
        </div>
      )}
      {consoleView === 'analog' ? (
        <AnalogConsole
          channels={channels}
          master={master}
          onUpdateChannel={handleUpdateChannel}
          onUpdateMaster={handleUpdateMaster}
          onLoadCustomStem={handleLoadCustomStem}
          onOpenXRay={(channelId, channelName) => setXrayState({ isOpen: true, channelId, channelName })}
          matchMode={matchMode}
          lockedEqChannelIds={lockedEqChannelIds}
        />
      ) : (
        <DigitalConsole
          matchMode={matchMode}
          lockedEqChannelIds={lockedEqChannelIds}
          channels={channels}
          master={master}
          selectedChannelIndex={selectedDigitalChannelIndex}
          onSelectChannel={setSelectedDigitalChannelIndex}
          onUpdateChannel={handleUpdateChannel}
          onUpdateMaster={handleUpdateMaster}
          onOpenXRay={(channelId, channelName) => setXrayState({ isOpen: true, channelId, channelName })}
        />
      )}
      <GeqFoldout master={master} onUpdateMaster={handleUpdateMaster} />
    </div>
  );

  return (
    <div data-accent={tabAccent(activeTab)} className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col selection:bg-meter-500 selection:text-black">
      {/* Screen-reader announcements (see utils/announce.ts) */}
      <div id="sr-status" role="status" aria-live="polite" className="sr-only-live" />
      <TransportHeader
        currentSongId={currentSongId}
        onSelectSong={handleSelectSong}
        songLoading={songLoad.loading}
        songLoadProgress={songLoad.progress}
        isPlaying={isPlaying}
        duration={duration}
        onPlay={handlePlay}
        onPause={handlePause}
        onStop={handleStop}
        onSeek={handleSeek}
        consoleView={consoleView}
        onToggleConsoleView={setConsoleView}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        showChallenges={visibleChallenges.length > 0}
        showEqWizard={visibleEqSections.length > 0}
        onLoadCustomMultitrack={handleLoadCustomMultitrack}
        statusSlot={<SaveIndicator status={saveStatus} savedAt={savedAt} />}
      />

      {restoreOffer && (
        <RestorePrompt savedAt={restoreOffer.savedAt} onRestore={handleRestore} onStartFresh={handleStartFresh} />
      )}

      {setAside && !restoreOffer && <UndoFreshBar onUndo={handleUndoFresh} onDismiss={() => setSetAside(null)} />}

      {showAssignment && (
        <AssignmentBar title={assignment.title || 'Your assignment'} steps={assignmentSteps} />
      )}

      <main className="flex-1 p-4 flex flex-col justify-start">
        {/* CHALLENGES SUB-TABS */}
        {isChallengeTab(activeTab) && (
          <ChallengeTabs
            tabs={visibleChallenges}
            assignmentTitle={isEverything(assignment) && assignment.title ? assignment.title : ''}
            active={activeTab}
            onSelect={handleSelectTab}
            progress={{
              scenarios: {
                text: `${assignedScenarios.filter(sc => (scenariosCompleted[sc.id] || 0) >= 100).length}/${assignedScenarios.length} solved`,
                done: assignedScenarios.every(sc => (scenariosCompleted[sc.id] || 0) >= 100)
              },
              whatchanged: {
                text: whatChangedFinished ? `best ${whatChangedBest}/${WHAT_CHANGED_QUESTIONS}` : 'not tried',
                done: whatChangedFinished
              },
              match: {
                text: `${assignedReferences.filter(p => isMatchDone(matchScores, matchRounds, p.id)).length}/${assignedReferences.length} done`,
                done: assignedReferences.every(p => isMatchDone(matchScores, matchRounds, p.id))
              },
              mymix: (() => {
                const words = myMix?.explanation.trim() ? myMix.explanation.trim().split(/\s+/).length : 0;
                const done = words >= MY_MIX_MIN_WORDS;
                return { text: myMix ? (done ? 'ready' : 'in progress') : 'not started', done };
              })()
            }}
          />
        )}

        {/* LEARN */}
        {activeTab === 'learn' && (
          <div className="w-full flex flex-col items-center">
            <LearnMixer
              channels={channels}
              master={master}
              onUpdateChannel={handleUpdateChannel}
              onUpdateMaster={handleUpdateMaster}
                  onOpenFlow={(channelId, channelName) => setXrayState({ isOpen: true, channelId, channelName })}
              onToggleConsoleView={setConsoleView}
              isPlaying={isPlaying}
              onPlay={handlePlay}
              onPause={handlePause}
              onGoToConsole={() => handleSelectTab('console')}
              onGoToChallenges={
                // With an assignment link, Learn's last button goes to the next assigned part, not a default tab.
                nextAfterLearn ? nextAfterLearn.go : visibleChallenges.length ? () => handleSelectTab('challenges') : undefined
              }
              nextLabel={nextAfterLearn ? nextAfterLearn.short : undefined}
              completedLearnSteps={learnSteps}
              onStepComplete={(step) => setLearnSteps(prev => (prev.includes(step) ? prev : [...prev, step].sort((a, b) => a - b)))}
            />
          </div>
        )}

        {/* MIX CONSOLE (ANALOG / DIGITAL) */}
        {activeTab === 'console' && (
          <div className="w-full flex flex-col items-center">
            {/* First visit (no assignment, no Learn steps yet): point new students at Learn */}
            {isEverything(assignment) && learnSteps.length === 0 && !newHereDismissed && (
              <div className="w-full max-w-6xl flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-meter-500/40 bg-meter-500/10 px-4 py-3">
                <p className="flex-1 min-w-[14rem] font-mono text-[13px] text-zinc-200">
                  <strong className="text-meter-300">New here?</strong> Start with LEARN: 11 short steps on what each control does, then come back and mix.
                </p>
                <button
                  onClick={() => handleSelectTab('learn')}
                  className="px-4 py-2 rounded-lg bg-meter-500 hover:bg-meter-400 text-zinc-950 font-mono text-xs font-bold transition-colors"
                >
                  Start with LEARN ›
                </button>
                <button
                  onClick={() => setNewHereDismissed(true)}
                  aria-label="Hide this tip"
                  className="w-9 h-9 grid place-items-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 font-mono transition-colors"
                >
                  ✕
                </button>
              </div>
            )}
            {renderConsoleBay()}
          </div>
        )}

        {/* TROUBLESHOOTING SCENARIOS */}
        {activeTab === 'scenarios' && (
          <div className="w-full flex flex-col items-center">
            <ScenarioChallenges
              channels={channels}
              master={master}
              onApplyScenarioState={handleApplyScenarioState}
              onRecordScenarioScore={(scId, score) =>
                setScenariosCompleted(prev => ({ ...prev, [scId]: Math.max(prev[scId] || 0, score) }))
              }
              completedScenarios={scenariosCompleted}
              scenarios={assignedScenarios}
              initialScenarioId={activeScenarioId}
              onScenarioChange={setActiveScenarioId}
            >
              {renderConsoleBay("Fix it on the console")}
            </ScenarioChallenges>
          </div>
        )}

        {/* WHAT CHANGED? EAR TRAINING (no console on screen, so nothing gives the answer away) */}
        {activeTab === 'whatchanged' && (
          <div className="w-full flex flex-col items-center">
            <WhatChanged
              isPlaying={isPlaying}
              onPlay={handlePlay}
              onPause={handlePause}
              onAudition={applyAudition}
              bestScore={whatChangedBest}
              onFinish={(correct) => {
                setWhatChangedBest(prev => Math.max(prev, correct));
                setWhatChangedFinished(true);
              }}
            />
          </div>
        )}

        {/* MATCH THE MIX (BLIND A/B) */}
        {activeTab === 'match' && (
          <div className="w-full flex flex-col items-center">
            <MatchTheMix
              channels={channels}
              activeProfileId={matchProfileId}
              listening={matchListening}
              isPlaying={isPlaying}
              songLoading={songLoad.loading}
              songLoadProgress={songLoad.progress}
              matchScores={matchScores}
              matchRounds={matchRounds}
              profiles={assignedReferences}
              onStartProfile={openMatchProfile}
              onStartOver={restartMatchProfile}
              onListen={handleMatchListen}
              onPlay={handlePlay}
              onPause={handlePause}
              onCheck={(id, score) => {
                setMatchScores(prev => ({ ...prev, [id]: Math.max(prev[id] || 0, score) }));
                setMatchRounds(prev => ({ ...prev, [id]: { check: score, final: false } }));
              }}
              onFinalize={(id, score) => {
                setMatchScores(prev => ({ ...prev, [id]: Math.max(prev[id] || 0, score) }));
                setMatchRounds(prev => ({ ...prev, [id]: { check: prev[id]?.check ?? score, final: true } }));
              }}
              nextPart={nextAfterMatch}
            />
            {renderConsoleBay("Your Mix (B) — Match the Reference by Ear", true)}
          </div>
        )}

        {/* MY MIX (CREATIVE PROJECT) */}
        {activeTab === 'mymix' && myMix && (
          <div className="w-full flex flex-col items-center">
            <MyMixPanel
              songId={currentSongId}
              explanation={myMix.explanation}
              onExplanationChange={(text) => setMyMix(prev => (prev ? { ...prev, explanation: text } : prev))}
              onStartOver={() => loadMixIntoConsole({ channels: makeDefaultChannels(currentSongId), master: makeDefaultMaster() })}
              isPlaying={isPlaying}
              onPlay={handlePlay}
              onPause={handlePause}
            />
            {renderConsoleBay("My Mix — Make It Sound the Way You Want")}
          </div>
        )}

        {/* EQ WIZARD (frequency ear training) */}
        {activeTab === 'eqwizard' && (
          <Suspense fallback={<TabLoading />}>
          <EqWizard
            sections={visibleEqSections}
            levelIndexes={eqLevelIndexes}
            section={eqSection}
            onSectionChange={setEqSection}
            openRequest={eqOpen}
            assignmentTitle={isEverything(assignment) && assignment.title ? assignment.title : ''}
            scores={eqScores}
            onRecord={(section, level, pct, seconds) => {
              const prevBest = eqScores[section][level];
              setEqScores(prev => {
                const next = { ...prev, [section]: [...prev[section]] };
                next[section][level] = Math.max(prev[section][level], pct);
                return next;
              });
              // Count the try; keep the time of the best run (a tie goes to the faster run)
              setEqMeta(prev => {
                const tries = [...prev[section].tries];
                const secs = [...prev[section].secs];
                tries[level] += 1;
                if (pct > prevBest || (pct === prevBest && (secs[level] < 0 || seconds < secs[level]))) secs[level] = seconds;
                return { ...prev, [section]: { tries, secs } };
              });
            }}
          />
          </Suspense>
        )}

        {/* GRADE REPORT & TEACHER BATCH GRADING */}
        {activeTab === 'grades' && (
          <Suspense fallback={<TabLoading />}>
          <GradeReport
            scenariosCompleted={scenariosCompleted}
            whatChangedBest={whatChangedBest}
            whatChangedFinished={whatChangedFinished}
            matchScores={matchScores}
            matchRounds={matchRounds}
            learnSteps={learnSteps}
            myMix={myMix}
            eqScores={eqScores}
            eqMeta={eqMeta}
            assignment={assignment}
            assignmentSteps={assignmentSteps}
            onListenToMix={handleListenToStudentMix}
            onBringInCode={handleBringInCode}
            broughtInName={broughtInName}
          />
          </Suspense>
        )}
      </main>

      <SignalFlowXRay
        isOpen={xrayState.isOpen}
        onClose={() => setXrayState(prev => ({ ...prev, isOpen: false }))}
        channelId={xrayState.channelId}
        channelName={xrayState.channelName}
        channelSettings={channels.find(c => c.id === xrayState.channelId)}
      />
    </div>
  );
}
