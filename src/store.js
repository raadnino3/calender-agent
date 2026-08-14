// Saves each student's courses and last schedule, so re-running after a date
// change can show what moved instead of silently handing over a new calendar.

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, "..", "plans");

const keyFor = (id) => crypto.createHash("sha1").update(String(id)).digest("hex").slice(0, 16);

export async function loadPlan(id) {
  try {
    return JSON.parse(await fs.readFile(path.join(DIR, `${keyFor(id)}.json`), "utf8"));
  } catch {
    return null;
  }
}

export async function savePlan(id, plan) {
  try {
    await fs.mkdir(DIR, { recursive: true });
    await fs.writeFile(path.join(DIR, `${keyFor(id)}.json`), JSON.stringify(plan, null, 2));
    return true;
  } catch {
    return false; // persistence is a convenience, never block the user on it
  }
}
