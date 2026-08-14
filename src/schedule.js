// STAGE 2: turn deliverables into study blocks.
//
// This is plain code on purpose. Scheduling is arithmetic over constraints, and
// a model would make it slower, less reliable, and impossible to explain. The
// model reads the syllabus; the scheduler decides. Every block placed here can
// be traced to a rule.

const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export const DEFAULT_PREFS = {
  sessionMinutes: 90,        // one focused block
  breakMinutes: 15,          // gap between blocks on the same day
  maxHoursPerDay: 4,         // ceiling on study time in one day
  dayStart: "09:00",
  dayEnd: "22:00",
  bufferDays: 1,             // finish this long before the deadline
  studyDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"],
};

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const toHHMM = (mins) =>
  `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
const dayCode = (iso) => DAY_CODES[new Date(`${iso}T12:00:00`).getDay()];
const addDays = (iso, n) =>
  new Date(new Date(`${iso}T12:00:00`).getTime() + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) =>
  Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);

/**
 * Build study blocks for every deliverable across every course.
 *
 * Order matters: earliest deadline first, then heaviest weight. Each item is
 * planned BACKWARD from its due date so preparation lands close to when it is
 * needed, and blocks are placed only in free time that is left.
 */
export function buildSchedule(courses, prefs = {}, today = new Date().toISOString().slice(0, 10)) {
  const p = { ...DEFAULT_PREFS, ...prefs };

  const items = courses.flatMap((c) =>
    c.items
      .filter((i) => i.due >= today)
      .map((i) => ({ ...i, course: c.course }))
  );

  // Class meetings are immovable. Build a per-weekday list of busy windows.
  const classBusy = {};
  for (const c of courses) {
    for (const ct of c.classTimes || []) {
      for (const d of ct.days) {
        (classBusy[d] ||= []).push({ start: toMin(ct.start), end: toMin(ct.end) });
      }
    }
  }

  items.sort((a, b) => a.due.localeCompare(b.due) || (b.weightPercent ?? 0) - (a.weightPercent ?? 0));

  const booked = {};   // date -> [{start,end}] already used today
  const blocks = [];
  const shortfalls = [];

  for (const item of items) {
    const target = addDays(item.due, -p.bufferDays);
    let remaining = Math.round(item.estimatedHours * 60);
    const placed = [];

    // Walk backward from the target day to today.
    const span = Math.max(0, daysBetween(today, target));
    for (let offset = 0; offset <= span && remaining > 0; offset++) {
      const date = addDays(target, -offset);
      if (date < today) break;
      if (!p.studyDays.includes(dayCode(date))) continue;

      const slots = freeSlots(date, classBusy, booked, p);
      for (const slot of slots) {
        if (remaining <= 0) break;

        // Fill this window with as many sessions as fit, separated by breaks.
        // Placing only one block per window silently wastes most of a free day.
        let cursor = slot.start;
        while (remaining > 0 && cursor < slot.end) {
          const usedToday = (booked[date] || []).reduce((sum, b) => sum + (b.end - b.start), 0);
          const dayCapacity = p.maxHoursPerDay * 60 - usedToday;
          if (dayCapacity <= 0) break;

          const length = Math.min(p.sessionMinutes, remaining, slot.end - cursor, dayCapacity);
          if (length < 30) break; // a block under half an hour is not worth booking

          const block = {
            date,
            start: toHHMM(cursor),
            end: toHHMM(cursor + length),
            minutes: length,
            course: item.course,
            item: item.title,
            type: item.type,
            due: item.due,
            reason: `${item.type} due ${item.due}`,
          };
          blocks.push(block);
          placed.push(block);
          (booked[date] ||= []).push({ start: cursor, end: cursor + length });
          remaining -= length;
          cursor += length + p.breakMinutes;
        }
      }
    }

    // Never silently cram or drop. If the time does not fit, say so plainly.
    if (remaining > 0) {
      shortfalls.push({
        course: item.course,
        item: item.title,
        due: item.due,
        hoursShort: Math.round((remaining / 60) * 10) / 10,
        plannedHours: Math.round(((item.estimatedHours * 60 - remaining) / 60) * 10) / 10,
        neededHours: item.estimatedHours,
      });
    }
  }

  blocks.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return { blocks, shortfalls, prefs: p, generatedAt: new Date().toISOString() };
}

/** Free windows on a date, after class meetings and already-booked study. */
function freeSlots(date, classBusy, booked, p) {
  const busy = [
    ...(classBusy[dayCode(date)] || []),
    // Pad booked study with the break, so a later item does not butt up against it.
    ...(booked[date] || []).map((b) => ({ start: b.start, end: b.end + p.breakMinutes })),
  ].sort((a, b) => a.start - b.start);

  const slots = [];
  let cursor = toMin(p.dayStart);
  const end = toMin(p.dayEnd);

  for (const b of busy) {
    if (b.start > cursor) slots.push({ start: cursor, end: Math.min(b.start, end) });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < end) slots.push({ start: cursor, end });

  return slots.filter((s) => s.end - s.start >= 30);
}

/**
 * What changed between two schedules.
 *
 * This is the "reorganizes when a date moves" feature. A student needs to see
 * what moved, not just be handed a new calendar.
 */
export function diffSchedules(previous, current) {
  if (!previous?.blocks?.length) return { added: current.blocks.length, removed: 0, moved: [], isFirst: true };

  const key = (b) => `${b.course}|${b.item}`;
  const prevByItem = new Map();
  for (const b of previous.blocks) {
    if (!prevByItem.has(key(b))) prevByItem.set(key(b), []);
    prevByItem.get(key(b)).push(b);
  }

  const moved = [];
  const seen = new Set();

  for (const b of current.blocks) {
    const k = key(b);
    seen.add(k);
    const before = prevByItem.get(k);
    if (!before) continue;
    const firstBefore = before[0].date;
    const firstNow = current.blocks.find((x) => key(x) === k).date;
    if (firstBefore !== firstNow && !moved.some((m) => m.item === b.item)) {
      moved.push({ course: b.course, item: b.item, from: firstBefore, to: firstNow });
    }
  }

  const added = [...new Set(current.blocks.map(key))].filter((k) => !prevByItem.has(k)).length;
  const removed = [...prevByItem.keys()].filter((k) => !seen.has(k)).length;

  return { added, removed, moved, isFirst: false };
}
