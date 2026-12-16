import { MyMix } from '../types/audio';
import { BUILTIN_SONGS } from '../audio/songs';
import { GradePart } from './assignment';

/**
 * "What you did": a few plain sentences about the student's own work, shown on the
 * Grade Report before the score and code. Built only from what the student did here;
 * nothing is stored.
 */
export function workSummary(parts: GradePart[], opts: { whatChangedBest: number; myMix: MyMix | null }): string[] {
  const out: string[] = [];
  const name = (label: string) => label.replace(/^#\d+\s*/, '');
  const list = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

  for (const p of parts) {
    const tried = p.levels.filter((l) => l.pct !== null);
    switch (p.id) {
      case 'learn':
        if (p.percent > 0) {
          const m = p.detail.match(/(\d+)\/(\d+)/);
          out.push(m ? `Learn: you finished ${m[1]} of the ${m[2]} steps on how the console works.` : `Learn: ${p.detail}.`);
        }
        break;
      case 'scenarios': {
        const solved = p.levels.filter((l) => (l.pct ?? 0) >= 100).map((l) => name(l.label));
        if (solved.length) out.push(`Scenarios: you fixed ${list(solved)}.`);
        break;
      }
      case 'whatchanged':
        if (opts.whatChangedBest > 0) out.push(`What Changed?: your best run heard ${opts.whatChangedBest} of 8 changes.`);
        break;
      case 'match': {
        if (!tried.length) break;
        const best = tried.reduce((a, b) => ((b.pct ?? 0) > (a.pct ?? 0) ? b : a));
        out.push(`Match the Mix: you tried ${tried.length === 1 ? 'one reference' : `${tried.length} references`}; your closest was ${name(best.label)}.`);
        break;
      }
      case 'mymix': {
        const m = opts.myMix;
        if (!m) break;
        const song = BUILTIN_SONGS.find((s) => s.id === m.songId)?.title.replace(/\s*\(.*\)$/, '') ?? 'your song';
        const ch = m.channels;
        const left = ch.filter((c) => c.pan <= -0.2).map((c) => c.name);
        const right = ch.filter((c) => c.pan >= 0.2).map((c) => c.name);
        const eqd = ch.filter((c) => c.eqLow !== 0 || c.eqMid !== 0 || c.eqHigh !== 0).map((c) => c.name);
        const fx = ch.filter((c) => c.fxPost > -60).map((c) => c.name);
        const bits: string[] = [];
        if (left.length || right.length)
          bits.push(`panned ${[left.length ? `${list(left)} left` : '', right.length ? `${list(right)} right` : ''].filter(Boolean).join(' and ')}`);
        if (eqd.length) bits.push(`shaped the EQ on ${list(eqd)}`);
        if (fx.length) bits.push(`sent ${list(fx)} to the effect`);
        out.push(`My Mix (${song}): ${bits.length ? `you ${list(bits)}.` : 'you mixed it with the faders.'}`);
        const words = m.explanation.trim().split(/\s+/).filter(Boolean);
        if (words.length) out.push(`In your words: “${words.slice(0, 24).join(' ')}${words.length > 24 ? '…' : ''}”`);
        break;
      }
      default: {
        // EQ Wizard sections
        if (!tried.length) break;
        const best = tried.reduce((a, b) => ((b.pct ?? 0) > (a.pct ?? 0) ? b : a));
        out.push(`${p.label}: you finished ${tried.length} of ${p.total} levels; your best was ${best.pct}% on ${name(best.label)}.`);
      }
    }
  }
  return out;
}
