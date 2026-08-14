// STAGE 1: syllabus (PDF or pasted text) -> structured course, class times, and deliverables.
//
// This is the step that genuinely needs a model. A syllabus is prose, tables,
// and inconsistent date formats, and no two professors write one the same way.
// Everything downstream is plain code operating on what comes out of here.

import { askJSON, hasKey } from "./llm.js";

const SYSTEM = `You read a college course syllabus and extract its schedule.

Extract ONLY what the syllabus actually states. Never invent a date, a weight, or a deliverable.
If the syllabus gives a weekday pattern rather than dates (e.g. "Problem sets due Fridays"),
expand it across the stated term dates.

For estimatedHours, give a realistic total study time for a typical student. Use the syllabus
if it says (e.g. "expect 6 hours per problem set"). Otherwise estimate from the type and weight:
a final exam is worth far more preparation than a weekly reading.

Return ONLY this JSON:
{
  "course": string,              // short code if given, e.g. "BME 3033"
  "title": string,               // full course name
  "term": { "start": "YYYY-MM-DD"|null, "end": "YYYY-MM-DD"|null },
  "classTimes": [                // recurring meetings, so study time is not booked over them
    { "days": ["MON","WED"], "start": "10:40", "end": "11:30", "kind": "lecture"|"lab"|"discussion" }
  ],
  "items": [
    {
      "title": string,
      "type": "exam"|"quiz"|"project"|"paper"|"problem set"|"lab"|"reading"|"presentation"|"other",
      "due": "YYYY-MM-DD",       // for an exam, the date it is held
      "dueTime": "HH:MM"|null,
      "weightPercent": number|null,
      "estimatedHours": number   // total preparation time, greater than 0
    }
  ],
  "notes": string[]              // policies worth surfacing: late penalties, drop rules, attendance
}`;

export async function extractSyllabus(input) {
  if (!hasKey()) return demoSyllabus(input);

  const parts = [
    input.kind === "pdf"
      ? { mimeType: "application/pdf", data: input.data }
      : `SYLLABUS TEXT:\n\n${String(input.text).slice(0, 60000)}`,
    `Today's date is ${new Date().toISOString().slice(0, 10)}. If the syllabus omits a year, infer it from the term.`,
  ];

  const out = await askJSON(SYSTEM, parts);
  return normalize(out);
}

/** Keep only well-formed items, so the scheduler never sees a bad date. */
function normalize(raw) {
  const items = (raw.items || [])
    .filter((i) => i?.title && /^\d{4}-\d{2}-\d{2}$/.test(i.due || ""))
    .map((i) => ({
      title: String(i.title).slice(0, 120),
      type: i.type || "other",
      due: i.due,
      dueTime: /^\d{2}:\d{2}$/.test(i.dueTime || "") ? i.dueTime : "23:59",
      weightPercent: Number.isFinite(i.weightPercent) ? i.weightPercent : null,
      estimatedHours: clampHours(i.estimatedHours, i.type),
    }))
    .sort((a, b) => a.due.localeCompare(b.due));

  return {
    course: raw.course || raw.title || "Course",
    title: raw.title || raw.course || "Course",
    term: raw.term || { start: null, end: null },
    classTimes: (raw.classTimes || []).filter((c) => c?.days?.length && c.start && c.end),
    items,
    notes: (raw.notes || []).slice(0, 6),
  };
}

// Fallbacks by type, used when the model gives nothing sensible. Study time is
// the one number the scheduler cannot work without.
const DEFAULT_HOURS = {
  exam: 8, quiz: 2, project: 12, paper: 8,
  "problem set": 3, lab: 3, reading: 2, presentation: 4, other: 2,
};

function clampHours(value, type) {
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return Math.min(n, 60);
  return DEFAULT_HOURS[type] ?? 2;
}

/** Lets the whole app be demoed with no API key, same as the trial agent. */
function demoSyllabus(input) {
  const text = input.kind === "pdf" ? "" : String(input.text || "");
  const course = (text.match(/\b([A-Z]{2,4})\s?(\d{3,4})\b/) || [])[0] || "DEMO 1000";
  const today = new Date();
  const day = (n) => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

  return {
    course,
    title: `${course} (demo data, no API key set)`,
    term: { start: day(0), end: day(90) },
    classTimes: [{ days: ["MON", "WED", "FRI"], start: "10:40", end: "11:30", kind: "lecture" }],
    items: [
      { title: "Problem Set 1", type: "problem set", due: day(6), dueTime: "23:59", weightPercent: 5, estimatedHours: 3 },
      { title: "Midterm Exam", type: "exam", due: day(17), dueTime: "10:40", weightPercent: 25, estimatedHours: 10 },
      { title: "Problem Set 2", type: "problem set", due: day(24), dueTime: "23:59", weightPercent: 5, estimatedHours: 3 },
      { title: "Final Project", type: "project", due: day(40), dueTime: "23:59", weightPercent: 30, estimatedHours: 14 },
    ],
    notes: ["Demo data. Set GEMINI_API_KEY to read real syllabi."],
  };
}
