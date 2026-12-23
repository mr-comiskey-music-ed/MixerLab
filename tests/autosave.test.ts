import test from 'node:test';
import assert from 'node:assert/strict';
import { hasWork, loadSaved, writeSaved, type WorkSnapshot } from '../src/utils/autosave';
import { emptyEqMeta, emptyEqScores } from '../src/types/audio';
import { makeDefaultChannels, makeDefaultMaster } from '../src/utils/mixDefaults';

const KEY = 'mixerlab:v1:autosave';
const blank = (): WorkSnapshot => ({
  scenarios: {}, whatChangedBest: 0, whatChangedFinished: false, matchScores: {}, matchRounds: {}, learnSteps: [], eqScores: emptyEqScores(), eqMeta: emptyEqMeta(), myMix: null
});

test('work comes back exactly as it was saved', () => {
  const eq = emptyEqScores();
  eq.freqtweak[3] = 72;
  const channels = makeDefaultChannels('song2');
  channels[0].faderLevel = -6;
  channels[3].mute = true;
  const master = { ...makeDefaultMaster(), fxType: 'hall' as const, geqMode: '10' as const, geq10: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1] };
  const snap: WorkSnapshot = {
    ...blank(), scenarios: { 2: 100 }, whatChangedBest: 5, whatChangedFinished: true, matchScores: { ref_rock: 44 }, matchRounds: { ref_rock: { check: 40, final: true } }, learnSteps: [1, 2], eqScores: eq,
    myMix: { songId: 'song2', channels, master, explanation: 'my own words' }
  };
  assert.equal(writeSaved(snap), true);
  assert.deepEqual(loadSaved()?.snapshot, snap);
});

test('an empty session is never offered back, and never counts as work', () => {
  assert.equal(hasWork(blank()), false);
  assert.equal(hasWork({ ...blank(), myMix: { songId: 'song1', channels: makeDefaultChannels('song1'), master: makeDefaultMaster(), explanation: '' } }), false);
  writeSaved(blank());
  assert.equal(loadSaved(), null);
});

test('damaged or strange saves never crash the app', () => {
  for (const bad of ['', '{', '[]', 'null', '{"v":99,"data":{}}', '{"v":1,"data":{"scenarios":"x","myMix":{"songId":"nope"},"learnSteps":[99,"a"],"eqScores":5}}']) {
    window.localStorage.setItem(KEY, bad);
    assert.equal(loadSaved(), null, bad);
  }
  window.localStorage.setItem(KEY, '{"v":1,"data":{"whatChangedBest":9e9,"learnSteps":[1,99],"scenarios":{"1":100}}}');
  assert.deepEqual(loadSaved()?.snapshot.learnSteps, [1]);
});

test('a browser that blocks saving is reported, not hidden', () => {
  const real = window.localStorage.setItem;
  window.localStorage.setItem = () => { throw new Error('blocked'); };
  assert.equal(writeSaved(blank()), false);
  window.localStorage.setItem = real;
});

test('the save has no place for a student name', () => {
  writeSaved({ ...blank(), learnSteps: [1], student: { name: 'Zoë D' }, studentName: 'Zoë D' } as unknown as WorkSnapshot);
  const kept = Object.keys(loadSaved()!.snapshot).sort();
  assert.deepEqual(kept, Object.keys(blank()).sort());
});
