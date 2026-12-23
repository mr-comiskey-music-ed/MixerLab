import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, checkScenario } from '../src/utils/scenarios';
import { REFERENCE_PROFILES, buildReferenceMix, matchScore } from '../src/utils/matchMix';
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
