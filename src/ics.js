// STAGE 3: export to .ics, the calendar interchange format (RFC 5545).
//
// Deliberately NOT a Google Calendar OAuth integration. OAuth would mean Google
// app verification before anyone except the developer could use this, and would
// lock the tool to one calendar provider. A .ics file imports into Google
// Calendar, Apple Calendar, and Outlook alike, and works the day it ships.

const CRLF = "\r\n";

/** Escape per RFC 5545: commas, semicolons, backslashes, and newlines. */
function esc(text) {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/** Lines over 75 octets must be folded, or strict parsers reject the file. */
function fold(line) {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(" " + rest.slice(0, 74));
    rest = rest.slice(74);
  }
  if (rest) parts.push(" " + rest);
  return parts.join(CRLF);
}

const stamp = (iso, hhmm) => `${iso.replace(/-/g, "")}T${hhmm.replace(":", "")}00`;

export function toICS(blocks, { calendarName = "Study Plan", reminderMinutes = 10 } = {}) {
  const now = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Calendar Agent//Study Plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(calendarName)}`,
  ];

  blocks.forEach((b, i) => {
    // Floating local time (no Z, no TZID) so a block lands at 9am wherever the
    // student is. Study time is local by nature; UTC would shift it on travel.
    lines.push(
      "BEGIN:VEVENT",
      `UID:${stamp(b.date, b.start)}-${i}@calendar-agent`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(b.date, b.start)}`,
      `DTEND:${stamp(b.date, b.end)}`,
      fold(`SUMMARY:${esc(`${b.course}: ${b.item}`)}`),
      fold(`DESCRIPTION:${esc(`${Math.round(b.minutes)} min of study. ${b.reason}. Planned by Calendar Agent.`)}`),
      "BEGIN:VALARM",
      `TRIGGER:-PT${reminderMinutes}M`,
      "ACTION:DISPLAY",
      fold(`DESCRIPTION:${esc(`${b.course}: ${b.item}`)}`),
      "END:VALARM",
      "END:VEVENT"
    );
  });

  lines.push("END:VCALENDAR");
  return lines.join(CRLF) + CRLF;
}

/** All-day markers for the deadlines themselves, so due dates show on the calendar too. */
export function deadlinesToICS(courses, { calendarName = "Course Deadlines" } = {}) {
  const now = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Calendar Agent//Deadlines//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${esc(calendarName)}`,
  ];

  let i = 0;
  for (const c of courses) {
    for (const item of c.items) {
      lines.push(
        "BEGIN:VEVENT",
        `UID:due-${item.due.replace(/-/g, "")}-${i++}@calendar-agent`,
        `DTSTAMP:${now}`,
        `DTSTART:${stamp(item.due, item.dueTime || "23:59")}`,
        `DTEND:${stamp(item.due, item.dueTime || "23:59")}`,
        fold(`SUMMARY:${esc(`DUE: ${c.course} ${item.title}`)}`),
        fold(`DESCRIPTION:${esc(`${item.type}${item.weightPercent ? `, worth ${item.weightPercent}% of the grade` : ""}`)}`),
        "END:VEVENT"
      );
    }
  }

  lines.push("END:VCALENDAR");
  return lines.join(CRLF) + CRLF;
}
