# Workout Studio

A mobile-first workout app for kettlebell, mobility and knee-friendly sessions. It installs to the iPhone Home Screen, needs no sign-in, and works offline.

- 11 ready-to-run starter routines, 68 exercise cards, 21 sources (the v19 catalog snapshot)
- One-handed player: timed, rep and EMOM sets, Previous/Next, full-routine jump, form cues, demos
- Routine editor with reorder (drag or buttons), duplicate, delete with undo, live estimates
- JSON import/export and shareable links (`?routine=starter-kettlebell-emom`, `?plan=…`)

## Install on iPhone
1. Open the site in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open it from the new icon. It runs full-screen and works offline.

## Develop
```sh
python3 -m http.server 8000   # then open http://localhost:8000
npm test                      # unit tests (Node 20+)
```
There is no build step. When you change shipped files, bump `VERSION` in `sw.js` so installed copies update.

See `docs/NOTES.md` for design decisions and behaviour details.
