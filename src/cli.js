#!/usr/bin/env node
// Terminal version. Pass syllabus files, or run with no arguments for demo data.
//   node src/cli.js syllabus1.pdf syllabus2.txt

import fs from "node:fs/promises";
import path from "node:path";
import { runPipeline, STAGES } from "./pipeline.js";
import { hasKey } from "./llm.js";

async function loadInputs(paths) {
  if (!paths.length) return [{ kind: "text", text: "DEMO 1000", name: "demo" }];

  return Promise.all(paths.map(async (p) => {
    const buf = await fs.readFile(p);
    const name = path.basename(p);
    return path.extname(p).toLowerCase() === ".pdf"
      ? { kind: "pdf", data: buf.toString("base64"), name }
      : { kind: "text", text: buf.toString("utf8"), name };
  }));
}

async function main() {
  if (process.argv.includes("--no-llm")) delete process.env.GEMINI_API_KEY;
  if (!hasKey()) console.log("\n[no GEMINI_API_KEY: using demo syllabus data]");

  const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const inputs = await loadInputs(files);

  const onEvent = (type, data) => {
    if (type !== "stage" || data.status !== "done") return;
    const n = STAGES.findIndex((s) => s.id === data.id) + 1;
    console.log(`[${n}/${STAGES.length}] ${STAGES[n - 1].label}${data.note ? `: ${data.note}` : ""}`);
    if (data.detail) console.log(`      ${data.detail}`);
  };

  console.log("");
  const out = await runPipeline(inputs, onEvent);

  console.log(`\n  ${out.schedule.blocks.length} study blocks, ${out.hours} hours total\n`);

  let currentDate = null;
  for (const b of out.schedule.blocks.slice(0, 25)) {
    if (b.date !== currentDate) {
      currentDate = b.date;
      const label = new Date(`${b.date}T12:00:00`).toDateString();
      console.log(`  ${label}`);
    }
    console.log(`    ${b.start}-${b.end}  ${b.course}: ${b.item}`);
  }
  if (out.schedule.blocks.length > 25) {
    console.log(`    ... and ${out.schedule.blocks.length - 25} more`);
  }

  if (out.schedule.shortfalls.length) {
    console.log(`\n  Not enough time for:`);
    for (const s of out.schedule.shortfalls) {
      console.log(`    ${s.course} ${s.item} (due ${s.due}): ${s.plannedHours}h planned of ${s.neededHours}h needed`);
    }
    console.log(`  Free up more days, raise your daily limit, or start earlier.`);
  }

  if (!out.diff.isFirst && out.diff.moved.length) {
    console.log(`\n  Moved since your last plan:`);
    for (const m of out.diff.moved) console.log(`    ${m.course} ${m.item}: ${m.from} -> ${m.to}`);
  }

  await fs.writeFile("study-plan.ics", out.ics);
  await fs.writeFile("course-deadlines.ics", out.deadlineIcs);
  console.log(`\n  Wrote study-plan.ics and course-deadlines.ics. Import either into any calendar app.\n`);
}

main().catch((err) => {
  console.error("\nError:", err.message);
  process.exit(1);
});
