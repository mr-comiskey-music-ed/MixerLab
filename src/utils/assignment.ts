import { ChallengeTabId, EqSectionId, EQ_LEVELS, LEARN_STEPS, MyMix, StudentSubmission } from '../types/audio';
import { SCENARIOS } from '../components/ScenarioChallenges';
import { REFERENCE_PROFILES } from '../components/MatchTheMix';
import { WHAT_CHANGED_QUESTIONS, whatChangedPct } from '../components/WhatChanged';
import { MY_MIX_MIN_WORDS } from '../components/MyMix';
import { summarizeMixChanges } from './mixChanges';
import { FREQ_ID_LEVELS, FREQ_BAND_LEVELS, FREQ_TWEAK_LEVELS } from '../components/eqwizard/levels';

/**
 * Assignments travel inside the link the teacher posts in Google Classroom,
 * e.g. mixerlab.mrcomiskey.com/?a=swy&t=Unit+3. Nothing is stored anywhere:
 * the link holds the teacher's choices, the submission code holds the student's work.
 *
 * Letters: s = Scenarios, w = What Changed?, m = Match the Mix, y = My Mix, l = Learn (Mixer Academy),
 *          f = EQ Wizard: Freq Tone ID, b = EQ Wizard: Freq Band ID, t = EQ Wizard: Freq Tweak
 * No ?a= in the link means everything is assigned.
 *
 * Optional ?l= narrows an item to some of its levels (Scenarios, Match the Mix references, and the six
 * levels of each EQ Wizard section). Format: item letter, then level ids split by dots; items split by "~",
 * e.g. ?l=f1.2.3~s1.2.3.4.5 (Freq Tone ID levels 1-3, Scenarios 1-5). An item with no entry is fully assigned.
 */
export type AssignmentItem = ChallengeTabId | 'learn' | EqSectionId;

/** For items the teacher narrowed to some levels: item -> the level ids that count. */
export type LevelMap = Partial<Record<AssignmentItem, string[]>>;

export interface Assignment {
  items: AssignmentItem[];
  title: string;
  levels?: LevelMap;
}

export interface LevelDef {
  id: string;
  label: string;
  about?: string; // one line on what the level asks (shown when the teacher hovers or taps a column)
}

/** The levels each item is made of (empty = the item isn't split into levels). */
export function levelCatalog(item: AssignmentItem): LevelDef[] {
  switch (item) {
    case 'scenarios':
      return SCENARIOS.map((sc, i) => ({ id: String(sc.id), label: `#${i + 1} ${sc.title}`, about: sc.problem }));
    case 'match':
      return REFERENCE_PROFILES.map((p) => ({ id: p.id, label: p.name, about: p.description }));
    case 'freqid':
      return FREQ_ID_LEVELS.map((l, i) => ({ id: String(i + 1), label: `L${i + 1} ${l.title}`, about: l.blurb }));
    case 'freqband':
      return FREQ_BAND_LEVELS.map((l, i) => ({ id: String(i + 1), label: `L${i + 1} ${l.title}`, about: l.blurb }));
    case 'freqtweak':
      return FREQ_TWEAK_LEVELS.map((l, i) => ({ id: String(i + 1), label: `L${i + 1} ${l.title}`, about: l.blurb }));
    default:
      return [];
  }
}


/** The levels of `item` this assignment counts (all of them unless the teacher narrowed it). */
export function assignedLevels(a: Assignment, item: AssignmentItem): LevelDef[] {
  const all = levelCatalog(item);
  const picked = a.levels?.[item];
  return picked && picked.length ? all.filter((l) => picked.includes(l.id)) : all;
}

/** Level choices -> the compact ?l= text. Only items narrowed to fewer than all their levels are written. */
export function levelsToParam(items: AssignmentItem[], levels: LevelMap | undefined): string {
  if (!levels) return '';
  return ASSIGNMENT_ITEMS.filter((i) => items.includes(i.id))
    .map((i) => {
      const picked = levels[i.id];
      const all = levelCatalog(i.id);
      if (!picked || !picked.length || picked.length >= all.length) return '';
      const ids = all.filter((l) => picked.includes(l.id)).map((l) => l.id);
      return ids.length ? `${i.letter}${ids.join('.')}` : '';
    })
    .filter(Boolean)
    .join('~');
}

