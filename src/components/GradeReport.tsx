import React, { useState } from 'react';
import type { MatchRounds } from '../utils/matchMix';
import { AssignmentStep, ReportSteps } from './AssignmentBar';
import { ChannelSettings, MasterSettings, MyMix, StudentSubmission, EqWizardScores, EqWizardMeta, LEARN_STEPS } from '../types/audio';
import { BUILTIN_SONGS } from '../audio/songs';
import { summarizeMixChanges } from '../utils/mixChanges';
import { workSummary } from '../utils/workSummary';
import { encodeSubmission, decodeSubmission, extractCodes, findBrokenCodes, brokenCodeNames, countCodes } from '../utils/submissionCodec';
import { announce } from '../utils/announce';
import { useKept } from '../utils/useKept';
import {
  Assignment, AssignmentItem, ASSIGNMENT_ITEMS, EVERYTHING, GradePart, LevelMap, LevelResult, assignmentName, buildAssignmentLink,
  computeGrade, fmtSecs, isEverything, itemsToLetters, lettersToItems, levelCatalog, levelsToParam, paramToLevels
} from '../utils/assignment';

/** Total grade colour, like a level meter: 0–59% red, 60–84% yellow, 85–100% green. */
const totalGradeColor = (pct: number) => (pct >= 85 ? 'text-green-400' : pct >= 60 ? 'text-yellow-400' : 'text-red-400');

interface GradeReportProps {
  scenariosCompleted: Record<number, number>;
  whatChangedBest: number;
  whatChangedFinished: boolean;
  matchScores: Record<string, number>;
  matchRounds: MatchRounds;
  learnSteps: number[];
  myMix: MyMix | null;
  eqScores: EqWizardScores;
  eqMeta: EqWizardMeta;
  assignment: Assignment;
  onListenToMix: (mix: MyMix) => void;
  assignmentSteps?: AssignmentStep[]; // assignment links only: the checklist, so the report can say what's left
  /** Teacher Tools: bring a student's last code onto this computer. Returns a sentence saying what came in. */
  onBringInCode: (sub: StudentSubmission) => string;
  /** Name in the code that was brought in (flags the next code if the student types a different name). */
  broughtInName: string | null;
}

interface VerifiedRow {
  submission: StudentSubmission | null; // null = unreadable code
  isValid: boolean;
  rawCode: string;
  /** Worth a look (teacher only): pasted twice, brought in from another name, copied work... */
  flags?: string[];
}

const countWords = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

/**
 * Things worth a second look in a class's codes (teacher only, never a grade): the same code pasted more than
 * once, a code brought in from another student's code, one name on several codes, and the same My Mix
 * (settings or explanation) under two names. Edited codes and EQ Wizard timing keep their own marks.
 */
function addFlags(rows: VerifiedRow[], pasted: Map<string, number>): VerifiedRow[] {
  const named = rows.filter((r) => r.submission);
  const nameKey = (r: VerifiedRow) => r.submission!.student.name.trim().toLowerCase();
  const byName = new Map<string, number>();
  named.forEach((r) => byName.set(nameKey(r), (byName.get(nameKey(r)) || 0) + 1));
  const sameAs = (pick: (r: VerifiedRow) => string | null) => {
    const groups = new Map<string, VerifiedRow[]>();
    for (const r of named) {
      const k = pick(r);
      if (k) groups.set(k, [...(groups.get(k) || []), r]);
    }
    return (r: VerifiedRow) => {
      const k = pick(r);
      const others = k ? (groups.get(k) || []).filter((o) => nameKey(o) !== nameKey(r)) : [];
      return [...new Set(others.map((o) => o.submission!.student.name || 'Student'))];
    };
  };
  const explanationOf = (r: VerifiedRow) => {
    const e = r.submission!.myMix?.explanation.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
    return countWords(e) >= 8 ? e : null;
  };
  const mixOf = (r: VerifiedRow) => {
    const m = r.submission!.myMix;
    if (!m || summarizeMixChanges(m).count < 3) return null; // a near-fresh console can match by chance
    return JSON.stringify([m.songId, m.channels, m.master]);
  };
  const sameWords = sameAs(explanationOf);
  const sameMix = sameAs(mixOf);
  return rows.map((r) => {
    if (!r.submission) return r;
    const flags: string[] = [];
    const times = pasted.get(r.rawCode) || 1;
    if (times > 1) flags.push(`This exact code was pasted ${times} times: two students may have turned in the same code`);
    if (r.submission.restoredFrom) flags.push(`Brought in from ${r.submission.restoredFrom}'s code`);
    if (nameKey(r) && (byName.get(nameKey(r)) || 0) > 1) flags.push('More than one code with this name');
    const words = sameWords(r);
    if (words.length) flags.push(`Same My Mix explanation, word for word, as ${words.join(', ')}`);
    const mix = sameMix(r);
    if (mix.length) flags.push(`Same My Mix settings as ${mix.join(', ')}`);
    return { ...r, flags };
  });
}

const FlagMark: React.FC<{ flags?: string[] }> = ({ flags }) =>
  flags && flags.length ? (
    <span className="ml-1 text-orange-300 font-mono text-[11px]" title={`Worth a look:\n${flags.join('\n')}`}>
      ⚑{flags.length > 1 ? flags.length : ''}
    </span>
  ) : null;

/** The assignment a submission was graded against (older codes: everything). */
const assignmentOf = (sub: StudentSubmission): Assignment => {
  if (!sub.assignment) return EVERYTHING;
  const items = lettersToItems(sub.assignment.letters);
  return { items, title: sub.assignment.title, levels: paramToLevels(sub.assignment.levels, items) };
};
const assignmentKey = (sub: StudentSubmission) =>
  sub.assignment ? `${sub.assignment.letters}|${sub.assignment.title}|${sub.assignment.levels ?? ''}` : 'all|';

/** Level colours follow the total-grade meter: 0–59% red, 60–84% yellow, 85–100% green. */
const levelChipClass = (pct: number | null) =>
  pct === null
    ? 'bg-zinc-950 border-zinc-800 text-zinc-600'
    : pct >= 85
    ? 'bg-green-950/40 border-green-800/60 text-green-300'
    : pct >= 60
    ? 'bg-yellow-950/30 border-yellow-800/50 text-yellow-300'
    : 'bg-red-950/30 border-red-900/60 text-red-300';

/** Sideways-scrolling table box with a fade and hint on the right while more columns are hidden. */
const ScrollX: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = React.useCallback(() => {
    const el = ref.current;
    if (el) setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);
  React.useEffect(() => {
    check();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [check]);
  return (
    <div className="relative">
      <div ref={ref} onScroll={check} className="overflow-x-auto border border-zinc-800 rounded-lg">
        {children}
      </div>
      {more && (
        <div aria-hidden className="pointer-events-none absolute inset-y-px right-px w-16 rounded-r-lg bg-gradient-to-l from-zinc-950 to-transparent flex items-start justify-end pt-2 pr-2">
          <span className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] font-bold text-zinc-200 shadow">more ›</span>
        </div>
      )}
    </div>
  );
};

/** "2 tries · 3:07" for EQ Wizard levels. */
const triesText = (l: LevelResult) =>
  l.tries === undefined ? '' : `${l.tries} ${l.tries === 1 ? 'try' : 'tries'}${l.secs !== undefined ? ` · ${fmtSecs(l.secs)}` : ''}`;

