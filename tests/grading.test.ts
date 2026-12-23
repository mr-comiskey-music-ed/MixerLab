import test from 'node:test';
import assert from 'node:assert/strict';
import { StudentSubmission, emptyEqScores } from '../src/types/audio';
import { Assignment, buildAssignmentLink, computeGrade, EVERYTHING, readAssignmentFromUrl } from '../src/utils/assignment';
import { makeDefaultChannels, makeDefaultMaster } from '../src/utils/mixDefaults';

const nothing = (): StudentSubmission['scores'] => ({
  scenarios: {}, whatChanged: 0, matchScores: {}, learnCompleted: false, learnSteps: [], totalPercentage: 0, eqWizard: emptyEqScores()
});
const grade = (s: Partial<StudentSubmission['scores']>, a: Assignment = EVERYTHING, words = 0) =>
  computeGrade(
    { ...nothing(), ...s },
    words ? { songId: 'song1', channels: makeDefaultChannels('song1'), master: makeDefaultMaster(), explanation: Array(words).fill('word').join(' ') } : null,
    a
  );
const part = (g: ReturnType<typeof grade>, id: string) => g.parts.find((p) => p.id === id)!;

test('nothing done: no score at all, not a 0 for the work that is left', () => {
  const g = grade({});
  assert.equal(g.doneCount, 0);
  assert.ok(g.parts.every((p) => !p.started));
});

test('unfinished work never lowers the grade: 3 of 10 scenarios is "3/10 done" and 100%', () => {
  const g = grade({ scenarios: { 1: 100, 2: 100, 3: 100 } });
  assert.equal(part(g, 'scenarios').detail, '3/10 done');
  assert.equal(part(g, 'scenarios').percent, 100);
  assert.equal(g.total, 100);
  assert.equal(g.doneCount, 3);
});

test('anything tried is worth at least 50%', () => {
  assert.equal(part(grade({ whatChanged: 0, whatChangedDone: true }), 'whatchanged').percent, 50);
  assert.equal(part(grade({ matchScores: { ref_free: 0 } }), 'match').percent, 50);
  assert.equal(part(grade({}, EVERYTHING, 1), 'mymix').percent, 51);
});

test('full marks are possible everywhere', () => {
  assert.equal(part(grade({ whatChanged: 8 }), 'whatchanged').percent, 100);
  assert.equal(part(grade({ matchScores: { ref_free: 100 } }), 'match').percent, 100);
  assert.equal(part(grade({}, EVERYTHING, 40), 'mymix').percent, 100);
  assert.equal(part(grade({ learnSteps: [1, 2] }), 'learn').detail, '2/11 done');
});

test('the total is an even split across the parts started', () => {
  // Scenarios 100, What Changed? 4 of 8 = 75
  assert.equal(grade({ scenarios: { 1: 100 }, whatChanged: 4 }).total, 88);
});

test('an EQ Wizard level averages only the levels finished', () => {
  const eq = emptyEqScores();
  eq.freqband[0] = 90;
  eq.freqband[1] = 70;
  const p = part(grade({ eqWizard: eq }), 'freqband');
  assert.equal(p.percent, 80);
  assert.equal(p.detail, '2/6 done');
});

test('an assignment link keeps exactly what the teacher picked, and only that is graded', () => {
  const picked: Assignment = { items: ['scenarios', 'freqid'], title: 'Unit 3: Ears', levels: { scenarios: ['1', '4'], freqid: ['2'] } };
  const link = buildAssignmentLink(picked, 'https://mixerlab.example/');
  const back = readAssignmentFromUrl(new URL(link).search);
  assert.deepEqual(back, picked);
  const g = grade({ scenarios: { 1: 100, 2: 100 }, whatChanged: 8 }, back);
  assert.deepEqual(g.parts.map((p) => p.id), ['scenarios', 'freqid']);
  assert.equal(part(g, 'scenarios').detail, '1/2 done');
  assert.equal(g.totalCount, 3);
});

test('a mix that was checked but not finalized counts with its check score, but is not done', () => {
  const scores = { matchScores: { ref_free: 60, ref_rock: 80 }, matchRounds: { ref_free: { check: 60, final: false }, ref_rock: { check: 70, final: true } } };
  const m = part(grade(scores), 'match');
  assert.equal(m.detail, '1/3 done');
  assert.equal(m.percent, 85); // 80 and 90
});