/** The ?l= text -> level choices. Unknown items and levels are ignored. */
export function paramToLevels(text: string | null | undefined, items: AssignmentItem[]): LevelMap | undefined {
  if (!text) return undefined;
  const out: LevelMap = {};
  for (const chunk of text.split('~')) {
    const item = ASSIGNMENT_ITEMS.find((i) => i.letter === chunk[0]?.toLowerCase());
    if (!item || !items.includes(item.id)) continue;
    const valid = levelCatalog(item.id).map((l) => l.id);
    const ids = chunk.slice(1).split('.').filter((id) => valid.includes(id));
    if (ids.length) out[item.id] = ids;
  }
  return Object.keys(out).length ? out : undefined;
}

export const ASSIGNMENT_ITEMS: { id: AssignmentItem; letter: string; label: string }[] = [
  { id: 'learn', letter: 'l', label: 'Learn' },
  { id: 'scenarios', letter: 's', label: 'Scenarios' },
  { id: 'whatchanged', letter: 'w', label: 'What Changed?' },
  { id: 'match', letter: 'm', label: 'Match the Mix' },
  { id: 'mymix', letter: 'y', label: 'My Mix' },
  { id: 'freqid', letter: 'f', label: 'Freq Tone ID' },
  { id: 'freqband', letter: 'b', label: 'Freq Band ID' },
  { id: 'freqtweak', letter: 't', label: 'Freq Tweak' }
];

export const EVERYTHING: Assignment = { items: ASSIGNMENT_ITEMS.map((i) => i.id), title: '' };

export function itemsToLetters(items: AssignmentItem[]): string {
  return ASSIGNMENT_ITEMS.filter((i) => items.includes(i.id)).map((i) => i.letter).join('');
}

export function lettersToItems(letters: string): AssignmentItem[] {
  return ASSIGNMENT_ITEMS.filter((i) => letters.includes(i.letter)).map((i) => i.id);
}

/** Read the assignment from the page's link (or everything, if the link has none). */
export function readAssignmentFromUrl(search: string = window.location.search): Assignment {
  const params = new URLSearchParams(search);
  const letters = params.get('a');
  if (!letters) return EVERYTHING;
  const items = lettersToItems(letters.toLowerCase());
  if (items.length === 0) return EVERYTHING;
  return { items, title: (params.get('t') || '').slice(0, 60), levels: paramToLevels(params.get('l'), items) };
}

export function buildAssignmentLink(assignment: Assignment, base: string = window.location.origin + window.location.pathname): string {
  const params = new URLSearchParams();
  params.set('a', itemsToLetters(assignment.items));
  const lv = levelsToParam(assignment.items, assignment.levels);
  if (lv) params.set('l', lv);
  if (assignment.title.trim()) params.set('t', assignment.title.trim().slice(0, 60));
  return `${base}?${params.toString()}`;
}

export const isEverything = (a: Assignment) => a.items.length === ASSIGNMENT_ITEMS.length && !levelsToParam(a.items, a.levels);

export function assignmentName(a: Assignment): string {
  if (a.title) return a.title;
  if (isEverything(a)) return 'Everything';
  return ASSIGNMENT_ITEMS.filter((i) => a.items.includes(i.id))
    .map((i) => {
      const n = assignedLevels(a, i.id).length;
      const total = levelCatalog(i.id).length;
      return i.label.replace(' (Learn)', '') + (total && n < total ? ` (${n} of ${total})` : '');
    })
    .join(' + ');
}

// ---------- Grading ----------
const countWords = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

/** One level's result. `pct` is null when the student hasn't done that level. */
export interface LevelResult {
  id: string;
  label: string;
  pct: number | null;
  tries?: number;   // EQ Wizard: times the level was finished
  secs?: number;    // EQ Wizard: seconds the best run took
  flag?: string;    // something worth a look (teacher only)
}