/** One small box per level: its name and the student's best (or — when not done). Flags are for the teacher only. */
const LevelChips: React.FC<{ part: GradePart; compact?: boolean; showFlags?: boolean }> = ({ part, compact, showFlags }) => {
  if (!part.levels.length) return null;
  if (part.id === 'learn') {
    return (
      <div className="flex flex-wrap gap-1 mt-1.5">
        {part.levels.map((l) => (
          <span
            key={l.id}
            title={`${l.label}: ${l.pct !== null ? 'done' : 'not done yet'}`}
            className={`w-5 h-5 rounded text-[9px] font-mono font-bold flex items-center justify-center border ${levelChipClass(l.pct)}`}
          >
            {l.id}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className={`grid gap-1 mt-1.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
      {part.levels.map((l) => (
        <div key={l.id} className={`flex flex-col px-2 py-1 rounded border text-[10px] font-mono ${levelChipClass(l.pct)}`}>
          <div className="flex justify-between gap-2">
            <span className="truncate">{l.label}</span>
            <span className="shrink-0">
              {showFlags && l.tries !== undefined && <span className="opacity-70 mr-1.5">{triesText(l)}</span>}
              <strong>{l.pct !== null ? `${l.pct}%` : '—'}</strong>
            </span>
          </div>
          {showFlags && l.flag && <span className="text-orange-300">⚑ {l.flag}</span>}
        </div>
      ))}
    </div>
  );
};

/** "3/10 done" first, then the % on what was done (— when nothing is started yet). */
const PartScore: React.FC<{ part: GradePart }> = ({ part }) => {
  const extra = part.detail.split(' · ').slice(1).join(' · ');
  return (
    <div className="mt-1 font-mono">
      <span className={`text-sm font-bold ${part.done >= part.total ? 'text-emerald-400' : part.started ? 'text-zinc-200' : 'text-amber-400'}`}>
        {part.done}/{part.total} done
      </span>
      <span className="ml-2 text-sm font-bold text-zinc-100">{part.started ? `${part.percent}%` : '—'}</span>
      {extra && <span className="block text-[11px] text-zinc-500">{extra}</span>}
    </div>
  );
};

/** A student's row in the class tables: how much is done, then the grade on it. */
const TotalCell: React.FC<{ grade: ReturnType<typeof computeGrade> }> = ({ grade }) => (
  <>
    <span className="block text-[11px] font-normal text-zinc-400">{grade.doneCount}/{grade.totalCount} done</span>
    {grade.parts.some((p) => p.started) ? (
      <strong className={totalGradeColor(grade.total)}>{grade.total}%</strong>
    ) : (
      <span className="text-zinc-600">—</span>
    )}
  </>
);

const fmtDb = (v: number) => (v <= -59 ? '-∞' : `${v > 0 ? '+' : ''}${Number(v.toFixed(1))}`);
const fmtPan = (p: number) => (Math.abs(p) < 0.005 ? 'C' : p < 0 ? `L${Math.round(Math.abs(p) * 64)}` : `R${Math.round(p * 64)}`);
const songTitle = (id: string) => BUILTIN_SONGS.find((s) => s.id === id)?.title || id;

export const GradeReport: React.FC<GradeReportProps> = ({
  scenariosCompleted,
  whatChangedBest,
  whatChangedFinished,
  matchScores,
  matchRounds,
  learnSteps,
  myMix,
  eqScores,
  eqMeta,
  assignment,
  assignmentSteps,
  onListenToMix,
  onBringInCode,
  broughtInName
}) => {
  const learnCompleted = learnSteps.length >= LEARN_STEPS;
  // useKept: still here after a trip to another tab (this visit only, never stored)
  const [studentName, setStudentName] = useKept<string>('turnin:name', '');
  const [generatedCode, setGeneratedCode] = useKept<string>('turnin:code', '');
  const [copied, setCopied] = useState<boolean>(false);
  const [openChanges, setOpenChanges] = useState<number[]>([]); // batch rows with the My Mix change list open
  const [codeError, setCodeError] = useState<string>('');

  // Teacher batch verifier state. Kept, so LISTEN (which opens the Mix Console) doesn't lose the class.
  const [batchInput, setBatchInput] = useKept<string>('desk:input', '');
  const [batchNote, setBatchNote] = useKept<string>('desk:note', '');
  const [rows, setRows] = useKept<VerifiedRow[]>('desk:rows', []);
  const [isVerifying, setIsVerifying] = useState(false);
  const [sortField, setSortField] = useKept<'name' | 'assignment' | 'total' | 'scenarios' | 'drill' | 'match' | 'mymix'>('desk:sort', 'name');
  const [classOpen, setClassOpen] = useState(false);
  const [batchView, setBatchView] = useKept<'levels' | 'parts'>('desk:view', 'levels');
  const [sortAsc, setSortAsc] = useKept<boolean>('desk:asc', true);

  // Full report modal: either the student's own preview or a row from the batch
  const [reportIndex, setReportIndex] = useState<number | null>(null);
  const [previewSubmission, setPreviewSubmission] = useState<StudentSubmission | null>(null);
  const [copiedReportText, setCopiedReportText] = useState<boolean>(false);

  const myScores = { scenarios: scenariosCompleted, whatChanged: whatChangedBest, whatChangedDone: whatChangedFinished, matchScores, matchRounds, learnCompleted, learnSteps, totalPercentage: 0, eqWizard: eqScores, eqMeta };
  const myGrade = computeGrade(myScores, myMix, assignment);
  const compositeGrade = myGrade.total;
  const assigned = (item: AssignmentItem) => assignment.items.includes(item);
  const workLines = workSummary(myGrade.parts, { whatChangedBest, myMix: assigned('mymix') ? myMix : null });
  // The code is a snapshot: once the student does more (or changes their name), say it's out of date.
  const workKey = JSON.stringify([studentName.trim(), scenariosCompleted, whatChangedBest, whatChangedFinished, matchScores, matchRounds, learnSteps, eqScores, assigned('mymix') ? myMix : null]);
  const [codeKey, setCodeKey] = useKept('turnin:codeKey', '');
  const codeIsStale = !!generatedCode && codeKey !== workKey;

  // Teacher: assignment link builder
  const [linkItems, setLinkItems] = useState<AssignmentItem[]>(() => (isEverything(assignment) ? [] : assignment.items));
  const [linkLevels, setLinkLevels] = useState<LevelMap>(() => (isEverything(assignment) ? {} : assignment.levels ?? {}));
  const [linkTitle, setLinkTitle] = useState<string>(assignment.title);
  const [linkCopied, setLinkCopied] = useState(false);
  // The grading desk starts tucked behind the Teacher Tools button, so students see only their own report.
  // Once opened it stays open for this visit (coming back from LISTEN lands on the same class).
  const [teacherDeskOpen, setTeacherDeskOpen] = useKept('desk:open', false);
  const showTeacherDesk = teacherDeskOpen;
  // With Teacher Tools open, the desk comes first and the (usually empty) student report folds away.
  const [studentReportOpen, setStudentReportOpen] = useState(false);
  const assignmentLink = linkItems.length ? buildAssignmentLink({ items: linkItems, title: linkTitle, levels: linkLevels }) : '';
  /** Levels ticked for an item in the link builder (no entry = all of them). */
  const linkLevelIds = (item: AssignmentItem) => linkLevels[item] ?? levelCatalog(item).map((l) => l.id);
  const toggleLinkLevel = (item: AssignmentItem, id: string) => {
    const current = linkLevelIds(item);
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    if (next.length === 0) return; // keep at least one level; untick the whole item instead
    setLinkLevels({ ...linkLevels, [item]: next });
  };

  const buildMySubmission = (): StudentSubmission => ({
    timestamp: new Date().toISOString(),
    student: { name: studentName.trim() },
    scores: {
      scenarios: scenariosCompleted,
      whatChanged: whatChangedBest,
      whatChangedDone: whatChangedFinished,
      matchScores,
      matchRounds,
      learnCompleted,
      learnSteps,
      totalPercentage: compositeGrade,
      eqWizard: eqScores,
      eqMeta
    },
    myMix: (assigned('mymix') && myMix) || undefined,
    restoredFrom:
      broughtInName && broughtInName.trim().toLowerCase() !== studentName.trim().toLowerCase() ? broughtInName.trim() : undefined,
    assignment: {
      letters: itemsToLetters(assignment.items),
      title: assignment.title,
      levels: levelsToParam(assignment.items, assignment.levels) || undefined
    }
  });

  const handleGenerateCode = async () => {
    if (!studentName.trim()) {
      setCodeError('Type your name first.');
      return;
    }
    setCodeError('');
    setGeneratedCode(await encodeSubmission(buildMySubmission()));
    setCodeKey(workKey);
    announce('Your code is ready. Use Copy Code, then paste it into Google Classroom.');
    setCopied(false);
  };

  const handleCopy = () => {
    if (!generatedCode) return;
    navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // ---------- Teacher batch ----------
  const handleVerifyBatch = async () => {
    const lines = extractCodes(batchInput);
    const broken = findBrokenCodes(batchInput);
    const owners = brokenCodeNames(batchInput);
    const describeBroken = (b: string) => {
      const code = b.length > 18 ? `${b.slice(0, 18)}…` : b;
      return owners.has(b) ? `${code} (near “${owners.get(b)}”)` : code;
    };
    const brokenNote = broken.length
      ? ` ${broken.length} more ${broken.length === 1 ? 'thing starts' : 'things start'} with ML3 but ${broken.length === 1 ? "isn't a whole code" : "aren't whole codes"} (cut off or changed?): ${broken.map(describeBroken).join(', ')}. Ask ${broken.length === 1 ? 'that student' : 'those students'} to copy their code again.`
      : '';
    setBatchNote((lines.length ? `Found ${lines.length} code${lines.length === 1 ? '' : 's'} in what you pasted.` : "I couldn't find any whole codes in that text. Codes start with ML3.") + brokenNote);
    setIsVerifying(true);
    const results = await Promise.all(
      lines.map(async (line): Promise<VerifiedRow> => {
        const decoded = await decodeSubmission(line);
        return decoded
          ? { submission: decoded.submission, isValid: decoded.isValid, rawCode: line }
          : { submission: null, isValid: false, rawCode: line };
      })
    );
    setRows(addFlags(results, countCodes(batchInput)));
    setIsVerifying(false);
  };

  // ---------- Teacher: bring in a student's code ----------
  const [bringText, setBringText] = useState('');
  const [bringMsg, setBringMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [bringConfirm, setBringConfirm] = useState(false);
  const handleBringIn = async () => {
    const code = extractCodes(bringText)[0];
    const decoded = code ? await decodeSubmission(code) : null;
    if (!decoded || !decoded.isValid || decoded.submission.legacy) {
      setBringMsg({ ok: false, text: decoded?.submission.legacy ? 'That is an older kind of code that can\'t be brought in.' : "That code can't be read, or it was changed. Ask the student to copy their last code again." });
      setBringConfirm(false);
      return;
    }
    if (!bringConfirm) {
      setBringConfirm(true);
      setBringMsg({ ok: true, text: `This is ${decoded.submission.student.name || 'a student'}'s code. Their work is added to what is on this computer (the best score of each level is kept). Press again to go ahead.` });
      return;
    }
    setBringMsg({ ok: true, text: onBringInCode(decoded.submission) });
    setBringText('');
    setBringConfirm(false);
  };

  const sortValue = (r: VerifiedRow): string | number => {
    const s = r.submission;
    if (!s) return sortAsc ? '￿' : '';
    switch (sortField) {
      case 'name': return s.student.name.toLowerCase();
      case 'assignment': return assignmentName(assignmentOf(s)).toLowerCase();
      case 'total': return computeGrade(s.scores, s.myMix, assignmentOf(s)).total;
      case 'scenarios': return computeGrade(s.scores, s.myMix, assignmentOf(s)).parts.find((p) => p.id === 'scenarios')?.percent ?? -1;
      case 'drill': return s.scores.whatChanged;
      case 'match': return computeGrade(s.scores, s.myMix, assignmentOf(s)).parts.find((p) => p.id === 'match')?.percent ?? -1;
      case 'mymix': return s.myMix ? countWords(s.myMix.explanation) : -1;
    }
  };

  const sortedRows = [...rows].sort((a, b) => {
    const va = sortValue(a);
    const vb = sortValue(b);
    const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
    return sortAsc ? cmp : -cmp;
  });
  const readableRows = sortedRows.filter((r) => r.submission);
  // Codes made from a different assignment link than most of the class get flagged
  const mostCommonAssignment = (() => {
    const counts = new Map<string, number>();
    readableRows.forEach((r) => counts.set(assignmentKey(r.submission!), (counts.get(assignmentKey(r.submission!)) || 0) + 1));
    if (counts.size < 2) return null;
    return [...counts.entries()].sort((x, y) => y[1] - x[1])[0][0];
  })();

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc(!sortAsc);
    else {
      setSortField(field);
      setSortAsc(field === 'name');
    }
  };

  const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const handleExportCSV = () => {
    if (readableRows.length === 0) return;
    // One column per part, then one per level (blank = not assigned or not done)
    const levelCols: { item: AssignmentItem; id: string; header: string }[] = ASSIGNMENT_ITEMS.flatMap((it) =>
      it.id === 'learn'
        ? [{ item: it.id, id: 'steps', header: 'Learn steps done' }]
        : levelCatalog(it.id).map((l) => ({ item: it.id, id: l.id, header: `${it.label}: ${l.label}` }))
    );
    const headers = [
      'Student Name', 'Assignment', 'Done', "Grade % (on what's done)",
      ...ASSIGNMENT_ITEMS.flatMap((it) => [`${it.label} done`, `${it.label} % (on what's done)`]),
      ...levelCols.map((c) => c.header),
      'What Changed best (of 8)', 'My Mix Song', 'My Mix Explanation', 'Worth a look', 'Checksum', 'Submitted'
    ];
    const lines = readableRows.map(({ submission: s, isValid, flags }) => {
      const sc = s!.scores;
      const g = computeGrade(sc, s!.myMix, assignmentOf(s!));
      const part = (id: AssignmentItem) => g.parts.find((p) => p.id === id);
      return [
        csvCell(s!.student.name),
        csvCell(assignmentName(assignmentOf(s!))),
        csvCell(`${g.doneCount} of ${g.totalCount}`),
        g.doneCount || g.total ? g.total : '',
        ...ASSIGNMENT_ITEMS.flatMap((it) => {
          const p = part(it.id);
          return p ? [csvCell(`${p.done} of ${p.total}`), p.started ? p.percent : ''] : ['', ''];
        }),
        ...levelCols.map((c) => {
          const p = part(c.item);
          if (!p) return '';
          if (c.item === 'learn') return p.done;
          const l = p.levels.find((x) => x.id === c.id);
          return l && l.pct !== null ? l.pct : '';
        }),
        s!.legacy ? csvCell('n/a (old code)') : sc.whatChanged,
        csvCell(s!.myMix ? songTitle(s!.myMix.songId) : ''),
        csvCell(s!.myMix?.explanation || ''),
        csvCell(
          g.parts
            .flatMap((p) => p.levels.filter((l) => l.flag).map((l) => `${p.label} ${l.label.split(' ')[0]}: ${l.flag}`))
            .concat(flags ?? [])
            .join('; ')
        ),
        isValid ? 'VERIFIED' : 'EDITED / DAMAGED',
        csvCell(new Date(s!.timestamp).toLocaleString())
      ].join(',');
    });
    const blob = new Blob([[headers.map(csvCell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mixerlab_grades_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // ---------- Class results, part by part and level by level ----------
  // Only students whose assignment includes a level count toward it. "done" = students who did that level.
  const classSummary = (() => {
    const grades = readableRows.map((r) => computeGrade(r.submission!.scores, r.submission!.myMix, assignmentOf(r.submission!)));
    return ASSIGNMENT_ITEMS.map((it) => {
      const parts = grades.map((g) => g.parts.find((p) => p.id === it.id)).filter((p): p is GradePart => !!p);
      if (!parts.length) return null;
      const begun = parts.filter((p) => p.started);
      // Learn's class number is how far students got; every other part's is how well they did
      const partAvg =
        it.id === 'learn'
          ? Math.round(parts.reduce((a, p) => a + (100 * p.done) / p.total, 0) / parts.length)
          : begun.length
          ? Math.round(begun.reduce((a, p) => a + p.percent, 0) / begun.length)
          : null;
      const levelIds = (it.id === 'learn' ? Array.from({ length: LEARN_STEPS }, (_, i) => String(i + 1)) : levelCatalog(it.id).map((l) => l.id));
      const levels = levelIds
        .map((id) => {
          const results = parts.map((p) => p.levels.find((l) => l.id === id)).filter((l): l is LevelResult => !!l);
          if (!results.length) return null;
          const done = results.filter((l) => l.pct !== null).map((l) => l.pct as number);
          return {
            id,
            label: results[0].label,
            assigned: results.length,
            done: done.length,
            avg: done.length ? Math.round(done.reduce((a, x) => a + x, 0) / done.length) : null,
            top: done.length ? Math.max(...done) : null
          };
        })
        .filter((x): x is NonNullable<typeof x> => !!x);
      return { item: it, students: parts.length, partAvg, levels };
    }).filter((x): x is NonNullable<typeof x> => !!x);
  })();
  // Like every other average here: over the students who have done something
  const classTotals = readableRows
    .map((r) => computeGrade(r.submission!.scores, r.submission!.myMix, assignmentOf(r.submission!)))
    .filter((g) => g.parts.some((p) => p.started));
  const classTotal = classTotals.length ? Math.round(classTotals.reduce((a, g) => a + g.total, 0) / classTotals.length) : 0;

  // ---------- Report modal ----------
  const reportRow = reportIndex !== null ? readableRows[reportIndex] : null;
  const report: StudentSubmission | null = previewSubmission || reportRow?.submission || null;
  const reportValid = previewSubmission ? true : reportRow?.isValid ?? false;
  const reportGrade = report ? computeGrade(report.scores, report.myMix, assignmentOf(report)) : null;
  const closeReport = () => {
    setReportIndex(null);
    setPreviewSubmission(null);
  };

  const sortHeader = (field: typeof sortField, label: string) => (
    <th onClick={() => handleSort(field)} className="p-3 cursor-pointer hover:text-white whitespace-nowrap">
      {label} {sortField === field ? (sortAsc ? '▲' : '▼') : ''}
    </th>
  );

  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col gap-8 pb-8">
      {/* SECTION 1: STUDENT GRADE REPORT */}
      {showTeacherDesk && !studentReportOpen ? (
        <button
          onClick={() => setStudentReportOpen(true)}
          className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-left font-mono text-xs text-zinc-400 hover:border-zinc-600 transition-colors"
        >
          <span>
            <strong className="text-zinc-200">Turn In</strong> is folded away while Teacher Tools are open.
          </span>
          <span className="shrink-0 font-bold text-zinc-200">Show ▾</span>
        </button>
      ) : (
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-6 shadow-xl flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <div className="flex flex-col">
            <span className="text-xs font-mono font-bold text-meter-400 uppercase">
              {isEverything(assignment) && !assignment.title ? 'STUDENT SUBMISSION' : `ASSIGNMENT: ${assignmentName(assignment)}`}
            </span>
            <h2 className="text-2xl font-bold text-zinc-100 mt-0.5">TURN IN YOUR WORK</h2>
          </div>
          {(() => {
            // Until the work is finished, show the score so far in a neutral colour, not a red "failing" one.
            const inProgress = assignmentSteps && assignmentSteps.length
              ? assignmentSteps.some((st) => st.id !== 'turnin' && !st.done)
              : myGrade.doneCount < myGrade.totalCount;
            return inProgress ? (
              <span className="flex flex-col items-end leading-none">
                <span className="text-2xl font-mono font-extrabold text-zinc-200">{myGrade.doneCount}/{myGrade.totalCount} done</span>
                {myGrade.parts.some((p) => p.started) && (
                  <span className="mt-1 text-[11px] font-mono text-zinc-400">{compositeGrade}% on what you've done so far</span>
                )}
              </span>
            ) : (
              <span className="flex flex-col items-end leading-none">
                <span className={`text-2xl font-mono font-extrabold ${totalGradeColor(compositeGrade)}`}>{compositeGrade}%</span>
                <span className="mt-1 text-[11px] font-mono text-zinc-400">{myGrade.doneCount}/{myGrade.totalCount} done</span>
              </span>
            );
          })()}
        </div>

        {assignmentSteps && assignmentSteps.length > 0 && <ReportSteps steps={assignmentSteps} />}

        {workLines.length > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-4">
            <span className="text-xs font-mono font-bold text-meter-400 uppercase">What you did</span>
            <ul className="flex flex-col gap-1.5">
              {workLines.map((line, i) => (
                <li key={i} className="font-mono text-[13px] leading-relaxed text-zinc-200">
                  {line}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-mono text-zinc-400 font-semibold uppercase">Your Name</label>
            <input
              type="text"
              placeholder="First name and last initial"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-100 focus:border-zinc-400 font-mono select-text"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleGenerateCode}
            className="px-6 py-2.5 bg-green-500 hover:bg-green-400 text-zinc-950 font-mono font-bold text-xs rounded-lg shadow-lg border border-green-300/50 transition-all"
          >
            GET MY CODE
          </button>
          <button
            onClick={() => setPreviewSubmission(buildMySubmission())}
            className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-750 text-zinc-200 font-mono font-bold text-xs rounded-lg border border-zinc-600 transition-all"
          >
            PREVIEW WHAT MY TEACHER SEES
          </button>
          {codeError && <span className="text-xs font-mono text-amber-400">{codeError}</span>}
        </div>

        {generatedCode && (
          <div className={`flex flex-col gap-2 bg-zinc-950 p-4 rounded-lg border ${codeIsStale ? 'border-amber-500/60' : 'border-emerald-500/50'}`}>
            {codeIsStale && (
              <p className="font-mono text-[12px] font-bold text-amber-300">
                Out of date: your work or name changed after you made this code. Get a new one before you turn it in.
              </p>
            )}
            <div className={`flex items-center justify-between gap-2 ${codeIsStale ? 'opacity-50' : ''}`}>
              <span className={`text-xs font-mono font-bold ${codeIsStale ? 'text-zinc-400' : 'text-emerald-400'}`}>
                {codeIsStale ? 'OLD CODE' : '✓ YOUR CODE'} ({generatedCode.length} characters)
              </span>
              <button
                onClick={handleCopy}
                className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-mono rounded border border-zinc-700 transition-colors"
              >
                {copied ? 'COPIED!' : 'COPY CODE'}
              </button>
            </div>
            <textarea
              readOnly
              value={generatedCode}
              rows={3}
              className={`w-full bg-zinc-900 border border-zinc-800 rounded p-2 text-[10px] font-mono text-zinc-400 break-all select-all resize-none ${codeIsStale ? 'opacity-50' : ''}`}
            />
            <span className="text-[10px] font-mono text-zinc-500">
              Paste this whole code into your Google Classroom assignment. If you keep working, get a new code
              before you turn it in.
            </span>
          </div>
        )}
        <span className="text-xs font-mono font-bold text-zinc-400 uppercase -mb-2">Score by part</span>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 bg-zinc-950 p-4 rounded-lg border border-zinc-800 text-xs font-mono">
          {myGrade.parts.map((part) => (
            <div key={part.id} className={part.levels.length > 1 && part.id !== 'learn' ? 'col-span-2' : ''}>
              <span className="text-zinc-500">{part.label}:</span>
              <PartScore part={part} />
              <LevelChips part={part} compact />
            </div>
          ))}
        </div>
        <p className="text-[11px] font-mono text-zinc-500 -mt-2">
          "4/6 done" is how much you've finished, and the % is how you did on that work. Trying something always starts you at
          50%. Your overall % is an even split across the parts you've started, and your teacher sees both numbers.
          {assigned('mymix') && ' My Mix counts as done once you write at least 40 words; your teacher will also listen to it.'}
        </p>

      </div>
      )}

      {/* SECTION 2: TEACHER DESK (always behind the Teacher Tools button) */}
      {!showTeacherDesk ? (
        <button
          onClick={() => {
            setTeacherDeskOpen(true);
            setStudentReportOpen(false);
            window.setTimeout(() => document.getElementById('teacher-desk')?.scrollIntoView({ block: 'start' }), 0);
          }}
          className="self-center px-5 py-2.5 rounded-lg border border-zinc-600 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 font-mono font-bold text-xs uppercase tracking-wider transition-colors"
        >
          🎓 Teacher Tools
        </button>
      ) : (
      <div id="teacher-desk" className="order-first scroll-mt-4 bg-zinc-900 border border-zinc-800 rounded-xl p-4 sm:p-6 shadow-xl flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <div className="flex flex-col">
            <span className="text-xs font-mono font-bold text-meter-400 uppercase">TEACHER GRADING DESK</span>
            <h2 className="text-2xl font-bold text-zinc-100 mt-0.5">ASSIGN & GRADE</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          {readableRows.length > 0 && (
            <button
              onClick={handleExportCSV}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-750 text-emerald-400 font-mono font-bold text-xs rounded-lg border border-emerald-700/60 transition-colors"
            >
              EXPORT CSV (GOOGLE SHEETS)
            </button>
          )}
            <button
              onClick={() => setTeacherDeskOpen(false)}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-750 text-zinc-300 font-mono font-bold text-xs rounded-lg border border-zinc-700 transition-colors"
            >
              HIDE TEACHER TOOLS
            </button>
          </div>
        </div>

        {/* Assignment link builder */}
        <div className="flex flex-col gap-3 bg-zinc-950 p-4 rounded-lg border border-zinc-800">
          <div>
            <span className="text-xs font-mono font-bold text-meter-300 uppercase">1 · Create an assignment link</span>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Tick what students should do, then post the link in Google Classroom. Students who open it see only those
              challenges. You'll see how much each student finished and their % on the work they did. For items with levels, untick any
              levels you want to leave out.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {ASSIGNMENT_ITEMS.map((item) => {
              const on = linkItems.includes(item.id);
              return (
                <button
                  key={item.id}
                  onClick={() => setLinkItems(on ? linkItems.filter((x) => x !== item.id) : [...linkItems, item.id])}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors ${
                    on ? 'bg-zinc-100 text-zinc-950 border-zinc-100' : 'bg-zinc-900 text-zinc-400 border-zinc-700 hover:border-zinc-500'
                  }`}
                >
                  {on ? '✓ ' : ''}
                  {item.label}
                </button>
              );
            })}
          </div>
          {ASSIGNMENT_ITEMS.filter((it) => linkItems.includes(it.id) && levelCatalog(it.id).length > 1).map((it) => (
            <div key={it.id} className="flex flex-col gap-1.5">
              <span className="text-[11px] font-mono font-bold text-zinc-400">
                {it.label} levels ({linkLevelIds(it.id).length} of {levelCatalog(it.id).length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {levelCatalog(it.id).map((l) => {
                  const on = linkLevelIds(it.id).includes(l.id);
                  return (
                    <button
                      key={l.id}
                      onClick={() => toggleLinkLevel(it.id, l.id)}
                      className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors ${
                        on ? 'bg-zinc-700 text-zinc-50 border-zinc-400' : 'bg-zinc-900 text-zinc-500 border-zinc-800 hover:border-zinc-600'
                      }`}
                    >
                      {on ? '✓ ' : ''}
                      {l.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <input
            type="text"
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
            maxLength={60}
            placeholder="Assignment name (optional), e.g. Unit 3 Ear Training"
            className="bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-100 focus:border-zinc-400 font-mono select-text"
          />
          {assignmentLink ? (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                readOnly
                value={assignmentLink}
                onFocus={(e) => e.target.select()}
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-[11px] text-zinc-300 font-mono select-all"
              />
              <button
                onClick={() => {
                  navigator.clipboard.writeText(assignmentLink);
                  setLinkCopied(true);
                  setTimeout(() => setLinkCopied(false), 2000);
                }}
                className="px-4 py-2 bg-zinc-100 hover:bg-white text-zinc-950 font-mono font-bold text-xs rounded-lg"
              >
                {linkCopied ? 'COPIED!' : 'COPY LINK'}
              </button>
              <a
                href={assignmentLink}
                target="_blank"
                rel="noopener"
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-mono font-bold text-xs rounded-lg text-center"
              >
                TRY IT
              </a>
            </div>
          ) : (
            <span className="text-[11px] font-mono text-zinc-400">Pick at least one item to get a link.</span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-mono font-bold text-meter-300 uppercase">2 · Paste the whole class's codes</label>
          <textarea
            value={batchInput}
            onChange={(e) => setBatchInput(e.target.value)}
            rows={4}
            placeholder="Paste a list of codes, or copy the whole Google Classroom page. Names and other text are ignored."
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-xs font-mono text-zinc-200 focus:border-zinc-400 select-text"
          />
          <button
            onClick={handleVerifyBatch}
            disabled={isVerifying}
            className="px-6 py-2 bg-zinc-100 hover:bg-white text-zinc-950 font-mono font-bold text-xs rounded-lg border border-zinc-100 transition-all self-start"
          >
            {isVerifying ? 'CHECKING…' : 'CHECK ALL CODES'}
          </button>
          {batchNote && <p className="text-[11px] font-mono text-zinc-500">{batchNote}</p>}
          {rows.some((r) => r.flags?.length) && (
            <p className="text-[11px] font-mono text-orange-300">
              ⚑ marks a code worth a second look (hover it, or open the full report). It's a hint, not proof.
            </p>
          )}
        </div>


        {readableRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono font-bold text-meter-300 uppercase">View</span>
            {(['levels', 'parts'] as const).map((v) => (
              <button
                key={v}
                onClick={() => setBatchView(v)}
                className={`px-3 py-1 rounded-lg text-xs font-mono font-bold border transition-colors ${
                  batchView === v ? 'bg-zinc-100 text-zinc-950 border-zinc-100' : 'bg-zinc-900 text-zinc-400 border-zinc-700 hover:border-zinc-500'
                }`}
              >
                {v === 'levels' ? 'CLASS GRID (BY LEVEL)' : 'BY PART'}
              </button>
            ))}
            <span className="text-[11px] font-mono text-zinc-500">Click a name to open that student's full report.</span>
          </div>
        )}

        {readableRows.length > 0 && batchView === 'levels' && (
          <ClassGrid
            rows={sortedRows}
            summary={classSummary}
            onOpen={(r) => setReportIndex(readableRows.indexOf(r))}
            onSort={() => handleSort('name')}
            sortAsc={sortField === 'name' ? sortAsc : null}
          />
        )}

        {rows.length > 0 && (batchView === 'parts' || readableRows.length === 0) && (
          <ScrollX>
            <table className="w-full text-left text-xs font-mono border-collapse">
              <thead>
                <tr className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
                  {sortHeader('name', 'Student')}
                  {sortHeader('assignment', 'Assignment')}
                  {sortHeader('total', 'Grade')}
                  <th className="p-3">Learn</th>
                  {sortHeader('drill', 'What Changed')}
                  {sortHeader('scenarios', 'Scenarios')}
                  {sortHeader('match', 'Match')}
                  {sortHeader('mymix', 'My Mix')}
                  <th className="p-3 whitespace-nowrap">Freq Tone ID</th>
                  <th className="p-3 whitespace-nowrap">Band ID</th>
                  <th className="p-3 whitespace-nowrap">Tweak</th>
                  <th className="p-3">Code</th>
                  <th className="p-3">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {sortedRows.map((r, idx) => {
                  const s = r.submission;
                  if (!s) {
                    return (
                      <tr key={idx} className="bg-rose-950/10">
                        <td className="p-3 text-rose-300" colSpan={13}>
                          Couldn't read this code: <span className="text-zinc-500">{r.rawCode.slice(0, 40)}…</span> (it may be
                          cut off. Ask the student to copy it again.)
                        </td>
                      </tr>
                    );
                  }
                  const readableIdx = readableRows.indexOf(r);
                  const a = assignmentOf(s);
                  const grade = computeGrade(s.scores, s.myMix, a);
                  const parts = grade.parts;
                  const cell = (id: AssignmentItem) => {
                    const part = parts.find((p) => p.id === id);
                    if (!part) return <span className="text-zinc-700" title="Not in this assignment">·</span>;
                    if (id === 'whatchanged' && s.legacy) return <span className="text-zinc-600">old code</span>;
                    return (
                      <span className={`whitespace-nowrap ${part.done >= part.total ? 'text-emerald-400' : part.started ? 'text-zinc-300' : 'text-amber-400'}`} title={part.detail}>
                        {part.done}/{part.total} done
                        {part.started && <span className="block text-[11px] text-zinc-400 font-normal">{part.percent}%</span>}
                      </span>
                    );
                  };
                  const odd = mostCommonAssignment !== null && assignmentKey(s) !== mostCommonAssignment;
                  const changes = s.myMix ? summarizeMixChanges(s.myMix) : null;
                  const isOpen = openChanges.includes(idx);
                  return (
                    <React.Fragment key={idx}>
                    <tr className="hover:bg-zinc-850/50">
                      <td className="p-3 font-semibold text-zinc-100">
                        <button onClick={() => setReportIndex(readableIdx)} className="hover:text-meter-300 hover:underline text-left">
                          {s.student.name}
                        </button>
                        <FlagMark flags={r.flags} />
                      </td>
                      <td className="p-3 text-zinc-400 whitespace-nowrap">
                        {assignmentName(a)}
                        {odd && (
                          <span
                            className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] bg-amber-950 text-amber-300 border border-amber-800"
                            title="This code was made with a different assignment link than most of the class"
                          >
                            DIFFERENT
                          </span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap"><TotalCell grade={grade} /></td>
                      <td className="p-3">{cell('learn')}</td>
                      <td className="p-3">{cell('whatchanged')}</td>
                      <td className="p-3">{cell('scenarios')}</td>
                      <td className="p-3">{cell('match')}</td>
                      <td className="p-3">
                        {s.myMix ? (
                          <span className="inline-flex items-center">
                          <button
                            onClick={() => onListenToMix(s.myMix!)}
                            className="px-2.5 py-1 bg-zinc-800 hover:bg-orange-950 hover:text-orange-300 text-zinc-300 rounded text-[10px] font-bold border border-zinc-700 transition-colors whitespace-nowrap"
                            title="Load this student's mix into the console and listen"
                          >
                            ▶ LISTEN ({countWords(s.myMix.explanation)}w)
                          </button>
                          {changes && (
                            <button
                              onClick={() => setOpenChanges((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]))}
                              className={`ml-1.5 px-2 py-1 rounded text-[10px] font-bold border transition-colors whitespace-nowrap ${
                                isOpen ? 'bg-orange-950 text-orange-300 border-orange-700' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-zinc-700'
                              }`}
                              title="Show every console setting this student changed from a fresh console"
                            >
                              {isOpen ? '▴' : '▾'} {changes.count} CHANGES
                            </button>
                          )}
                          </span>
                        ) : (
                          cell('mymix')
                        )}
                      </td>
                      <td className="p-3">{cell('freqid')}</td>
                      <td className="p-3">{cell('freqband')}</td>
                      <td className="p-3">{cell('freqtweak')}</td>
                      <td className="p-3">
                        {r.isValid ? (
                          <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-950 text-emerald-400 border border-emerald-800">OK</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] bg-rose-950 text-rose-400 border border-rose-800" title="The checksum doesn't match: this code was edited or damaged">
                            EDITED?
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <button
                          onClick={() => setReportIndex(readableIdx)}
                          className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded text-[10px] font-bold border border-zinc-600 transition-colors whitespace-nowrap"
                        >
                          FULL REPORT
                        </button>
                      </td>
                    </tr>
                    {isOpen && changes && (
                      <tr className="bg-zinc-950/70">
                        <td colSpan={99} className="px-3 pb-3 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1 text-[11px] font-mono">
                            {changes.rows.map((row) => (
                              <div key={row.name} className="flex gap-2">
                                <span className="font-bold text-zinc-300 whitespace-nowrap">{row.name}:</span>
                                <span className={row.changes.length ? 'text-zinc-400' : 'text-zinc-600 italic'}>
                                  {row.changes.length ? row.changes.join(', ') : 'untouched'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </ScrollX>
        )}

        {classSummary.length > 0 && (
          <div className="flex flex-col gap-3 bg-zinc-950 p-4 rounded-lg border border-zinc-800">
            <button onClick={() => setClassOpen(!classOpen)} className="flex flex-wrap items-center justify-between gap-2 text-left">
              <span className="text-xs font-mono font-bold text-meter-300 uppercase">
                {classOpen ? '▾' : '▸'} 3 · Class results by level
              </span>
              <span className="text-[11px] font-mono text-zinc-400">
                {readableRows.length} student{readableRows.length === 1 ? '' : 's'} · class average{' '}
                <strong className={totalGradeColor(classTotal)}>{classTotal}%</strong>
              </span>
            </button>
            {classOpen && (
              <>
                <p className="text-[11px] text-zinc-500 -mt-1">
                  Each level shows the class average and top score among students who did it, and how many did it out of
                  how many had it assigned.
                </p>
                <div className="flex flex-col gap-4">
                  {classSummary.map((c) => (
                    <div key={c.item.id} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-xs font-mono font-bold text-zinc-200">{c.item.label}</span>
                        <span className="text-[11px] font-mono text-zinc-500">
                          {c.item.id === 'learn' ? 'steps done' : 'part average'} {c.partAvg !== null ? <strong className={totalGradeColor(c.partAvg)}>{c.partAvg}%</strong> : <strong>—</strong>} ({c.students} student
                          {c.students === 1 ? '' : 's'})
                        </span>
                      </div>
                      {c.levels.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1">
                          {c.levels.map((l) => (
                            <div key={l.id} className={`flex justify-between gap-2 px-2 py-1 rounded border text-[10px] font-mono ${levelChipClass(c.item.id === 'learn' ? (l.done ? 100 : null) : l.avg)}`}>
                              <span className="truncate">{l.label}</span>
                              <span className="shrink-0">
                                {c.item.id === 'learn' ? (
                                  `${l.done}/${l.assigned} done`
                                ) : (
                                  <>
                                    <strong>{l.avg !== null ? `${l.avg}%` : '—'}</strong>
                                    {l.top !== null && <span className="opacity-70"> · top {l.top}%</span>} · {l.done}/{l.assigned}
                                  </>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <details className="flex flex-col gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3" open={!!bringMsg}>
          <summary className="cursor-pointer text-xs font-mono font-bold text-meter-300 uppercase">Bring in a student's code</summary>
          <p className="mt-2 text-[11px] font-mono text-zinc-400">
            For a student on a different computer, or whose browser lost their work: paste the last code they made. Their
            finished work comes onto this computer and they keep going. If the name in that code isn't the name they type
            later, their new code is flagged for you.
          </p>
          <textarea
            value={bringText}
            onChange={(e) => {
              setBringText(e.target.value);
              setBringMsg(null);
              setBringConfirm(false);
            }}
            rows={2}
            placeholder="Paste the student's last code (starts with ML3)"
            className="mt-2 w-full bg-zinc-900 border border-zinc-800 rounded-lg p-2 text-xs font-mono text-zinc-200 focus:border-zinc-400 select-text"
          />
          <button
            onClick={handleBringIn}
            disabled={!bringText.trim()}
            className="mt-2 self-start px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-100 font-mono font-bold text-xs rounded-lg border border-zinc-600"
          >
            {bringConfirm ? 'YES, BRING IT IN' : 'BRING IN'}
          </button>
          {bringMsg && <p className={`mt-2 text-[11px] font-mono ${bringMsg.ok ? 'text-emerald-300' : 'text-amber-300'}`}>{bringMsg.text}</p>}
        </details>
      </div>
      )}

      {/* POPUP MODAL: FULL STUDENT REPORT */}
      {report && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-zinc-900 border border-zinc-700 rounded-2xl max-w-4xl w-full p-4 sm:p-7 shadow-2xl flex flex-col gap-5 max-h-[92vh] overflow-y-auto text-zinc-100 font-sans">
            <div className="flex flex-wrap items-center justify-between border-b border-zinc-800 pb-4 gap-3">
              <div className="flex flex-col">
                <div className="flex flex-wrap items-center gap-2">
                  {previewSubmission ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-zinc-800 text-zinc-200 border border-zinc-500">PREVIEW</span>
                  ) : (
                    <select
                      value={reportIndex!}
                      onChange={(e) => setReportIndex(Number(e.target.value))}
                      className="bg-zinc-900 text-zinc-100 border border-zinc-500 rounded px-2 py-1 text-xs font-mono font-bold focus-visible:outline-2 focus-visible:outline-meter-300"
                      title="Jump to another student"
                    >
                      {readableRows.map((r, i) => {
                        const g = computeGrade(r.submission!.scores, r.submission!.myMix, assignmentOf(r.submission!));
                        return (
                          <option key={i} value={i}>
                            {i + 1}/{readableRows.length} · {r.submission!.student.name || 'Student'} · {g.total}%
                          </option>
                        );
                      })}
                    </select>
                  )}
                  {reportValid ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950 text-emerald-400 border border-emerald-700">✓ CODE OK</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-950 text-rose-400 border border-rose-700">⚠ EDITED OR DAMAGED</span>
                  )}
                  {report.legacy && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-zinc-800 text-zinc-400 border border-zinc-700">OLDER CODE FORMAT</span>
                  )}
                </div>
                {!previewSubmission && reportRow?.flags && reportRow.flags.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-0.5 text-[11px] font-mono text-orange-300">
                    {reportRow.flags.map((f) => (
                      <li key={f}>⚑ {f}</li>
                    ))}
                  </ul>
                )}
                <h3 className="text-2xl sm:text-3xl font-bold text-zinc-100 mt-1">{report.student.name || 'Student'}</h3>
                <span className="text-xs font-mono text-zinc-400">
                  Submitted {new Date(report.timestamp).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex flex-col items-end">
                  <span className="text-[11px] font-mono text-zinc-400">{reportGrade!.doneCount}/{reportGrade!.totalCount} DONE</span>
                  <span className={`text-3xl font-mono font-extrabold ${totalGradeColor(reportGrade!.total)}`}>{reportGrade!.total}%</span>
                </div>
                <button
                  onClick={closeReport}
                  className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-mono font-bold flex items-center justify-center border border-zinc-700 transition-colors"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Score parts for this student's assignment, level by level */}
            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-mono text-zinc-400">
                Assignment: <strong className="text-zinc-200">{assignmentName(assignmentOf(report))}</strong> · the % is on
                work done, split evenly across the parts started ({reportGrade!.parts.filter((p) => p.started).length} of {reportGrade!.parts.length})
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {reportGrade!.parts.map((part) => (
                  <div key={part.id} className="bg-zinc-950 p-3 rounded-lg border border-zinc-800">
                    <span className="text-[10px] font-mono text-zinc-400 uppercase font-semibold">{part.label}</span>
                    <PartScore part={part} />
                    <LevelChips part={part} compact showFlags={!previewSubmission} />
                  </div>
                ))}
              </div>
            </div>

            {/* My Mix */}
            {(assignmentOf(report).items.includes('mymix') || report.myMix) && (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-bold text-orange-400 uppercase tracking-wider">My Mix</h4>
              {report.myMix ? (
                <>
                  <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-800 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-mono text-zinc-400">
                        Song: <strong className="text-zinc-200">{songTitle(report.myMix.songId)}</strong> ·{' '}
                        {countWords(report.myMix.explanation)} words
                      </span>
                      <button
                        onClick={() => {
                          onListenToMix(report.myMix!);
                          closeReport();
                        }}
                        className="px-3 py-1.5 bg-orange-600 hover:bg-orange-500 text-white font-mono font-bold text-xs rounded-lg transition-colors"
                      >
                        ▶ LISTEN IN CONSOLE
                      </button>
                    </div>
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap select-text">
                      {report.myMix.explanation || <span className="text-zinc-500 italic">No explanation written.</span>}
                    </p>
                  </div>
                  <MixSettingsTable channels={report.myMix.channels} master={report.myMix.master} />
                </>
              ) : (
                <span className="text-xs font-mono text-zinc-500">No My Mix in this submission.</span>
              )}
            </div>
            )}

            {/* Modal actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => {
                    const text =
                      `MIXERLAB REPORT: ${report.student.name}\n` +
                      `Assignment: ${assignmentName(assignmentOf(report))}\n` +
                      `Submitted: ${new Date(report.timestamp).toLocaleString()}\n` +
                      `Done: ${reportGrade!.doneCount} of ${reportGrade!.totalCount}\nGrade on what's done: ${reportGrade!.total}%\n` +
                      reportGrade!.parts
                        .map(
                          (p) =>
                            `${p.label}: ${p.detail}${p.started ? `, ${p.percent}%` : ''}\n` +
                            (p.id === 'learn'
                              ? ''
                              : p.levels.map((l) => `   ${l.label}: ${l.pct !== null ? `${l.pct}%` : 'not done'}\n`).join(''))
                        )
                        .join('') +
                      (report.myMix ? `My Mix, ${songTitle(report.myMix.songId)}: ${report.myMix.explanation}\n` : '') +
                      `Code check: ${reportValid ? 'OK' : 'EDITED OR DAMAGED'}\n`;
                    navigator.clipboard.writeText(text);
                    setCopiedReportText(true);
                    setTimeout(() => setCopiedReportText(false), 2000);
                  }}
                  className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-750 text-zinc-300 font-mono text-xs rounded-lg border border-zinc-700 transition-colors"
                >
                  {copiedReportText ? '✓ COPIED' : 'COPY TEXT SUMMARY'}
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-750 text-zinc-300 font-mono text-xs rounded-lg border border-zinc-700 transition-colors"
                >
                  PRINT / SAVE PDF
                </button>
              </div>
              <div className="flex items-center gap-2">
                {!previewSubmission && reportIndex !== null && (
                  <>
                    <button
                      onClick={() => setReportIndex(Math.max(0, reportIndex - 1))}
                      disabled={reportIndex === 0}
                      className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 text-zinc-200 font-mono font-bold text-xs rounded-lg transition-colors"
                    >
                      ← PREV
                    </button>
                    <button
                      onClick={() => setReportIndex(Math.min(readableRows.length - 1, reportIndex + 1))}
                      disabled={reportIndex >= readableRows.length - 1}
                      className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 text-zinc-200 font-mono font-bold text-xs rounded-lg transition-colors"
                    >
                      NEXT →
                    </button>
                  </>
                )}
                <button
                  onClick={closeReport}
                  className="px-5 py-2 bg-zinc-700 hover:bg-zinc-600 text-zinc-100 font-mono font-bold text-xs rounded-lg transition-colors"
                >
                  CLOSE
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const MixSettingsTable: React.FC<{ channels: ChannelSettings[]; master: MasterSettings }> = ({ channels, master }) => (
  <>
    <ScrollX>
      <table className="w-full text-left text-[11px] font-mono border-collapse">
        <thead>
          <tr className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
            <th className="p-2">Channel</th>
            <th className="p-2">Gain</th>
            <th className="p-2">HPF</th>
            <th className="p-2">Comp</th>
            <th className="p-2">Low</th>
            <th className="p-2">Mid</th>
            <th className="p-2">High</th>
            <th className="p-2">FX</th>
            <th className="p-2">Pan</th>
            <th className="p-2">Fader</th>
            <th className="p-2">Mute</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {channels.map((c) => (
            <tr key={c.id}>
              <td className="p-2 font-bold text-zinc-200 whitespace-nowrap">
                {c.id}. {c.name}
              </td>
              <td className="p-2 text-zinc-300">{fmtDb(c.gain)}</td>
              <td className="p-2">{c.lowCut100Hz ? <span className="text-emerald-400 font-bold">ON</span> : <span className="text-zinc-600">off</span>}</td>
              <td className="p-2">{c.comp > 0 ? <span className="text-orange-400 font-bold">{Math.round(c.comp)}</span> : <span className="text-zinc-600">off</span>}</td>
              <td className="p-2 text-zinc-300">{fmtDb(c.eqLow)}</td>
              <td className="p-2 text-zinc-300">
                {fmtDb(c.eqMid)}
                {c.eqMid !== 0 && <span className="text-zinc-500"> @{c.eqMidFreq >= 1000 ? `${(c.eqMidFreq / 1000).toFixed(1)}k` : Math.round(c.eqMidFreq)}</span>}
              </td>
              <td className="p-2 text-zinc-300">{fmtDb(c.eqHigh)}</td>
              <td className="p-2 text-zinc-300">{fmtDb(c.fxPost)}</td>
              <td className="p-2 text-zinc-300">{fmtPan(c.pan)}</td>
              <td className="p-2 font-bold text-zinc-100">{fmtDb(c.faderLevel)}</td>
              <td className="p-2">{c.mute ? <span className="text-rose-400 font-bold">MUTED</span> : <span className="text-zinc-600">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollX>
    <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 text-[11px] font-mono flex flex-wrap items-center gap-x-5 gap-y-1 text-zinc-300">
      <span>
        <strong>Main fader:</strong> {fmtDb(master.mainFader)} dB
      </span>
      <span>
        <strong>FX:</strong> {master.fxType} · return {fmtDb(master.fxReturn)} dB{master.fxMute ? ' (muted)' : ''}
      </span>
    </div>
  </>
);

type ClassSummaryItem = {
  item: { id: AssignmentItem; label: string };
  students: number;
  partAvg: number | null;
  levels: { id: string; label: string; assigned: number; done: number; avg: number | null; top: number | null }[];
};

/** Short column heading for a level: "L3", "#4", or a reference's first word. */
const shortLevel = (label: string) => label.split(/[ :]/)[0];

/**
 * The whole class at a glance: one row per student, one coloured cell per assigned level, with the
 * class average along the top. Learn shows steps done; parts without levels show one cell.
 */
const ClassGrid: React.FC<{
  rows: VerifiedRow[];
  summary: ClassSummaryItem[];
  onOpen: (r: VerifiedRow) => void;
  onSort: () => void;
  sortAsc: boolean | null;
}> = ({ rows, summary, onOpen, onSort, sortAsc }) => {
  // Columns: per item, its levels (or a single column for Learn / What Changed / My Mix)
  const cols = summary.flatMap((c) =>
    c.item.id === 'learn' || c.levels.length === 0
      ? [{ item: c.item, id: '*', head: c.item.id === 'learn' ? 'steps' : '%', title: c.item.label, about: undefined as string | undefined, avg: c.partAvg as number | null, sub: `${c.students}` }]
      : c.levels.map((l) => ({
          item: c.item,
          id: l.id,
          head: shortLevel(l.label),
          title: l.label,
          about: levelCatalog(c.item.id).find((x) => x.id === l.id)?.about,
          avg: l.avg,
          sub: `${l.done}/${l.assigned}`
        }))
  );
  const groups = summary.map((c) => ({ label: c.item.label, span: c.item.id === 'learn' || c.levels.length === 0 ? 1 : c.levels.length }));
  const cellClass = (pct: number | null) => `${levelChipClass(pct)} border`;
  return (
    <>
    <ScrollX>
      <table className="text-[11px] font-mono border-collapse w-full">
        <thead>
          <tr className="bg-zinc-950 text-zinc-400">
            <th className="sticky left-0 z-10 bg-zinc-950 p-2" />
            <th className="p-2" />
            {groups.map((g, i) => (
              <th key={i} colSpan={g.span} className="p-1.5 text-center border-l border-zinc-800 whitespace-nowrap text-zinc-300">
                {g.label.replace(' (Learn)', '')}
              </th>
            ))}
          </tr>
          <tr className="bg-zinc-950 text-zinc-500 border-b border-zinc-800">
            <th onClick={onSort} className="sticky left-0 z-10 bg-zinc-950 p-2 text-left cursor-pointer hover:text-white whitespace-nowrap">
              Student {sortAsc === null ? '' : sortAsc ? '▲' : '▼'}
            </th>
            <th className="p-2 text-left">Grade</th>
            {cols.map((c, i) => (
              <th key={i} className="p-1 text-center font-normal whitespace-nowrap">
                {/* Hover (or tap, on touch screens) shows what the level is */}
                <span className="relative inline-block group">
                  <button
                    type="button"
                    className="underline decoration-dotted decoration-zinc-600 underline-offset-2 hover:text-zinc-200 focus:text-zinc-200 cursor-help"
                    aria-label={`${c.title}${c.about ? `: ${c.about}` : ''}`}
                  >
                    {c.head}
                  </button>
                  <span
                    role="tooltip"
                    className={`pointer-events-none absolute top-full mt-1 z-30 w-56 whitespace-normal text-left rounded-md border border-zinc-600 bg-zinc-800 px-2.5 py-2 shadow-xl text-[11px] leading-snug text-zinc-200 opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-opacity ${
                      i > cols.length / 2 ? 'right-0' : 'left-0'
                    }`}
                  >
                    <strong className="block text-zinc-50">
                      {c.id === '*' ? c.title : `${c.item.label.replace(' (Learn)', '')}: ${c.title}`}
                    </strong>
                    {c.about && <span className="block mt-0.5 text-zinc-400">{c.about}</span>}
                    {c.avg !== null && (
                      <span className="block mt-1 text-zinc-400">
                        Class average {c.avg}% · {c.sub} {c.item.id === 'learn' || c.id === '*' ? 'students' : 'did it'}
                      </span>
                    )}
                  </span>
                </span>
              </th>
            ))}
          </tr>
          <tr className="bg-zinc-900 border-b border-zinc-700">
            <th className="sticky left-0 z-10 bg-zinc-900 p-2 text-left text-meter-300 whitespace-nowrap">Class average</th>
            <th className="p-2" />
            {cols.map((c, i) => (
              <td
                key={i}
                title={c.item.id === 'learn' ? `${c.title}: average share of steps done` : `${c.title}: class average of students who did it (${c.sub})`}
                className={`p-1 text-center font-bold ${cellClass(c.avg)}`}
              >
                {c.avg !== null ? c.avg : '—'}
              </td>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => {
            const s = r.submission;
            if (!s) {
              return (
                <tr key={idx}>
                  <td colSpan={99} className="p-2 text-rose-300">
                    Couldn't read a code ({r.rawCode.slice(0, 24)}…). Ask the student to copy it again.
                  </td>
                </tr>
              );
            }
            const g = computeGrade(s.scores, s.myMix, assignmentOf(s));
            return (
              <tr key={idx} className="border-b border-zinc-850 hover:bg-zinc-850/40">
                <td className="sticky left-0 z-10 bg-zinc-900 p-2 whitespace-nowrap">
                  <button onClick={() => onOpen(r)} className="font-semibold text-zinc-100 hover:text-meter-300 hover:underline text-left">
                    {s.student.name || 'Student'}
                  </button>
                  {!r.isValid && <span className="ml-1 text-rose-400" title="Edited or damaged code">⚠</span>}
                  <FlagMark flags={r.flags} />
                </td>
                <td className="p-2 whitespace-nowrap"><TotalCell grade={g} /></td>
                {cols.map((c, i) => {
                  const part = g.parts.find((p) => p.id === c.item.id);
                  if (!part) return <td key={i} className="p-1 text-center text-zinc-700" title="Not in this student's assignment">·</td>;
                  if (c.id === '*') {
                    const pct = !part.started ? null : part.id === 'learn' ? Math.round((100 * part.done) / part.total) : part.percent;
                    return (
                      <td key={i} title={`${part.label}: ${part.detail}`} className={`p-1 text-center ${cellClass(pct)}`}>
                        {part.id === 'learn' ? `${part.done}/${part.total}` : pct !== null ? pct : '—'}
                      </td>
                    );
                  }
                  const l = part.levels.find((x) => x.id === c.id);
                  if (!l) return <td key={i} className="p-1 text-center text-zinc-700" title="Not in this student's assignment">·</td>;
                  const tip = `${l.label}: ${l.pct !== null ? `${l.pct}%` : 'not done yet'}${l.tries !== undefined ? ` (${triesText(l)})` : ''}${l.flag ? `\n⚑ ${l.flag}` : ''}`;
                  return (
                    <td key={i} title={tip} className={`p-1 text-center ${cellClass(l.pct)}`}>
                      {l.pct !== null ? l.pct : '—'}
                      {l.flag && <span className="text-orange-300">⚑</span>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
      <p className="px-1 pt-1.5 text-[11px] font-mono text-zinc-400">
        Cells are each student's best % on that level (— = not done yet, · = not assigned to them). The grade is on the work they did; "x/y done" shows how much that is. Hover a heading for the level's
        full name, or a cell for tries and time. ⚑ = worth a look: a high score with no finished run on record, or one faster than
        8 questions can really be played. Colours: 85%+ green, 60–84% yellow, under 60% red.
      </p>
    </>
  );
};
