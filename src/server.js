#!/usr/bin/env node
// Local/deployed web server. Zero dependencies, node: built-ins only.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exec } from "node:child_process";

import { runPipeline, STAGES } from "./pipeline.js";
import { resolveModel } from "./llm.js";
import { clientIp, checkLimit } from "./limits.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 3100);
let port = PORT;

if (process.argv.includes("--no-llm")) delete process.env.GEMINI_API_KEY;

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const MAX_UPLOAD = 12 * 1024 * 1024; // 12 MB of syllabi is already generous

// Results are held briefly so the browser can download the .ics after the
// stream finishes. Keyed by a random token, expired after 10 minutes.
const downloads = new Map();
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [k, v] of downloads) if (v.at < cutoff) downloads.delete(k);
}, 60 * 1000).unref();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);

  if (url.pathname === "/api/stages") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(STAGES));
  }

  if (url.pathname === "/api/plan" && req.method === "POST") {
    return handlePlan(req, res);
  }

  if (url.pathname === "/api/download") {
    const entry = downloads.get(url.searchParams.get("token"));
    if (!entry) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("That download expired. Run the plan again.");
    }
    const which = url.searchParams.get("kind") === "deadlines" ? "deadlineIcs" : "ics";
    const filename = which === "deadlineIcs" ? "course-deadlines.ics" : "study-plan.ics";
    res.writeHead(200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    });
    return res.end(entry[which]);
  }

  const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.join(PUBLIC_DIR, path.normalize(name).replace(/^(\.\.[/\\])+/, ""));
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "text/plain" });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
});

/**
 * Streams progress as newline-delimited JSON.
 *
 * Not Server-Sent Events here, because syllabi arrive as a POST body and
 * EventSource can only issue GETs. Same streaming effect, one request.
 */
async function handlePlan(req, res) {
  const limited = checkLimit(clientIp(req));
  if (limited) {
    res.writeHead(429, { "Content-Type": "application/x-ndjson" });
    return res.end(JSON.stringify({ event: "failed", data: { message: limited } }) + "\n");
  }

  let body = "";
  let tooBig = false;
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > MAX_UPLOAD) {
      tooBig = true;
      req.destroy();
    }
  });

  await new Promise((resolve) => req.on("end", resolve).on("close", resolve));

  res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" });
  const send = (event, data) => res.write(JSON.stringify({ event, data }) + "\n");

  if (tooBig) {
    send("failed", { message: "Those files are too large. Keep the total under 12 MB." });
    return res.end();
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    send("failed", { message: "Could not read the upload." });
    return res.end();
  }

  const inputs = (payload.inputs || []).slice(0, 8);
  if (!inputs.length) {
    send("failed", { message: "Add at least one syllabus, as a PDF or pasted text." });
    return res.end();
  }

  try {
    const out = await runPipeline(inputs, send, {
      prefs: payload.prefs || {},
      planId: payload.planId || "default",
    });

    const token = Math.random().toString(36).slice(2, 12);
    downloads.set(token, { at: Date.now(), ics: out.ics, deadlineIcs: out.deadlineIcs });

    send("results", {
      courses: out.courses,
      failures: out.failures,
      blocks: out.schedule.blocks,
      shortfalls: out.schedule.shortfalls,
      diff: out.diff,
      hours: out.hours,
      token,
    });
  } catch (err) {
    send("failed", { message: err.message.split("\n")[0].slice(0, 200) });
  }
  res.end();
}

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE") throw err;
  if (port - PORT >= 10) {
    console.log(`\n  Ports ${PORT} through ${port} are all busy.`);
    console.log(`  Close the other server, or run: Get-Process node | Stop-Process -Force\n`);
    process.exit(1);
  }
  console.log(`  Port ${port} is in use, trying ${port + 1}...`);
  port += 1;
  server.listen(port, "0.0.0.0");
});

function start() {
  const address = `http://localhost:${port}`;
  console.log(`\n  Calendar Agent`);
  console.log(`  Running at ${address}`);
  if (!process.env.GEMINI_API_KEY) {
    console.log(`  No GEMINI_API_KEY set, so syllabi will not be read (demo data instead).`);
  } else {
    resolveModel()
      .then((m) => console.log(`  Model: ${m}`))
      .catch((e) => console.log(`  Model check failed: ${e.message}\n  Run "npm run check" for details.`));
  }
  console.log(`  Press Ctrl+C to stop.\n`);

  if (!process.argv.includes("--no-open") && !process.env.RENDER && !process.env.PORT) {
    const cmd =
      process.platform === "win32" ? `start "" "${address}"`
      : process.platform === "darwin" ? `open "${address}"`
      : `xdg-open "${address}"`;
    exec(cmd, () => {});
  }
}

server.listen(port, "0.0.0.0", start);
