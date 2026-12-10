# Workout Studio rebuild: working notes

_Session: 2026-12-10. Source: "Workout Studio / Rebuild Prompt" PDF (v19 snapshot, 68 exercises, 21 sources, 11 starters)._

## Decisions (from Alex)
- Hosting: GitHub Pages at `adonesky1/workout-studio` (public repo, static PWA).
- No routines to migrate from v19; starts fresh with the 11 starters.
- Look: warm cream + deep green, automatic dark mode following iOS.
- History: recents + favorites only (no workout log).

## Architecture
- Static site, no build step. ES modules in `js/`, one stylesheet, service worker for offline use.
- `js/catalog-data.js` is generated from `data/catalog.json`, which was extracted from the PDF with character positions (pdfplumber), so spaces at line wraps survive. Do not hand-edit it.
- `js/model.js`: pure data layer (estimates, validation, import/export, share links, dose-origin labels).
- `js/engine.js`: pure, timestamp-based workout state machine. Every action takes `now`, so backgrounding reconciles exactly.
- `js/store.js`: localStorage with an in-memory fallback; injectable for tests.
- `js/svg.js`: allowlist SVG sanitizer, muscle-map generator, two-pose looping demo.
- `js/app.js`: hash router and every screen.

## Behaviour choices worth remembering
- **Next** skips straight to the next work set (the rest is skipped too); an unfinished work set becomes "skipped".
- **Previous**: during work of set *i* it restarts set *i−1*; during rest after set *i* it restarts set *i*. Pause state is always preserved, and the target is reset to full.
- **EMOM**: "Reps done" switches to rest for the remainder of the same interval. If the minute runs out first, the set is marked "window ran out" (partial). Minute five (`EMOM-04` rest 60) is a separate rest, including in round six; the session is exactly 30:00.
- Final rest of every routine is run ("including the final recovery" per the routine guidance); Next ends it.
- Historical starter entries with no `mode` get reps / 10 reps (flagged `legacyDefault`); imports must state `mode`.
- If the app is reopened more than 30 minutes after it was last saved, a running workout is restored paused instead of racing through the sets.
- Opening a demo during a workout pauses it; closing the demo resumes it only if it had been running.
- Movement demos: looping animations only for WS-001, WS-003 (also used for WS-019 and EMOM-02, the same goblet squat setup) and WS-004. The HM mobility cards show their static two-pose diagrams.
- Sound uses `navigator.audioSession.type = 'ambient'`, so it mixes with music and follows the silent switch.
- Share links: `?routine=<preset-id>` (with the aliases hip-knee-mobility and hip-knee-strength) and `?plan=<base64url compact JSON>`. Both open the review screen and never start or save anything automatically.

## Testing
- `npm test` runs `node --test tests/*.test.mjs` (30 tests: catalog counts, links, timer transitions, EMOM, skip/previous while paused and across rounds, editor persistence, import/export round trip).
- Browser QA (Playwright) at 320/390/430 widths, light and dark, and at a 24px root font: no horizontal overflow, tap targets at least 44 px, player controls always on screen.

## Known limits
- iOS can't run timers or play sounds while the app is in the background or the phone is locked; the clock catches up when you return.
- Routines live in one browser's storage. On iPhone, the Home Screen app's storage is separate from Safari's, so use export/import to move routines between them.
- YouTube thumbnails and embeds need a network connection; everything else works offline once loaded.

## Design pass 2 (v20.1, 2026-12-10): "more delightful"
- **Type:** Bricolage Grotesque (self-hosted, OFL; `fonts/`) for headings, names and all big numerals, condensed (`font-stretch` 75–92%). The system font stays for body text so iOS Dynamic Type works.
- **Palette:** chalk `#f3ede1`, forest `#1d4a3a`, iron `#1a241f`, brass `#c4912f` (favorites, get-ready), sage `#dfe8dc` (rest). Clay `#a64b2a` is reserved for PT and warning callouts.
- **Signature move:** the player fills the whole screen with the phase: forest for work, sage for rest (with an 8s breathing pulse), brass for get-ready, slate for paused. `theme-color` follows the phase.
- **Home:** a "Today's pick" panel (morning mobility before 11am, then a favorite, then the last-used routine, then Everyday full body). Routine cards have a colored edge by type (strength, conditioning, mobility, custom) and a large minutes readout.
- **Touches:** the last 3 seconds pulse, the get-ready count is a big single digit, a chalk-dust burst when you finish (skipped for reduced motion), a pop when you favorite, a haptic tick on phase changes and primary taps (Safari 18+ switch-input trick; silently does nothing elsewhere).
- **Copy:** dropped all-caps labels and "a · b · c" meta strings in favor of plain sentence-case lists.
