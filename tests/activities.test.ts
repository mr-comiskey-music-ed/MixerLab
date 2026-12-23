import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, checkScenario } from '../src/utils/scenarios';
import { REFERENCE_PROFILES, buildReferenceMix, finalMatchScore, judgeMatch, matchScore } from '../src/utils/matchMix';
import { WHAT_CHANGED_QUESTIONS, WHAT_CHANGED_SONG_ID, buildQuestionMixes, generateQuestions, isCorrect } from '../src/utils/whatChanged';
import { makeDefaultChannels, makeDefaultMaster } from '../src/utils/mixDefaults';
import { ChannelSettings, MasterSettings } from '../src/types/audio';

const setUp = (id: number) => {
  const sc = SCENARIOS.find((s) => s.id === id)!;
  const channels = makeDefaultChannels('song1').map((c) => ({ ...c, ...(sc.setupState.channels?.find((x) => x.id === c.id) ?? {}) })) as ChannelSettings[];
  return { sc, channels, master: { ...makeDefaultMaster(), ...(sc.setupState.master ?? {}) } as MasterSettings };
};

test('no scenario is already solved when it opens', () => {
  for (const s of SCENARIOS) {
    const { sc, channels, master } = setUp(s.id);
    assert.equal(checkScenario(sc, channels, master).passed, false, s.title);
  }
});

test('silencing a part never counts as fixing it', () => {
  for (const s of SCENARIOS) {
    const { sc, channels, master } = setUp(s.id);
    for (let i = 0; i < 6; i++) {
      for (const off of [{ gain: -60 }, { mute: true }, { faderLevel: -60 }]) {
        const muted = channels.map((c, k) => (k === i ? { ...c, ...off } : c));
        assert.equal(checkScenario(sc, muted, master).passed, false, `${s.title}: channel ${i + 1} ${JSON.stringify(off)}`);
      }
    }
  }
});

test('Match the Mix: an untouched console is 0%, the reference itself is 100%', () => {
  for (const p of REFERENCE_PROFILES) {
    assert.equal(matchScore(p, makeDefaultChannels(p.songId)), 0, p.name);
    assert.equal(matchScore(p, buildReferenceMix(p).channels), 100, p.name);
  }
});

test('What Changed?: one right answer, a real change, and no giveaway', () => {
  const channels = makeDefaultChannels(WHAT_CHANGED_SONG_ID);
  for (let run = 0; run < 300; run++) {
    const qs = generateQuestions(channels, WHAT_CHANGED_SONG_ID);
    assert.equal(qs.length, WHAT_CHANGED_QUESTIONS);
    for (const q of qs) {
      assert.equal(q.options.filter((_, i) => isCorrect(q, i)).length, 1);
      // 2 parts x 2 changes: every part and every change appears twice, so nothing stands out
      assert.equal(new Set(q.options.map((o) => o.channelIdx)).size, 2);
      assert.equal(new Set(q.options.map((o) => o.changeId)).size, 2);
      const { before, after } = buildQuestionMixes(WHAT_CHANGED_SONG_ID, q);
      assert.notDeepEqual(after.channels[q.channelIdx], before.channels[q.channelIdx]);
    }
  }
});

test('Match the Mix: a few big changes, mostly panning, with EQ only where that part has sound', () => {
  for (const p of REFERENCE_PROFILES) {
    const n = (k: string) => p.changes.filter((c) => c.kind === k).length;
    assert.ok(p.changes.length <= 6, p.name);
    assert.ok(n('pan') >= 3 && n('pan') > n('eqLow') + n('eqHigh'), p.name);
    for (const c of p.changes) {
      if (c.kind === 'pan') assert.ok(Math.abs(c.value) >= 0.4, p.name);
      if (c.kind === 'fader') assert.ok(Math.abs(c.value) >= 5, p.name);
      if (c.kind === 'eqLow' || c.kind === 'eqHigh') {
        assert.ok(Math.abs(c.value) >= 8, p.name);
        assert.ok(p.audibleEq.some((e) => e.channelId === c.channelId && e.kind === c.kind), `${p.name}: EQ nobody can hear`);
      }
    }
  }
});

test('Match the Mix: faders count by balance, and only moves you can hear cost points', () => {
  for (const p of REFERENCE_PROFILES) {
    const ref = buildReferenceMix(p).channels;
    assert.equal(matchScore(p, ref.map((c) => ({ ...c, faderLevel: c.faderLevel - 3 }))), 100, `${p.name}: all faders 3 dB down`);
    const hears = (id: number) => p.audibleEq.some((e) => e.channelId === id && e.kind === 'eqLow');
    assert.equal(matchScore(p, ref.map((c) => (hears(c.id) ? c : { ...c, eqLow: -12 }))), 100, `${p.name}: LOW cut on parts with no lows`);
    assert.ok(matchScore(p, ref.map((c) => ({ ...c, pan: 1 }))) < 80, `${p.name}: everything hard right`);
    assert.ok(matchScore(p, ref.map((c) => ({ ...c, mute: true }))) === 0, `${p.name}: all muted`);
  }
});

test('Match the Mix: work after the check earns 75%, and never lowers the score', () => {
  assert.equal(finalMatchScore(100, 60), 90);
  assert.equal(finalMatchScore(60, 60), 60);
  assert.equal(finalMatchScore(20, 60), 60);
  const p = REFERENCE_PROFILES[0];
  assert.equal(judgeMatch(p, buildReferenceMix(p).channels).changes.filter((c) => c.right).length, p.changes.length);
});
