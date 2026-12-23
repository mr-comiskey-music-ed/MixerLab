# Tests

`npm test` runs them. `npm run build` runs them first, so if one fails, the new version doesn't go live and
the working one stays up.

- `codes.test.ts`: student codes, including real old ones frozen in `fixtures/old-codes.json`. A code a
  student already turned in must always open, with the same work inside. Never edit those codes.
- `grading.test.ts`: the grading rules, in plain numbers.
- `autosave.test.ts`: saving and restoring in the student's own browser, never a name.
- `activities.test.ts`: every activity can be finished, and none is already finished when it opens.

If a grading rule changes on purpose, update the expected numbers in `grading.test.ts` and the grades (not the
codes) in the fixture, and say so in CLAUDE.md.
