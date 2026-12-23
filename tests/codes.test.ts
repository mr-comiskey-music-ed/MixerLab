import test from 'node:test';
import assert from 'node:assert/strict';
import { StudentSubmission, emptyEqMeta, emptyEqScores } from '../src/types/audio';
import { brokenCodeNames, countCodes, decodeSubmission, encodeSubmission, extractCodes, findBrokenCodes } from '../src/utils/submissionCodec';
import { computeGrade, EVERYTHING, itemsToLetters } from '../src/utils/assignment';
import { makeDefaultChannels, makeDefaultMaster } from '../src/utils/mixDefaults';
import oldCodes from './fixtures/old-codes.json';

const channels = makeDefaultChannels('song1');
channels[2].pan = -0.5;
channels[5].eqMid = 4;
const eq = emptyEqScores();
eq.freqid[0] = 88;
const meta = emptyEqMeta();
meta.freqid.tries[0] = 2;
meta.freqid.secs[0] = 140;
const work: StudentSubmission = {
  timestamp: '2026-12-01T15:00:00.000Z',
  student: { name: 'Zoë D' },
  scores: {
    scenarios: { 1: 100, 4: 100 },
    whatChanged: 0,
    whatChangedDone: true,
    matchScores: { ref_free: 71 },
    matchRounds: { ref_free: { check: 60, final: true }, ref_rock: { check: 30, final: false } },
    learnCompleted: false,
    learnSteps: [1, 2, 3],
    totalPercentage: 0,
    eqWizard: eq,
    eqMeta: meta
  },
  myMix: { songId: 'song1', channels, master: makeDefaultMaster(), explanation: 'I moved the guitars left — “wide” & warm 🎸' },
  assignment: { letters: itemsToLetters(EVERYTHING.items), title: 'Unit 2' }
};

for (const old of oldCodes) {
  test(`an old code still opens: ${old.format}, ${old.name}`, async () => {
    const d = await decodeSubmission(old.code);
    assert.ok(d, 'the code can no longer be read');
    assert.equal(d.isValid, true);
    const s = d.submission;
    assert.equal(s.student.name, old.name);
    assert.deepEqual(JSON.parse(JSON.stringify(s.scores.scenarios)), old.scenarios);
    assert.deepEqual(s.scores.matchScores, old.matchScores);
    assert.deepEqual(s.scores.learnSteps ?? null, old.learnSteps);
    assert.equal(s.scores.whatChanged, old.whatChanged);
    assert.equal(s.myMix?.explanation ?? '', old.myMixWords);
    const g = computeGrade(s.scores, s.myMix, EVERYTHING);
    assert.deepEqual(Object.fromEntries(g.parts.filter((p) => p.started).map((p) => [p.id, [p.done, p.percent]])), old.parts);
    assert.equal(g.total, old.total);
  });
}

test('everything a student did survives the trip through a code', async () => {
  const code = await encodeSubmission(work);
  const d = await decodeSubmission(code);
  assert.ok(d?.isValid);
  const { scores, myMix, student, assignment } = d.submission;
  assert.equal(student.name, 'Zoë D');
  assert.equal(assignment?.title, 'Unit 2');
  assert.deepEqual(scores.scenarios, work.scores.scenarios);
  assert.deepEqual(scores.matchScores, work.scores.matchScores);
  assert.deepEqual(scores.matchRounds, work.scores.matchRounds);
  assert.deepEqual(scores.learnSteps, [1, 2, 3]);
  assert.equal(scores.whatChangedDone, true, 'a finished What Changed? with 0 right must still count as finished');
  assert.deepEqual(scores.eqWizard, eq);
  assert.deepEqual(scores.eqMeta, meta);
  assert.equal(myMix?.explanation, work.myMix!.explanation);
  assert.equal(myMix?.channels[2].pan, -0.5);
  assert.equal(myMix?.channels[5].eqMid, 4);
});

test('a code changed by hand is caught, and a cut-off one is refused', async () => {
  const code = await encodeSubmission(work);
  const last = code.at(-1) === '0' ? '1' : '0';
  assert.equal((await decodeSubmission(code.slice(0, -1) + last))?.isValid, false);
  assert.equal(await decodeSubmission(code.slice(0, 60)), null);
  assert.equal(await decodeSubmission('hello'), null);
});

test('a whole pasted Classroom page gives every code, and names the student whose code is broken', async () => {
  const code = await encodeSubmission(work);
  const page = [
    'Ana Q', 'Turned in', 'Dec 18, 9:41 AM', oldCodes[0].code, 'Add private comment…',
    'Ben R', 'Turned in late', `here is my code: ${code}`, 'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/edit',
    'Cy T', 'Turned in', 'Dec 18, 9:50 AM', code.slice(0, 70), 'Dee V', 'Turned in', code
  ].join('\n');
  assert.deepEqual(extractCodes(page).filter((c) => c.startsWith('ML3')), [oldCodes[0].code, code]);
  assert.equal(countCodes(page).get(code), 2, 'the same code from two students is counted twice');
  assert.equal(findBrokenCodes(page).length, 1);
  assert.deepEqual([...brokenCodeNames(page).values()], ['Cy T']);
});
