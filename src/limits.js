// Protection for a publicly shared deployment.
//
// The Gemini key is yours and its quota is shared by every visitor. Without a
// limit, one person clicking repeatedly (or a bot) exhausts the daily quota and
// the site is dead for everyone else. These caps are deliberately generous for
// a human trying the tool and tight for anything automated.

const PER_IP_PER_HOUR = Number(process.env.LIMIT_PER_IP_HOUR || 8);
const GLOBAL_PER_DAY = Number(process.env.LIMIT_GLOBAL_DAY || 300);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const ipHits = new Map(); // ip -> [timestamps]
let dayStart = Date.now();
let dayCount = 0;

/** Trust the platform's forwarded header, falling back to the socket address. */
export function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

/**
 * Returns null when the request may proceed, or a message explaining the limit.
 * Checked before any model call, so a blocked request costs no quota.
 */
export function checkLimit(ip) {
  const now = Date.now();

  if (now - dayStart > DAY) {
    dayStart = now;
    dayCount = 0;
  }
  if (dayCount >= GLOBAL_PER_DAY) {
    return "This demo has hit its daily limit. It runs on a free API tier shared by everyone. Try again tomorrow, or run it locally from the source.";
  }

  const hits = (ipHits.get(ip) || []).filter((t) => now - t < HOUR);
  if (hits.length >= PER_IP_PER_HOUR) {
    return `You've run ${PER_IP_PER_HOUR} plans in the past hour, which is this demo's limit. It runs on a free API tier. Try again later, or run it locally.`;
  }

  hits.push(now);
  ipHits.set(ip, hits);
  dayCount++;

  // Keep the map from growing without bound on a long-running server.
  if (ipHits.size > 5000) {
    for (const [key, times] of ipHits) {
      if (!times.some((t) => now - t < HOUR)) ipHits.delete(key);
    }
  }

  return null;
}

export function usage() {
  return { dayCount, globalPerDay: GLOBAL_PER_DAY, perIpPerHour: PER_IP_PER_HOUR };
}
