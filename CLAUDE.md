# MixerLab

## Purpose
A mixing console simulator (modeled on a Mackie mixer). Students learn
what each control does, then train their ears and make mixing decisions
on purpose. Drills are the means; the goal is students mixing with
intention and explaining their choices.

## Hard rules
- Never store student data of any kind, not even names. No backend,
  with one approved exception: `api/tone-scores.ts` keeps only runs,
  score sum and top score per Freq Tone ID level (no names, IDs or
  IPs) in the Upstash Redis store linked on Vercel (`KV_REST_API_URL`,
  `KV_REST_API_TOKEN`). It's for fun, can be faked, and must never
  feed a grade.
- Students show work with a base64 code pasted into Google Classroom.
- Must run well on Chromebooks and stay lightweight. Screen space on
  small screens is a real constraint.
- Deployed on Vercel at mixerlab.mrcomiskey.com. Work on a
  branch and don't push to main unless I say so.
- Touch screens must clearly separate swipe-to-scroll from
  touch-and-drag on knobs. Hold-to-grab (swipe scrolls, hold ~150 ms
  then drag turns, double tap resets; `src/utils/useTouchGrab.ts`) is
  merged, alongside keyboard knob control. Not yet tested on a real
  touch device.

## Tech
- Vite + React 19 + TypeScript + Tailwind v4. `npm run dev` (port 3000),
  `npm run build`, `npm run lint` (tsc type check).
- `npm test` checks codes, grading, autosave, and the activities (`tests/`,
  no extra packages). `npm run build` runs it first, so a failing test
  keeps the new version from going live. Old codes in
  `tests/fixtures/old-codes.json` must always open; never edit them. If a
  grading rule changes on purpose, update the expected numbers too. Add
  a test with every new grading rule, code field, or activity.
- Grading and question logic lives in `src/utils/` (`scenarios.ts`,
  `whatChanged.ts`, `matchMix.ts`, `assignment.ts`), not in the screens.
- Speed (measured Dec 2026 on a processor slowed 4x): meters and the song
  clock live outside React in `src/utils/meterStore.ts`. Moving lights go
  in `LiveMeters.tsx` and read one value with `useMeter`; never pass
  meter readings down as props (that redrew the whole console 60 times a
  second and used 97% of the processor; now about 30%).
- The sound engine rests after 20 s of silence (`wake`/`restSoon`), only
  the graphic EQ in use is connected, and songs download only when a tab
  that plays them opens (`ensureSong`). At most 2 songs stay in memory.
  `vercel.json` lets browsers keep the audio for a day.
- Songs: `src/audio/songs.ts`; stems in `public/audio/`. MP3 VBR quality 3
  (20 MB in all, was 51), re-made Dec 2026 to the exact same length and
  start so loops stay tight; the 320 kbps originals are in git history.
  Challenges quietly fetches the next Match the Mix song (`prefetchSong`).
- EQ Wizard clips are pre-cut into `public/eq/` and listed in
  `public/eq/clips.json`. Rebuild with `bun scripts/make-eq-clips.ts`
  (needs ffmpeg) after changing songs or stem trims.
- Status (Dec 23, 2026): the playthrough fixes, tests, speed work, and classroom
  feedback (`cleanup-tests-speed`) are merged to main and live. Start new work on a
  new branch from main.
- Started in Google AI Studio; its leftover files have been removed.

## Structure
- Top tabs, colored like a level meter (green → yellow → orange → red):
  Learn and Mix Console (green), Challenges (yellow), EQ Wizard
  (orange), Turn In (red, last).
- Challenges sub-tabs: Scenarios, What Changed?, Match the Mix, My Mix
  (more may come).
