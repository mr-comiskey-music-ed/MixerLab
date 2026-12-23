/**
 * Whose code is it? In a pasted Google Classroom page the student's name sits a few lines above the code.
 * Looks back from a line to the nearest one that reads like a name, stopping at the previous student's code.
 */
const NOISE = /^(turned in( late)?|assigned|missing|late|done late|returned|graded|resubmitted|not turned in|add (a )?(private |class )?comment.*|private comments?|no attachments?|student work|instructions|your work|unsubmit|view|open|details)$/i;
const NAME = /^\p{L}[\p{L}\p{M}'’.\-]*(?:,?\s+\p{L}[\p{L}\p{M}'’.\-]*){0,4}$/u;
const DATE = /^(mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|today|yesterday)[a-z]*\.?(\s|,|$).*\d/i;

export function nearbyName(lines: string[], at: number, isCode: (line: string) => boolean): string {
  for (let i = at - 1, seen = 0; i >= 0 && seen < 5; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    if (isCode(line)) return '';
    seen++;
    if (NOISE.test(line) || DATE.test(line) || line.length > 40 || !NAME.test(line)) continue;
    return line;
  }
  return '';
}
