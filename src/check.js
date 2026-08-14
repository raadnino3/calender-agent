#!/usr/bin/env node
// Diagnostic: checks whether the Gemini key works, and if not, says why.
// Run with: npm run check
//
// Wrapped in a function so a failure can `return` instead of calling
// process.exit(), which trips a libuv assertion on Windows when network
// handles are still closing.

import fs from "node:fs/promises";
import { listModels, resolveModel, askJSON, hasKey, apiKey } from "./llm.js";

/**
 * Node's --env-file does NOT override a variable that already exists in the
 * environment. If a stale key is set at the OS level, editing .env changes
 * nothing and the failure looks exactly like a bad key. Catch that here,
 * because the error message alone gives no hint of it.
 */
async function warnIfShadowed(active) {
  let fileKey = null;
  try {
    const text = await fs.readFile(".env", "utf8");
    const line = text.split(/\r?\n/).find((l) => l.trim().startsWith("GEMINI_API_KEY="));
    if (line) fileKey = line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  } catch {
    return; // no .env here, nothing to compare
  }

  if (fileKey && fileKey !== active) {
    console.log("");
    console.log("  WARNING: the key in .env is NOT the key being used.");
    console.log(`    .env has:  ...${fileKey.slice(-4)}`);
    console.log(`    in use:    ...${active.slice(-4)}`);
    console.log("  GEMINI_API_KEY is set in your system environment, and Node's --env-file");
    console.log("  does not override an existing variable. Clear it, then open a NEW terminal:");
    console.log('    [Environment]::SetEnvironmentVariable("GEMINI_API_KEY", $null, "User")');
  }
}

async function check() {
  const raw = process.env.GEMINI_API_KEY || "";
  const key = apiKey();

  console.log("\n  Gemini key check\n");

  if (!hasKey()) {
    console.log("  No GEMINI_API_KEY found.");
    console.log("  Create a .env file in this folder containing:  GEMINI_API_KEY=your_key\n");
    return 1;
  }

  // Never print the key itself, only enough to compare against AI Studio.
  console.log(`  Key loaded: ${key.slice(0, 4)}...${key.slice(-4)} (${key.length} chars)`);
  console.log(`  Check those last 4 characters against the key in AI Studio.`);
  if (raw !== key) {
    console.log(`  Note: stripped surrounding quotes or whitespace from the .env value.`);
  }
  await warnIfShadowed(key);

  let models;
  try {
    models = await listModels();
  } catch (err) {
    console.log(`\n  Could not list models: ${err.message}`);
    console.log("\n  Most likely causes:");
    console.log("    - the key in use is an old one that was replaced (see the warning above, if any)");
    console.log("    - the key is not an AI Studio key (get one at aistudio.google.com/apikey)");
    console.log("    - the key has API restrictions that exclude the Generative Language API\n");
    return 1;
  }

  console.log(`\n  Models this key can use for generateContent: ${models.length}`);
  models.slice(0, 15).forEach((m) => console.log(`    ${m}`));
  if (!models.length) {
    console.log("    (none)");
    console.log("\n  An empty list means the key is valid but the Generative Language API");
    console.log("  is not enabled on its project, or the key is restricted.\n");
    return 1;
  }

  const chosen = await resolveModel();
  console.log(`\n  Model the agent will use: ${chosen}`);
  if (process.env.GEMINI_MODEL) {
    console.log(`  (pinned by GEMINI_MODEL in .env — remove that line to let the agent`);
    console.log(`   pick automatically and skip retired models)`);
  }

  try {
    const out = await askJSON('Reply with only this JSON: {"ok": true}', "Confirm you are reachable.");
    console.log(`  Test call succeeded: ${JSON.stringify(out)}`);
    console.log("\n  Everything works. Run `npm run web`.\n");
    return 0;
  } catch (err) {
    console.log(`  Test call failed: ${err.message}`);
    console.log("\n  If this mentions a retired model and you have GEMINI_MODEL set in .env,");
    console.log("  remove that line. Without it the agent picks a live model automatically");
    console.log("  and skips any that turn out to be retired.\n");
    return 1;
  }
}

process.exitCode = await check();
