# Calendar Agent

Upload your course syllabi. The agent extracts every deadline, books study time around your
classes, and hands you a calendar file you can import anywhere.

**Not a substitute for the official course page.** Study-time estimates are approximations
pulled from your syllabi. Always check dates against Canvas or your professor.

---

## Setup

Node 20.6 or newer. Zero dependencies, so there is nothing to install.

```bash
cp .env.example .env
# add your free Gemini key from https://aistudio.google.com/apikey
npm run web
```

Try it with no key first, which runs on demo data:

```bash
npm run web:demo
```

Terminal version:

```bash
node --env-file=.env src/cli.js syllabus1.pdf syllabus2.pdf
```

---

## How it works

```
syllabus PDFs
   |
[1] extract.js   AI model reads each syllabus -> course, class times, deliverables, hour estimates
   |
[2] pipeline.js  flattens deliverables across all courses
   |
[3] schedule.js  plain code places study blocks backward from each deadline
   |
[4] schedule.js  diffs against your last plan -> what moved
   |
[5] ics.js       writes a .ics calendar file
```

### The two decisions that shape everything

**The model reads; code decides.** A syllabus is prose, tables, and inconsistent date formats,
which is genuinely hard and exactly what an LLM is good at. Scheduling is arithmetic over
constraints, which a model would do slower, less reliably, and unexplainably. So `extract.js`
is the only file that calls the model. Every block `schedule.js` places can be traced to a rule.

**A `.ics` file, not a Google Calendar integration.** OAuth would mean Google app verification
before anyone but the developer could use this, and it would lock the tool to one provider.
A `.ics` imports into Google Calendar, Apple Calendar, and Outlook alike and worked on day one.

### Scheduling rules

- Items are planned in deadline order, ties broken by grade weight
- Each item is planned **backward** from its due date, so preparation lands near when it is needed
- Study never overlaps a class meeting, and never overlaps another study block
- A daily hour cap and your chosen study days are hard limits
- Blocks under 30 minutes are not worth booking and are skipped
- **If the work does not fit, the agent says so.** It reports hours short per item rather than
  cramming or silently dropping the item. A schedule that quietly lies about fitting 30 hours
  into 8 is worse than no schedule.

---

## Re-running when a date changes

Run it again with the updated syllabus. The agent compares against your last plan and reports
what moved:

```
Moved since your last plan:
  BME 3033 Midterm: 2026-09-09 -> 2026-09-16
```

Plans are stored in `plans/` (gitignored).

---

## Settings

Set in the UI, or in `.env` for the CLI:

| Setting | Default | Meaning |
|---|---|---|
| Session length | 90 min | One focused block |
| Max per day | 4 h | Ceiling on study in one day |
| Finish before due | 1 day | Buffer before each deadline |
| Earliest / latest | 09:00 / 22:00 | Daily window |
| Study days | all 7 | Days you are willing to work |

---

## Troubleshooting

**Any Gemini problem:** run `npm run check`. It verifies the key, lists usable models, and makes
a live test call.

**"This model is no longer available"** — leave `GEMINI_MODEL` unset. The agent lists what your
key can use and prefers `-latest` aliases that track Google's current model.

**HTTP 429** — the free tier limits requests per minute. One syllabus is one request, so this is
rarely hit unless you upload many at once. The agent honors Google's suggested retry delay.

**EADDRINUSE** — a previous server is still running. The server steps to the next free port
automatically and prints the address it used.

---

## CV line

> **Calendar Agent** | Node.js, Gemini API, iCalendar
> Built an AI agent that reads course syllabi, extracts every deadline with grade weights and
> study-time estimates, then schedules study blocks backward from each due date around fixed
> class times. Kept extraction in the model and scheduling in deterministic code so every block
> is explainable, and reports time shortfalls rather than producing a schedule that cannot be met.

**"Key loaded" shows a different key than the one in .env** — Node's `--env-file` does NOT
override a variable that is already set in the environment. If `GEMINI_API_KEY` exists at the
OS level, `.env` is ignored entirely and the failure looks identical to a bad key. `npm run check`
now detects and reports this. To clear it on Windows:

```powershell
[Environment]::SetEnvironmentVariable("GEMINI_API_KEY", $null, "User")
Remove-Item Env:\GEMINI_API_KEY -ErrorAction SilentlyContinue
```

Then open a **new** terminal, since environment changes do not reach a running shell.