/** Fastest believable run of 8 questions, in seconds. A high score faster than this gets flagged. */
const MIN_BELIEVABLE_SECS: Record<EqSectionId, number> = { freqid: 20, freqband: 40, freqtweak: 60 };

/** Minutes:seconds, e.g. 3:07. */
export const fmtSecs = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

export interface GradePart {
  id: AssignmentItem;
  label: string;
  /** Average of the levels the student has done (0 when none). Levels not done yet don't pull it down. */
  percent: number;
  detail: string;
  levels: LevelResult[]; // empty for items that aren't split into levels
  done: number;          // levels done
  started: boolean;      // anything done at all (a part not started yet has no score, and isn't in the total)
  total: number;         // levels assigned
}

const avgDone = (levels: LevelResult[]) => {
  const done = levels.filter((l) => l.pct !== null);
  return done.length ? Math.round(done.reduce((a, l) => a + (l.pct as number), 0) / done.length) : 0;
};

/** Match the Mix level: 50% for trying a reference plus half its best match score. */
const matchLevelPct = (best: number) => Math.round(50 + best / 2);

/** Average match % over the references that were tried (references not tried yet are left out). */
export function matchAverage(matchScores: Record<string, number>): number {
  if (matchScores.legacy !== undefined) return matchScores.legacy; // older codes stored a single score
  const tried = REFERENCE_PROFILES.filter((p) => matchScores[p.id] !== undefined);
  if (!tried.length) return 0;
  return Math.round(tried.reduce((acc, p) => acc + matchScores[p.id], 0) / tried.length);
}

/** Grade for Match the Mix over the references that were tried. */
export function matchGrade(matchScores: Record<string, number>): number {
  if (matchScores.legacy !== undefined) return matchLevelPct(matchScores.legacy);
  const tried = REFERENCE_PROFILES.filter((p) => matchScores[p.id] !== undefined);
  if (!tried.length) return 0;
  return Math.round(tried.reduce((acc, p) => acc + matchLevelPct(matchScores[p.id]), 0) / tried.length);
}

/**
 * Each assigned part is scored 0-100 from the levels the student has done (levels not done yet don't count
 * against them; the part shows "4/6 done" instead). Everything the student did starts from 50%.
 * The total is an even split across the parts the student has started, shown next to how much is done
 * (doneCount / totalCount), so unfinished work is always visible but never silently graded as 0.
 */
