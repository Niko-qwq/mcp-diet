import { DatabaseSync } from "node:sqlite";

const local = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export function directLocal({ socket, headers }) {
  // Public HTTPS also arrives over loopback. Reject proxy traffic even when
  // the apparent original client is local. Require a literal loopback Host.
  return (
    local.has(socket.remoteAddress) &&
    /^(127\.0\.0\.1|\[::1\])(:\d+)?$/.test(headers.host ?? "") &&
    !Object.keys(headers).some((k) =>
      /^(forwarded|via|x-forwarded.*|x-real-ip|cf-connecting-ip|origin)$/i.test(
        k,
      ),
    )
  );
}

const automated =
  /bot|crawl|spider|slurp|preview|unfurl|facebookexternalhit|facebot|gpt-user|chatgpt|claude-user|perplexity|googleother|google-inspectiontool|lighthouse|headless|pay[-_ ]?api|payai|x402|uptime|pingdom|monitor|probe|healthcheck|statuscake|curl|wget|httpclient|python|axios|node|undici|go-http|postman|okhttp|libwww|scrapy|httpx|checkly|bytespider|yandex|bingpreview|trafilatura|validator/i;
export function isVisitor(headers) {
  const ua = headers["user-agent"];
  return Boolean(
    ua &&
    !automated.test(ua) &&
    !/prefetch|prerender/i.test(
      [headers.purpose, headers["sec-purpose"]].join(" "),
    ),
  );
}

const fields = ["pageViews", "calculatorUses", "benchmarkViews", "liveTries"];
const day = 86400;
export function traffic(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS counters (
   second INTEGER PRIMARY KEY, pageViews INTEGER, calculatorUses INTEGER,
   benchmarkViews INTEGER, liveTries INTEGER
 )`);
  // The sentinel row holds lifetime totals. A single statement updates both.
  const bump =
    db.prepare(`INSERT INTO counters VALUES (:time,:page,:calc,:bench,:trial),(-1,:page,:calc,:bench,:trial)
 ON CONFLICT(second) DO UPDATE SET ${fields.map((f) => f + "=" + f + "+excluded." + f).join(",")}`);
  const prune = db.prepare(
    "DELETE FROM counters WHERE second>=0 AND second<=?",
  );
  const sums = fields
    .map((f) => "COALESCE(SUM(" + f + "),0) AS " + f)
    .join(",");
  const windowTotals = db.prepare(
    "SELECT " + sums + " FROM counters WHERE second>? AND second>=0",
  );
  const lifetime = db.prepare(
    "SELECT " + sums + " FROM counters WHERE second=-1",
  );
  let lastPrune = 0;
  return {
    record(event, now = Math.floor(Date.now() / 1000)) {
      try {
        bump.run({
          time: now,
          page: Number(event === "pageViews" || event === "benchmarkViews"),
          calc: Number(event === "calculatorUses"),
          bench: Number(event === "benchmarkViews"),
          trial: Number(event === "liveTries"),
        });
        if (now - lastPrune >= 3600) {
          prune.run(now - 7 * day);
          lastPrune = now;
        }
      } catch {
        console.error("MCP-Diet traffic counter unavailable");
      }
    },
    snapshot(now = Math.floor(Date.now() / 1000)) {
      return {
        "24h": { ...windowTotals.get(now - day) },
        "7d": { ...windowTotals.get(now - 7 * day) },
        total: { ...lifetime.get() },
      };
    },
    close: () => db.close(),
  };
}
