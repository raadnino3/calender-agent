// Gemini wrapper. Same hard-won pieces as the trial agent: resolve a live model
// rather than hardcoding a name, honor Google's own retry delay on 429, and
// force JSON output.

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export function hasKey() {
  return Boolean(apiKey());
}


/**
 * The key, cleaned up. A key pasted into .env often arrives wrapped in quotes
 * or with a trailing space or newline, which Google rejects with a confusing
 * auth error rather than "bad key".
 */
export function apiKey() {
  return String(process.env.GEMINI_API_KEY || "").trim().replace(/^["']|["']$/g, "");
}

/** Auth header. Newer key formats are only accepted here, not in the query string. */
function authHeaders(extra = {}) {
  return { "x-goog-api-key": apiKey(), ...extra };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readError(res) {
  const raw = await res.text();
  try {
    return JSON.parse(raw)?.error?.message || raw.slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

/** Google tells you how long to wait on a 429. Guessing is worse. */
function retryDelayMs(bodyText, fallbackMs) {
  try {
    const details = JSON.parse(bodyText)?.error?.details || [];
    const info = details.find((d) => String(d["@type"] || "").includes("RetryInfo"));
    const seconds = parseFloat(String(info?.retryDelay || "").replace("s", ""));
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000) + 500;
  } catch { /* fall through */ }
  return fallbackMs;
}

export function isRateLimit(err) {
  return /quota|rate limit|HTTP 429/i.test(err?.message || "");
}

let candidateCache = null;
const unavailable = new Set();

async function getCandidates() {
  if (candidateCache) return candidateCache;

  const res = await fetch(`${ENDPOINT}?pageSize=200`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Could not list models (HTTP ${res.status}): ${await readError(res)}`);
  const { models = [] } = await res.json();

  const usable = models
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => !/embedding|aqa|tts|audio|live|native|robotics/i.test(n));

  // Prefer flash tiers and "-latest" aliases, which track Google's current model
  // instead of going stale. Avoid preview builds, which get retired fastest.
  const score = (n) =>
    (/flash-lite/.test(n) ? 1 : /flash/.test(n) ? 0 : /gemma/.test(n) ? 3 : /pro/.test(n) ? 4 : 2) +
    (/-latest$/.test(n) ? -0.5 : 0) +
    (/preview|exp|thinking/.test(n) ? 0.5 : 0);

  candidateCache = usable.sort((a, b) => score(a) - score(b));
  if (!candidateCache.length) throw new Error("This API key has no models that support generateContent.");
  return candidateCache;
}

export async function resolveModel() {
  const pinned = process.env.GEMINI_MODEL;
  if (pinned && !unavailable.has(pinned)) return pinned;
  const candidates = await getCandidates();
  const next = candidates.find((m) => !unavailable.has(m));
  if (!next) throw new Error("Every available model returned an error.");
  return next;
}

export async function listModels() {
  return getCandidates();
}

/**
 * Ask for JSON. `parts` may include text and inline PDFs, so a syllabus can be
 * read directly without a PDF-parsing library.
 */
export async function askJSON(systemPrompt, parts, { retries = 3 } = {}) {
  if (!hasKey()) throw new Error("GEMINI_API_KEY is not set");

  const contentParts = (Array.isArray(parts) ? parts : [parts]).map((p) =>
    typeof p === "string"
      ? { text: p }
      : { inline_data: { mime_type: p.mimeType, data: p.data } }
  );

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: contentParts }],
    generationConfig: { temperature: 0, responseMimeType: "application/json" },
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    const model = await resolveModel();
    const res = await fetch(`${ENDPOINT}/${model}:generateContent`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    });

    if (res.status === 404) {
      unavailable.add(model);
      const detail = await readError(res);
      if (attempt === retries) throw new Error(`No usable model. Last was "${model}": ${detail}`);
      continue;
    }

    if (res.status === 429) {
      const raw = await res.text();
      if (attempt === retries) {
        throw new Error("Free-tier rate limit (HTTP 429). Quota resets shortly; try again in a minute.");
      }
      await sleep(retryDelayMs(raw, 20000 * (attempt + 1)));
      continue;
    }

    if (res.status >= 500) {
      if (attempt === retries) throw new Error(`Gemini unavailable: HTTP ${res.status}`);
      await sleep(2000 * Math.pow(2, attempt));
      continue;
    }

    if (!res.ok) throw new Error(`HTTP ${res.status} on model "${model}": ${await readError(res)}`);

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    try {
      return JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch {
      throw new Error(`Model did not return valid JSON:\n${text.slice(0, 300)}`);
    }
  }
}