export function computeGrade(
  scores: StudentSubmission['scores'],
  myMix: MyMix | null | undefined,
  assignment: Assignment
): { total: number; parts: GradePart[]; doneCount: number; totalCount: number } {
  const parts: GradePart[] = [];
  const levelPart = (id: AssignmentItem, label: string, levels: LevelResult[], extra = ''): GradePart => {
    const done = levels.filter((l) => l.pct !== null).length;
    return { id, label, percent: avgDone(levels), detail: `${done}/${levels.length} done${extra}`, levels, done, started: done > 0, total: levels.length };
  };
  for (const item of ASSIGNMENT_ITEMS) {
    if (!assignment.items.includes(item.id)) continue;
    switch (item.id) {
      case 'learn': {
        // Steps are finished in order and aren't scored: the grade is the share of steps finished.
        const steps = scores.learnSteps ?? (scores.learnCompleted ? Array.from({ length: LEARN_STEPS }, (_, i) => i + 1) : []);
        const levels: LevelResult[] = Array.from({ length: LEARN_STEPS }, (_, i) => ({
          id: String(i + 1),
          label: `Step ${i + 1}`,
          pct: steps.includes(i + 1) ? 100 : null
        }));
        const done = levels.filter((l) => l.pct !== null).length;
        parts.push({
          id: 'learn',
          label: item.label,
          // A finished step is right by definition; how far they got is the "4/11 done"
          percent: done ? 100 : 0,
          detail: `${done}/${LEARN_STEPS} done`,
          levels,
          done,
          started: done > 0,
          total: LEARN_STEPS
        });
        break;
      }
      case 'scenarios': {
        // A scenario is saved when it's solved, so "done" means solved
        const levels = assignedLevels(assignment, 'scenarios').map((l) => {
          const pts = scores.scenarios[Number(l.id)];
          return { ...l, pct: pts !== undefined && pts > 0 ? Math.min(100, pts) : null };
        });
        parts.push(levelPart('scenarios', item.label, levels, ''));
        break;
      }
      case 'whatchanged': {
        const finished = scores.whatChanged > 0 || !!scores.whatChangedDone;
        parts.push({
          id: 'whatchanged',
          label: item.label,
          percent: finished ? whatChangedPct(scores.whatChanged) : 0,
          detail: finished ? `1/1 done · best ${scores.whatChanged}/${WHAT_CHANGED_QUESTIONS}` : '0/1 done',
          levels: [],
          done: finished ? 1 : 0,
          started: finished,
          total: 1
        });
        break;
      }
      case 'match': {
        const levels: LevelResult[] =
          scores.matchScores.legacy !== undefined
            ? [{ id: 'legacy', label: 'Older code', pct: matchLevelPct(scores.matchScores.legacy) }]
            : assignedLevels(assignment, 'match').map((l) => ({
                ...l,
                pct: scores.matchScores[l.id] !== undefined ? matchLevelPct(scores.matchScores[l.id]) : null
              }));
        const tried = levels.filter((l) => l.pct !== null);
        const rawAvg = tried.length
          ? Math.round(tried.reduce((a, l) => a + (scores.matchScores.legacy ?? scores.matchScores[l.id] ?? 0), 0) / tried.length)
          : 0;
        parts.push(levelPart('match', item.label, levels, ` · ${rawAvg}% average match`));
        break;
      }
      case 'freqid':
      case 'freqband':
      case 'freqtweak': {
        const saved = scores.eqWizard?.[item.id] ?? Array(EQ_LEVELS).fill(-1);
        const meta = scores.eqMeta?.[item.id]; // missing in codes made before tries/time were tracked
        const levels = assignedLevels(assignment, item.id).map((l): LevelResult => {
          const i = Number(l.id) - 1;
          const v = saved[i];
          const pct = v !== undefined && v >= 0 ? v : null;
          if (!meta || pct === null) return { ...l, pct };
          const tries = meta.tries[i] ?? 0;
          const secs = meta.secs[i] ?? -1;
          let flag: string | undefined;
          if (tries === 0) flag = 'Score with no finished run recorded (possibly edited)';
          else if (secs >= 0 && pct >= 85 && secs < MIN_BELIEVABLE_SECS[item.id as EqSectionId]) flag = `High score in only ${secs} s for 8 questions`;
          return { ...l, pct, tries, secs: secs >= 0 ? secs : undefined, flag };
        });
        parts.push(levelPart(item.id, item.label, levels));
        break;
      }
      case 'mymix': {
        // Auto-scored on completion: 50% for starting (a console change or some writing), and the other 50%
        // for a written explanation of at least MY_MIX_MIN_WORDS words.
        // The teacher still listens and can adjust.
        const words = myMix ? countWords(myMix.explanation) : 0;
        const started = !!myMix && (words > 0 || summarizeMixChanges(myMix).count > 0);
        const finished = words >= MY_MIX_MIN_WORDS;
        parts.push({
          id: 'mymix',
          label: item.label,
          percent: started ? Math.round(50 + Math.min(1, words / MY_MIX_MIN_WORDS) * 50) : 0,
          detail: `${finished ? 1 : 0}/1 done${started ? ` · ${words} words written` : ''}`,
          levels: [],
          done: finished ? 1 : 0,
          started,
          total: 1
        });
        break;
      }
    }
  }
  const started = parts.filter((p) => p.started);
  const total = started.length ? Math.round(started.reduce((a, p) => a + p.percent, 0) / started.length) : 0;
  return {
    total,
    parts,
    doneCount: parts.reduce((a, p) => a + p.done, 0),
    totalCount: parts.reduce((a, p) => a + p.total, 0)
  };
}