- Teachers build an assignment link in Turn In's Teacher Tools (`?a=` letters,
  `?t=` title, optional `?l=` levels like `f1.2.3~s1.2`; scenario
  numbers there are internal ids, so build links with the builder); nothing is
  stored. Assignable items: Learn, each challenge type,
  and each EQ Wizard section, and within them individual levels
  (scenarios, Match references, EQ Wizard levels). Unassigned ones are
  hidden from students. An assignment link shows a checklist bar under
  the tabs (one checkbox chip per part, ticked when done, the next one
  highlighted, a "Next: …" button that pulses once the current part is
  done) and opens on the first part; Turn In lists what's left.
  EQ Wizard marks the "UP NEXT" level and results offer "Next: Level n".
  Grade is an even split across assigned parts
  (weighting may change later).
- Unfinished work never counts against a grade (Miles' call, Dec 2026).
  Everywhere shows "3/10 done" first, then the % on what was done. A
  part's % averages its levels done; the total averages the parts
  started (`GradePart.started`); a part not started shows "—". Learn is
  100% once a step is done (its count shows how far they got). Teachers
  see both numbers in the grid, By Part, reports, and the CSV.
- 50% floor on everything tried: What Changed? is 50 + up to 50 for the
  changes heard (`whatChangedPct`), My Mix is 50 + up to 50 for reaching
  40 words, once there are words or any console change. Codes keep raw
  results, so older codes regrade by these rules.
- Scenarios: 10, easy ones first (panning, "show too loud"). Written
  around Card Game.
- What Changed?: 8 questions, uses the Quack song. Its synth tracks
  sound alike, so changes must be big or hinted. The four answers are
  always 2 parts x 2 changes, so the right one can't be spotted by
  comparing the wording (it used to be the odd one out). HIGH EQ
  questions skip the guitars, which have nothing up there to change.
- A scenario fix that silences a part (GAIN or fader all the way down,
  mute) doesn't pass (`checkScenario`). A scenario's console is loaded
  before its screen shows, or the student's own mix could solve it.
- Match the Mix: blind A/B (switch hidden reference A vs own mix B).
  Three references: Free, Give My Heart, Summertime. More may come.
  Each has only 6 big changes (3 pans, 2 volumes, 1 EQ), mostly panning,
  and students are told how many of each (Miles' call, Dec 2026). EQ goes
  only where that part really has sound (`audibleEq`, measured from the
  stems) and avoids LOW, which Chromebook speakers can't play. Each
  change is worth the same; faders count by balance; stray moves cost
  points only if you can hear them (`judgeMatch`).
- Match the Mix rounds (like 3D Mix Lab): one CHECK MY MATCH (score plus
  "Panning: 1 of 3 right", no part names), then keep working at 75%
  (`KEEP_WORKING_SHARE`; the score never drops below the check), then
  FINALIZE MIX locks it for good (no retry, Miles' call), shows the
  answers, and leads to the next mix.
  Kept in `matchRounds` (autosave, and `r` in codes). Older scores have no
  round: they count as finished, but the student can still do the new version, and
  the better score counts. Checked but not finalized counts toward the
  %, but not as done. The same % shows on the tab and on Turn In
  (`matchGradePct`: 50 + half the match).
- My Mix: students explain their choices in text (minimum word count).
- Learn has its own console: the student's mix is put aside and comes
  back when they leave. Its SOLO step plays the whole band.
- Learn always uses Card Game, whatever song was open, and puts that song
  back afterwards. Every step opens on a clean channel and its own sound:
  white noise on steps 1, 2, and 4, drums on the rest (`goToStep`,
  `stepSource`). Step 5 starts with FX RETURN all the way down and needs
  FX and FX RETURN both up; step 10 needs LOW, MID, and HIGH all moved.
- Learn's noise is turned down after the channel (`loadTestSignal`), so
  PEAK and COMP still react, and sounds as loud as the drums (Miles' call). It
  fades in over 2 s every time. A "Turn your volume down first" note shows
  until something has played.
- Pan reads L/R 0-64 everywhere, like the knob.
- One-knob orange compressor under the gain knob with an
  off/green/yellow/red light, with its own Learn step.

## EQ Wizard
Three sections, each 6 levels x 8 questions:
- Freq Tone ID: identify sine tones via translucent answer boxes over
  a 31-band EQ. Levels 1-4 use named regions, level 5 a 10-band EQ,
  level 6 the 31-band. Each finished run is sent (level + score only)
  to the anonymous "Everyone on MixerLab" average / high score shown
  on the level cards and results; it hides itself if the API is down.
- Freq Band ID: identify boosted/cut bands in EQ'd music clips with an
  original/altered toggle. Levels 1-4 are 3-band, 5-6 are 5-band with
  vocabulary like Punch/Boom, Warmth/Mud/Boxiness (250-500 Hz), and Body/Nasal/Honky
  (500 Hz-2 kHz).
- Freq Tweak: match an example using the app's channel EQ (analog for
  Q1-4, digital for Q5-8). Questions 7-8 change 2 bands. Any moved knob
  scores at least 20% on a question (so a minimal-effort level is 60%).
  Scoring is generous: gains within 1.5 dB are full credit, fading to 0
  at 10 dB off; MID FREQ within 1/3 octave, fading to 0 at 1.5 octaves.
  LOW changes only go on parts with real bass (lowShare >= 0.3: drums,
  bass, 808s, big synths, distorted guitar).
- Space bar plays (and in Band ID / Tweak, stops) the audio in every
  section; it must never press Next or Submit.
- All three sections: finishing a level earns 50%, the other 50% is
  accuracy. Question draws are balanced so levels are equally hard for
  everyone (each answer equally often, values spread across the range).
- Graphic EQs (10-band, 31-band) are on the mains only, in a fold-out
  panel; EQ Wizard reuses the same component.
- Clips come from all six songs, Quack included. Free's Vox Dbl/Ad Lib
  stem is excluded from Freq Tweak (already over-accentuated in the
  mids). Tubular skips its filtered intro.
- Based partly on the FreqHero ear-training site. ISO Frequencies and
  Parametric EQ levels were dropped.

## Songs
- Six set-in-stone songs, in dropdown order: Card Game (Indie; default,
  used by Learn and Scenarios), Free (Hip Hop), Give My Heart (Rock),
  Tubular (Hip Hop beat), Summertime (Afrobeat), Quack (Funk Groove).
  Dropdown titles include artist credits where known.
- Floating is dropped, and its stems are deleted.
- Channel order: drums, other percussion, bass, chords/pads/synths/
  guitars; anything labelled melody goes on channel 6. No _TrackName
  suffix in channel labels. About 13 characters fit on the digital
  console.
- Summertime track 5 is "Ear Candy" (plucked synth + pitched vocal stab).
- Card Game's acoustic guitar track has heavy vocal bleed and could
  look mislabeled. Note it wherever that stem matters (the Condenser
  Mic scenario already does).
- Channel EQ shelf corners: LOW 120 Hz / HIGH 8 kHz app-wide; LOW
  150 Hz / HIGH 6 kHz in Freq Tweak (`src/audio/eqCorners.ts`). EQ
  changes should be obvious even on poor listening devices.

## Grading
- The last tab is **TURN IN** (was GRADE REPORT; same pattern across all the labs, Dec 2026): "TURN IN YOUR
  WORK", Your Name (placeholder "First name and last initial"), GET MY CODE. The assignment checklist's last
  chip was already "Turn In". Learn's last button says "NEXT: <next assigned part>" under an assignment link.
- Teacher Tools also has **Bring in a student's code** (at the end of the desk; Miles' call: restoring from a
  code is teacher-only, never on the student page). It adds the code's work to this computer, keeping the best
  score per level, and asks once before it does. If the student then types a different name, their next code
  carries `o` = the brought-in name (new optional key) and is flagged.
- Batch flags (⚑, teacher only, also in the CSV's "Worth a look"): the same exact code pasted more than once,
  brought in from another name's code, more than one code with one name, the same My Mix explanation word for
  word or the same My Mix settings (3+ changes) under two names. Edited/damaged codes and EQ Wizard timing keep
  their own marks.
- Turn In and the grading desk keep their state (name, code, pasted
  class, sort) across tabs with `useKept` (memory only, never stored),
  so LISTEN doesn't lose the class. Broken codes are listed with the
  nearest student name in the paste (`nearbyName`).
- Bringing in a code also brings its My Mix, unless this computer's My
  Mix already has work; the message says which happened.
- Start Fresh has an Undo bar until new work is saved over the old.
- Turn In has no "Anti-Tamper" wording and no Class Period/Student
  ID input.
- Total grade colors: 0-59% red, 60-84% yellow, 85-100% green.
- Teacher batch grading parses codes (they start with `ML3`) out of a
  pasted whole Google Classroom page (names, returns, other text), like
  SynthLab.
- The Teacher Grading Desk sits behind a "Teacher Tools" button at the
  bottom of Turn In (closed by default, for everyone).
- The grading desk opens on a class grid (student rows, one coloured
  cell per level, class average on top); a By Part table and a full
  report per student (with a dropdown to jump between students) too.
- EQ Wizard codes carry tries and best-run time per level. The teacher
  view (never the student's preview) flags ⚑ a score with no finished
  run recorded (likely an edited autosave) or a high score (85%+)
  faster than 8 questions can be played (Tone ID 20 s, Band ID 40 s,
  Tweak 60 s). Codes from before this have no flags. Client-only, so
  it raises the bar but can't stop a determined cheater.

## Design
- No makes or models (Mackie, SM58, ...) anywhere students can see.
- Teal is dropped as an accent. Level-meter colors (green, yellow,
  orange, red) are the primary colors. Don't use red/green where text
  could read as correct/incorrect. Teal is fine on the MID SWEEP / MID
  GAIN knobs and channel colors, where the digital EQ view needs
  blue-adjacent colors.
- Fonts: Barlow Condensed for headings and tabs (the logo's font),
  JetBrains Mono for body text and console lettering, Plus Jakarta Sans
  for short description lines. Small function-over-form console
  lettering.

## Design review (Dec 2026)
A full critique (26/40) is saved in `.impeccable/critique/`. Decisions:
- Knobs are keyboard sliders (Tab to focus; arrows, Shift+arrow fine,
  Page Up/Down, Home/Delete resets). Kept through the
  `touch-hold-to-grab` merge.
- Console strip uses `safe center` so channel 1 is reachable on phones.
- Leave the small 8-10px console lettering and the purple/indigo knob
  colours as they are.
- Chromebook layout (built): Scenarios keep all 6 channels so students
  look around; on wide screens (lg+) the scenario card is pinned in a
  left column beside the console, and the 10 scenario buttons are a
  ‹ dropdown › picker. On narrow screens a slim task bar pins over the
  console once the card scrolls away. Learn pins the lesson card on lg+
  and scrolls the step's spotlighted part of the strip into view.
  Mix Console and My Mix keep all 6 channels.
- Turn In ending (done): a "What you did" panel
  (`src/utils/workSummary.ts`) lists the student's own work in plain
  sentences (scenarios fixed, best runs, My Mix pans/EQ/FX and the start
  of their explanation) above the name and GET MY CODE button; "Score by
  part" comes after. The code turns amber "Out of date" once work or
  name changes. Grading harshness has only been tuned in EQ Wizard.
- Teacher desk stays tucked behind the "Teacher Tools" button.
- Meter colours are the primary colours. Other console colours may
  appear elsewhere if they don't feel disconnected; fuchsia/sky/purple
  screen themes are gone (done). A/B toggles: A is light neutral, B is
  the tab's meter colour. Right/wrong answers keep emerald/rose, as in
  EQ Wizard. Play/pause buttons use dark text on emerald-500/amber-500.
- Teacher desk is neutral (white primary buttons, light selected chips),
  with meter-coloured section labels. When Teacher Tools is open the
  desk moves to the top and the student report folds to one line
  ("Show ▾"). Pasted text that starts with ML3 but isn't a whole code is
  listed by name in the batch note. Wide grade tables fade on the right
  with a "more ›" hint while columns are hidden.
- The assignment bar is neutral; each chip and the "Next" button take
  the colour of the tab that part lives on. The Learn part is called
  "Learn" everywhere (no "Mixer Academy" in the UI).
- Turn In shows "x/y done" and the % in neutral until every
  assigned level is done; the red/yellow/green colours apply after.
  "Not finished yet!" is always yellow. Class average shows "—" for
  parts no one has done.
- Accessibility (done): App has one hidden polite live region
  (`#sr-status`); call `announce()` from `src/utils/announce.ts` for
  things students notice on screen (scenario solved, right/wrong in What
  Changed? and EQ Wizard, Match score, code ready). A global
  `:focus-visible` ring in the tab's meter colour replaces per-element
  `focus:outline-none`. Pulse animations stop under reduced motion.
  Learn shows "Finish TRY IT to continue" beside a grey NEXT.
- Header (done): LOAD MULTITRACK only on Mix Console; tagline hidden
  below md; transport hidden on Turn In and EQ Wizard; header
  play/stop hidden on Learn, What Changed? and Match the Mix (they have
  their own PLAY; Space still plays; song menu and scrubber stay). The tab/transport row is one fixed
  height on lg+ (the song menu and scrubber shrink instead of wrapping), so switching tabs never moves the page. Tabs
  wrap to two rows on phones instead of scrolling; tabs and transport
  buttons get bigger on touch screens (`pointer-coarse:`).
- Without an assignment link the app opens on Learn (switched right
  after the audio engine starts). Mix Console still shows a dismissable
  "New here? Start with LEARN" banner until a Learn step is done.
- The audio engine keeps stems loaded over a song (Learn's test noise, a
  student's LOAD STEM file) when that song finishes downloading; a new
  song request clears them.
- `?l=` scenario numbers are the scenarios' internal ids, not the #1-10
  shown on screen. Kept that way on purpose: every posted link came from
  the link builder, which writes internal ids, so changing it would
  break those links. Build links with the builder, not by hand.
- A new My Mix opened from Match the Mix or What Changed? starts on
  Card Game, not the other challenge's song.
- Phone assignment bar reads "Step 1 of 3: Learn".
- EQ Wizard's close button says "✕ Quit level" and asks first once an
  answer has been given.
- EQ Wizard and Turn In are lazy-loaded (main bundle ~466 kB), then
  prefetched when the browser is idle after page load so the tabs open
  at once.
- Learn TRY IT (Dec 2026 feedback): a step counts once its control has
  moved since the step opened, even if put back (LOW CUT on/off, pan
  back to C). Step 1 needs PEAK on, then GAIN down until it goes out.
  Faders reset on double tap. Step
  10's NEXT sits above the console. The last step offers GO TO
  CHALLENGES and GO TO CONSOLE. Test noise is ~-27 dBFS RMS in the channel, level with
  the drums.
- Digital EQ graph draws at screen size and pixel density (sharp), and
  its spectrum uses 1024 bins (it was reading 256 as 1024, drawing
  everything two octaves low with nothing above ~6 kHz).
- Signal flow chart uses Learn's order and words (INPUT, GAIN, LOW CUT,
  COMP, EQ, AUX SEND, MUTE, PAN, FADER, FX SEND, MAIN MIX), shows the
  channel's live settings, outlines in amber what could silence it,
  and wraps instead of scrolling sideways.

## Wanted, not done yet
- Test hold-to-grab knobs on a real touch device (Chromebook/tablet).
- Console button touch sizes are untouched; revisit after that test.

## Working style
Start from the teaching goal, then shape features around it. Suggest
ideas and angles before building. Ask before big changes.
- After each change, commit and push to the working branch, and add
  any new decisions to CLAUDE.md, so nothing is lost if the session is
  cleared. Merging to main still waits for my OK.
