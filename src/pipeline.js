// The pipeline, shared by the CLI and the web server so they cannot drift.

import { extractSyllabus } from "./extract.js";
import { buildSchedule, diffSchedules, DEFAULT_PREFS } from "./schedule.js";
import { toICS, deadlinesToICS } from "./ics.js";
import { loadPlan, savePlan } from "./store.js";
import { hasKey } from "./llm.js";

export const STAGES = [
  { id: "read", label: "Read the syllabi" },
  { id: "collect", label: "Collect deadlines" },
  { id: "plan", label: "Plan study blocks" },
  { id: "compare", label: "Compare with last plan" },
  { id: "export", label: "Build the calendar file" },
];

export async function runPipeline(inputs, onEvent = () => {}, options = {}) {
  const prefs = { ...DEFAULT_PREFS, ...(options.prefs || {}) };
  const planId = options.planId || "default";

  onEvent("mode", { usingModel: hasKey() });

  // 1. Each syllabus is read separately: one bad file should not sink the rest.
  onEvent("stage", { id: "read", status: "running", note: `${inputs.length} file(s)` });
  const courses = [];
  const failures = [];
  for (const input of inputs) {
    try {
      courses.push(await extractSyllabus(input));
    } catch (err) {
      failures.push({ name: input.name || "syllabus", message: err.message.split("\n")[0].slice(0, 100) });
    }
  }
  if (!courses.length) {
    throw new Error(failures[0]?.message || "No syllabus could be read.");
  }
  onEvent("stage", {
    id: "read",
    status: "done",
    note: `${courses.length} course(s)`,
    detail: failures.length ? `${failures.length} file(s) could not be read` : null,
  });
  onEvent("courses", { courses, failures });

  // 2. Flatten deliverables.
  onEvent("stage", { id: "collect", status: "running" });
  const today = new Date().toISOString().slice(0, 10);
  const totalItems = courses.reduce((n, c) => n + c.items.length, 0);
  const upcoming = courses.reduce((n, c) => n + c.items.filter((i) => i.due >= today).length, 0);
  onEvent("stage", {
    id: "collect",
    status: "done",
    note: `${upcoming} upcoming`,
    detail: totalItems > upcoming ? `${totalItems - upcoming} already past` : null,
  });

  // 3. Deterministic scheduling.
  onEvent("stage", { id: "plan", status: "running" });
  const schedule = buildSchedule(courses, prefs, today);
  const hours = Math.round((schedule.blocks.reduce((n, b) => n + b.minutes, 0) / 60) * 10) / 10;
  onEvent("stage", {
    id: "plan",
    status: "done",
    note: `${schedule.blocks.length} blocks, ${hours} h`,
    detail: schedule.shortfalls.length ? `${schedule.shortfalls.length} item(s) short on time` : null,
  });

  // 4. What moved since last time. This is the reschedule feature.
  onEvent("stage", { id: "compare", status: "running" });
  const previous = await loadPlan(planId);
  const diff = diffSchedules(previous?.schedule, schedule);
  onEvent("stage", {
    id: "compare",
    status: "done",
    note: diff.isFirst ? "first plan" : `${diff.moved.length} moved`,
    detail: !diff.isFirst && (diff.added || diff.removed)
      ? `${diff.added} new, ${diff.removed} finished or removed`
      : null,
  });

  // 5. Calendar export.
  onEvent("stage", { id: "export", status: "running" });
  const ics = toICS(schedule.blocks, { calendarName: "Study Plan" });
  const deadlineIcs = deadlinesToICS(courses, { calendarName: "Course Deadlines" });
  onEvent("stage", { id: "export", status: "done", note: `${schedule.blocks.length} events` });

  await savePlan(planId, { savedAt: new Date().toISOString(), courses, schedule });

  return { courses, failures, schedule, diff, ics, deadlineIcs, hours, prefs };
}
