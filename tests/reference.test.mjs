import test from "node:test";
import assert from "node:assert/strict";
import { settings, estimate, models } from "../public/tax.js";
import { directLocal, isVisitor, traffic } from "../src/traffic.mjs";
import { benchmarks } from "../src/benchmarks.mjs";
import { diet } from "../src/diet.mjs";

test("public sample estimates reproduce safe-mode projections", () => {
  assert.equal(new Set(benchmarks.map((p) => p.slug)).size, 24);
  for (const p of benchmarks) {
    const { beforeTokens, afterTokens } = diet(p.sampleTools);
    assert.equal(p.raw, Math.round((beforeTokens * p.typicalToolCount) / 2));
    assert.equal(p.trim, Math.round((afterTokens * p.typicalToolCount) / 2));
    assert.ok(p.trim < p.raw);
  }
});
test("share URLs deduplicate selections and bound inputs; monthly and annual rates use 30 and 365 days", () => {
  const state = settings(
    "?servers=github,playwright,github,nonsense&model=claude-opus&team=10&turns=15",
    benchmarks,
  );
  assert.equal(state.selected.length, 2);
  assert.equal(state.model[2], 15);
  for (const model of models) {
    const { raw, trim, pct, month, year } = estimate({ ...state, model });
    assert.equal(month[0].count, raw * 4500);
    assert.equal(month[1].cost, (trim * 4500 * model[2]) / 1e6);
    assert.equal(year[2].cost, ((raw - trim) * 54750 * model[2]) / 1e6);
    assert.ok(pct > 0 && pct < 100);
  }
  const empty = settings(
    "servers=&turns=99999&model=invalid&team=-9",
    benchmarks,
  );
  assert.equal(empty.turns, 10000);
  assert.equal(empty.team, 1);
  assert.equal(empty.model, models[0]);
  assert.equal(estimate(empty).pct, 0);
});
test("traffic windows are rolling, expire at the boundary and preserve lifetime totals", () => {
  const db = traffic();
  const day = 86400,
    now = 100 * day;
  try {
    db.record("benchmarkViews", now - 7 * day);
    db.record("pageViews", now - day);
    db.record("calculatorUses", now - 1);
    db.record("liveTries", now - 1);
    const stats = db.snapshot(now);
    assert.deepEqual(stats["24h"], {
      pageViews: 0,
      calculatorUses: 1,
      benchmarkViews: 0,
      liveTries: 1,
    });
    assert.equal(stats["7d"].pageViews, 1);
    assert.deepEqual(stats.total, {
      pageViews: 2,
      calculatorUses: 1,
      benchmarkViews: 1,
      liveTries: 1,
    });
  } finally {
    db.close();
  }
});
test("only direct literal loopback clients may read counters", () => {
  for (const [remoteAddress, host, ok] of [
    ["127.0.0.1", "127.0.0.1:18120", true],
    ["::1", "[::1]", true],
    ["::ffff:127.0.0.1", "127.0.0.1", true],
    ["192.0.2.1", "127.0.0.1", false],
    ["::ffff:192.0.2.1", "[::1]", false],
    ["127.0.0.1", "aai.wwxx.uk", false],
  ])
    assert.equal(
      directLocal({ socket: { remoteAddress }, headers: { host } }),
      ok,
    );
  for (const agent of [
    "Googlebot",
    "Bingbot",
    "PayAPI Market/1.0",
    "curl/8",
    "GPTBot",
    "Claude-User",
    "HeadlessChrome",
    undefined,
  ])
    assert.equal(isVisitor({ "user-agent": agent }), false);
});
