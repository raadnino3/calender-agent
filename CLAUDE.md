# Calendar Agent

## What this is

A Node CLI + web app that reads course syllabi and produces a study schedule as a .ics file.
Portfolio project for a Biomedical Engineering / pre-med student. Code should be readable and
defensible in an interview, not clever.

## Commands

- `npm run web:demo` — full pipeline on demo data, no API key
- `npm run web` — real version, needs .env
- `npm run check` — verify the Gemini key end to end
- `node --env-file=.env src/cli.js a.pdf b.pdf` — terminal version

Debug with `web:demo` first: it isolates code bugs from API bugs and burns no quota.

## Architecture

- `extract.js` — the ONLY file that calls the model. Syllabus (PDF or text) -> structured course
- `schedule.js` — deterministic backward planner, no model
- `ics.js` — hand-written RFC 5545 output, no dependency
- `store.js` — saves plans so re-runs can diff
- `pipeline.js` — shared by CLI and server
- `llm.js` — model resolution, 429 handling, JSON mode, inline PDF support
- `limits.js` — per-IP and global caps for public deployment

## Rules to keep

**The model reads; code decides.** Extraction needs a model because syllabi are unstructured
prose. Scheduling is arithmetic and stays in plain code. Never move placement logic into a
prompt: it becomes slow, non-reproducible, and impossible to explain in an interview.

**Never fake a schedule that does not fit.** `buildSchedule` returns `shortfalls` when an item
cannot get its estimated hours. The UI shows these ABOVE the block list. Do not cram, do not
silently truncate, do not drop the item.

**Blocks must never overlap a class or each other.** `freeSlots` pads booked study with the
break interval. There are invariant tests for this; if you change placement, re-check that
no block overlaps a class, no two blocks overlap, the daily cap holds, and nothing is scheduled
on or after its due date.

**PDFs go to Gemini inline as base64.** That is why this project has zero dependencies. Do not
add a PDF parsing library.

**.ics, not OAuth.** Google Calendar OAuth would require app verification before anyone but the
developer could use this. Do not replace the .ics export with a provider integration.

## ICS details

RFC 5545 requires CRLF line endings and lines folded at 75 octets — both are handled in `ics.js`
and both are easy to break. Times are floating local (no Z, no TZID) so a block lands at 9am
wherever the student is. Verify changes by parsing the output with a real iCalendar library.

## Deployment

Same shape as the trial agent: Render free tier, `render.yaml` present, key set in the dashboard
and never committed. `limits.js` caps usage before any model call.

## The --env-file shadowing trap

Node's `--env-file` does not override an environment variable that already exists. A stale
OS-level `GEMINI_API_KEY` silently wins over `.env`, and the resulting 401 is indistinguishable
from a bad key. `warnIfShadowed()` in check.js compares the .env value against the active one
and reports the mismatch. Keep it: this cost hours to diagnose once.
