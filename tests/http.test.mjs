import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server.mjs";
import { origin, serverPage } from "../src/seo-pages.mjs";
import {
  asset,
  network,
  defaultPayTo,
  encode,
  baseNetwork,
} from "../src/x402.mjs";
import { catalog } from "../src/catalog.mjs";

const decode = (value) => JSON.parse(Buffer.from(value, "base64"));
const payload = catalog[0].sampleTools;
const post = (body, headers = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
const close = (server) => new Promise((resolve) => server.close(resolve));
async function fixture(
  t,
  feePayer = defaultPayTo,
  baseVersions = [1, 2],
  basePayTo,
) {
  const calls = [],
    logs = [];
  const mock = createServer(async (req, res) => {
    if (req.url === "/supported")
      return res.end(
        JSON.stringify({
          kinds: [
            ...baseVersions.map((v) => ({
              scheme: "exact",
              x402Version: v,
              network: baseNetwork[v],
            })),
            ...[1, 2].map((v) => ({
              scheme: "exact",
              x402Version: v,
              network: network[v],
              extra: { feePayer },
            })),
          ],
        }),
      );
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    calls.push({ path: req.url, ...body });
    const id =
      body.paymentPayload.payload.authorization?.nonce ??
      Buffer.from(body.paymentPayload.payload.transaction, "base64").toString();
    if (req.url === "/verify")
      return res.end(JSON.stringify({ isValid: id !== "invalid" }));
    if (id === "offline") {
      res.writeHead(500);
      return res.end();
    }
    res.end(
      JSON.stringify({
        success: id !== "failed",
        transaction: id.startsWith("same") ? "same" : id,
        network: body.paymentRequirements.network,
      }),
    );
  });
  const facilitator = await listen(mock);
  const dir = await mkdtemp(join(tmpdir(), "diet-"));
  let server, base;
  async function restart() {
    if (server) await close(server);
    server = createApp({
      facilitator,
      basePayTo,
      database: join(dir, "payments.sqlite"),
      logger: (line) => logs.push(line),
    });
    base = await listen(server);
    await server.ready;
  }
  t.after(async () => {
    await close(server);
    await close(mock);
    await rm(dir, { recursive: true, force: true });
  });
  await restart();
  return {
    database: join(dir, "payments.sqlite"),
    calls,
    logs,
    restart,
    get: (path, opts) => fetch(base + path, opts),
    simulatePeerOnce(address) {
      server.prependOnceListener("request", (req) => {
        Object.defineProperty(req.socket, "remoteAddress", { value: address });
      });
    },
  };
}
test("transaction and receipt hashes expire after 24 hours", async (t) => {
  const { database, get } = await fixture(t);
  const path = "/v1/audit";
  const offers = await challenge(get, path);
  const request = () =>
    get(path, post({ payload }, signature(offers, 2, "expiry")));
  const started = Date.now();
  assert.equal((await request()).status, 200);
  const db = new DatabaseSync(database);
  try {
    const rows = db.prepare("SELECT * FROM spent").all();
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.match(row.id, /^(tx:)?[a-f0-9]{64}$/);
      assert.ok(
        row.expires >= started + 86400000 &&
          row.expires <= Date.now() + 86400000,
      );
    }
    db.exec("UPDATE spent SET expires=0");
    assert.equal((await request()).status, 200);
  } finally {
    db.close();
  }
});
test("chunked inputs are bounded even without payment headers", async (t) => {
  const { get } = await fixture(t);
  async function* chunks() {
    for (let i = 0; i < 17; i++) yield Buffer.alloc(65536, 32);
  }
  const res = await get("/v1/diet", {
    method: "POST",
    body: chunks(),
    duplex: "half",
  });
  assert.equal(res.status, 413);
});
test("catalog, all SSR pages, canonical URLs, trial links, robots, sitemap and static files", async (t) => {
  const { get } = await fixture(t);
  const { servers } = await (await get("/api/catalog")).json();
  assert.equal(new Set(servers.map((s) => s.slug)).size, 30);
  const xml = await (await get("/sitemap.xml")).text();
  assert.equal(xml.match(/<loc>/g).length, 57);
  assert.ok(xml.includes("<loc>" + origin + "/</loc>"));
  assert.ok(
    (await (await get("/robots.txt")).text()).includes(origin + "/sitemap.xml"),
  );
  for (const s of servers) {
    assert.equal(s.sampleTools, undefined);
    const profile = await (await get("/api/catalog/" + s.slug)).json();
    assert.ok(profile.sampleTools.length);
    assert.equal(
      profile.monthlyCostAt3Per1M,
      (profile.estimatedTokens * 3) / 10,
    );
    const path = "/servers/" + s.slug;
    const page = await (await get(path)).text();
    for (const value of [
      "Reference benchmark profile",
      "<title>" + s.name,
      'name="description"',
      'rel="canonical" href="' + origin + path,
      "/?sample=" + s.slug,
      "/styles.css",
      "TechArticle",
      "SoftwareApplication",
    ])
      assert.ok(page.includes(value), value);
    assert.ok(xml.includes("<loc>" + origin + path + "</loc>"));
  }
  assert.equal((await get("/")).status, 200);
  for (const path of [
    "/servers/nope",
    "/api/catalog/nope",
    "/src/server.mjs",
    "/.env",
  ])
    assert.equal((await get(path)).status, 404);
});
test("dynamic HTML and JSON-LD text cannot break out", () => {
  const attack = '</script><img src=x onerror="alert(1)">';
  const page = serverPage({
    ...catalog[0],
    name: attack,
    slug: attack,
    category: attack,
    bloatDrivers: [attack],
    dietTips: [attack],
    sampleTools: [attack],
  });
  assert.ok(!page.includes("<img"));
  assert.ok(page.includes("&lt;img"));
  assert.equal(page.match(/<\/script>/g).length, 1);
  assert.ok(
    JSON.parse(page.match(/ld\+json">(.*?)<\/script>/)[1]).headline.includes(
      attack,
    ),
  );
});
test("strict origin and referer checks, trial quota, input bounds, anonymous metrics", async (t) => {
  const { get, logs } = await fixture(t);
  const trial = (headers, body = { slug: "github" }) =>
    get("/api/try", post(body, headers));
  for (const headers of [
    {},
    { origin: "null" },
    { origin: origin + ".invalid" },
    { origin: "https://evil.example", referer: origin },
    { referer: "invalid" },
  ])
    assert.equal((await trial(headers)).status, 403);
  const first = await (await trial({ referer: origin + "/foo" })).json();
  assert.equal(first.audit.toolCount, 2);
  assert.equal(first.diet.mode, "safe");
  const second = await (
    await trial({ origin }, { payload, mode: "aggressive" })
  ).json();
  assert.equal(second.diet.mode, "aggressive");
  assert.equal(
    (await trial({ origin }, { payload: "x".repeat(1048576) })).status,
    413,
  );
  assert.equal((await trial({ origin }, { payload, mode: "bad" })).status, 400);
  for (let i = 4; i < 30; i++)
    assert.equal(
      (await trial({ origin, "x-forwarded-for": "10.0.0." + i })).status,
      200,
    );
  const limited = await trial({ origin });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  assert.ok(
    logs.every(
      (line) => Object.keys(JSON.parse(line)).join(",") === "route,status,ms",
    ),
  );
});
test("discovery documents list both versions and prices", async (t) => {
  const { get } = await fixture(t);
  const networks = ["eip155:8453", network[2], "base", "solana"];
  const api = await (await get("/openapi.json")).json();
  assert.deepEqual(api["x-payment"].networks, networks);
  for (const path of ["/.well-known/x402", "/.well-known/x402.json"]) {
    const doc = await (await get(path)).json();
    assert.deepEqual(doc.versions, [1, 2]);
    assert.equal(doc.asset, asset);
    assert.equal(doc.payTo, defaultPayTo);
    assert.deepEqual(doc.networks, networks);
    for (const resource of doc.resources) {
      const offers = await challenge(get, resource.path);
      assert.deepEqual(resource.accepts, offers[2].accepts);
      assert.deepEqual(api.paths[resource.path].post["x-payment"], {
        networks,
        accepts: resource.accepts,
      });
    }
    assert.deepEqual(
      doc.resources.map((r) => r.priceUSD),
      [0.002, 0.005],
    );
  }
  assert.deepEqual(Object.keys(api.paths), ["/v1/audit", "/v1/diet"]);
  assert.equal((await (await get("/api/health")).json()).status, "ok");
});
async function challenge(get, path) {
  const res = await get(path, post({ payload }));
  assert.equal(res.status, 402);
  return {
    1: await res.json(),
    2: decode(res.headers.get("payment-required")),
  };
}
function signature(offers, v, id) {
  const offer = offers[v].accepts.find((o) => o.network === network[v]);
  const envelope =
    v === 1
      ? { scheme: offer.scheme, network: offer.network }
      : { accepted: offer, resource: offers[v].resource };
  return {
    [v === 1 ? "X-PAYMENT" : "PAYMENT-SIGNATURE"]: encode({
      ...envelope,
      x402Version: v,
      payload: { transaction: Buffer.from(id).toString("base64") },
    }),
  };
}
function baseSignature(offers, v, edits = {}, accepted = {}) {
  const req = offers[v].accepts[0];
  const envelope =
    v === 1
      ? { scheme: "exact", network: req.network }
      : { accepted: { ...req, ...accepted }, resource: offers[2].resource };
  const authorization = {
    from: "0x" + "ab".repeat(20),
    to: req.payTo,
    value: req.amount ?? req.maxAmountRequired,
    nonce: "0x" + "cd".repeat(32),
    validAfter: "0",
    validBefore: String(Math.floor(Date.now() / 1000) + 240),
    ...edits,
  };
  return {
    [v === 1 ? "X-PAYMENT" : "PAYMENT-SIGNATURE"]: encode({
      ...envelope,
      x402Version: v,
      payload: { signature: "0x" + "ab".repeat(65), authorization },
    }),
  };
}
for (const v of [1, 2])
  for (const [path, price] of [
    ["/v1/diet", "5000"],
    ["/v1/audit", "2000"],
  ]) {
    test(
      "Base v" +
        v +
        " " +
        path +
        " matches the correct offer and prevents concurrent and cross-version replays",
      async (t) => {
        const { get, calls, restart } = await fixture(t);
        const offers = await challenge(get, path);
        assert.deepEqual(
          offers[v].accepts.map((o) => o.network),
          [v === 2 ? "eip155:8453" : "base", network[v]],
        );
        const req = offers[v].accepts[0];
        assert.equal(req.asset, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
        assert.equal(req.payTo, "0x20344bB3202Dee56dF08ae513f31fCdb60107062");
        assert.equal(req.maxTimeoutSeconds, 300);
        assert.equal(v === 2 ? req.amount : req.maxAmountRequired, price);
        assert.deepEqual(req.extra, { name: "USD Coin", version: "2" });
        const pay = (version, changes) =>
          get(path, post({ payload }, baseSignature(offers, version, changes)));
        const responses = await Promise.all([pay(v), pay(v)]);
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 402]);
        const success = responses.find((r) => r.ok);
        assert.equal(
          decode(
            success.headers.get(
              v === 2 ? "payment-response" : "x-payment-response",
            ),
          ).network,
          req.network,
        );
        const result = await success.json();
        assert.equal((result.audit ?? result).toolCount, 2);
        assert.equal(!!result.diet, path.endsWith("diet"));
        assert.deepEqual(
          calls.map((c) => c.path),
          ["/verify", "/settle"],
        );
        for (const call of calls) {
          assert.deepEqual(call.paymentRequirements, req);
          assert.equal(call.x402Version, v);
        }
        await restart();
        assert.equal(
          (
            await pay(3 - v, {
              nonce: "0x" + "CD".repeat(32),
              from: "0x" + "AB".repeat(20),
            })
          ).status,
          402,
        );
        assert.equal(calls.length, 2);
      },
    );
  }
test("Base v2 alone stays operational without Solana fee payer or legacy support", async (t) => {
  const recipient = "0x" + "11".repeat(20);
  const { get } = await fixture(t, "invalid", [2], recipient);
  const path = "/v1/audit",
    offers = await challenge(get, path);
  assert.deepEqual(offers[1].accepts, []);
  assert.equal(offers[2].accepts.length, 1);
  assert.equal(offers[2].accepts[0].payTo, recipient);
  assert.deepEqual(
    (await (await get("/.well-known/x402.json")).json()).networks,
    ["eip155:8453"],
  );
  assert.equal(
    (await get(path, post({ payload }, baseSignature(offers, 2)))).status,
    200,
  );
});
test("unsupported, mismatched and malformed Base offers cannot reach the facilitator", async (t) => {
  const { get, calls } = await fixture(t);
  const path = "/v1/diet",
    offers = await challenge(get, path);
  for (const headers of [
    baseSignature(offers, 1, { value: "2000" }),
    baseSignature(offers, 2, { to: "0x" + "22".repeat(20) }),
    baseSignature(offers, 2, { nonce: "bad" }),
    ...[
      { network: "eip155:1" },
      { network: network[2] },
      { asset },
      { amount: "1" },
      { extra: { name: "USD Coin", version: "3" } },
    ].map((fields) => baseSignature(offers, 2, {}, fields)),
  ])
    assert.equal((await get(path, post({ payload }, headers))).status, 402);
  assert.equal(calls.length, 0);
});
test("Solana remains available without Base", async (t) => {
  const { get } = await fixture(t, defaultPayTo, []);
  const path = "/v1/diet",
    offers = await challenge(get, path);
  assert.deepEqual(
    offers[2].accepts.map((o) => o.network),
    [network[2]],
  );
  assert.equal(
    (await get(path, post({ payload }, signature(offers, 2, "sol")))).status,
    200,
  );
});
for (const v of [1, 2])
  for (const [path, price] of [
    ["/v1/audit", "2000"],
    ["/v1/diet", "5000"],
  ]) {
    test(
      "x402 v" +
        v +
        " " +
        path +
        " verifies and settles once across simultaneous requests and restarts",
      async (t) => {
        const { get, calls, restart } = await fixture(t);
        const offers = await challenge(get, path);
        const req = offers[v].accepts[1];
        assert.equal(offers[v].x402Version, v);
        assert.equal(req.network, network[v]);
        assert.equal(req.extra.feePayer, defaultPayTo);
        assert.equal(req.amount ?? req.maxAmountRequired, price);
        assert.equal(req.asset, asset);
        const paid = () =>
          get(path, post({ payload }, signature(offers, v, "payment")));
        const responses = await Promise.all([paid(), paid()]);
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 402]);
        const success = responses.find((r) => r.ok);
        assert.equal(
          decode(
            success.headers.get(
              v === 2 ? "payment-response" : "x-payment-response",
            ),
          ).transaction,
          "payment",
        );
        const result = await success.json();
        assert.equal((result.audit ?? result).toolCount, 2);
        assert.equal(Boolean(result.diet), path.endsWith("diet"));
        assert.deepEqual(
          calls.map((c) => c.path),
          ["/verify", "/settle"],
        );
        assert.deepEqual(calls[0].paymentRequirements, req);
        await restart();
        assert.equal((await paid()).status, 402);
        assert.equal(calls.length, 2);
      },
    );
  }
test("payment rejection, malformed payloads, ambiguous settlement, duplicate receipt and price binding", async (t) => {
  const { get, calls } = await fixture(t);
  const path = "/v1/diet",
    offers = await challenge(get, path);
  const pay = (id) => get(path, post({ payload }, signature(offers, 2, id)));
  assert.equal(
    (await get(path, post({}, signature(offers, 2, "bad-input")))).status,
    400,
  );
  assert.equal(
    (await get(path, post({ payload }, { "payment-signature": "bad" }))).status,
    402,
  );
  assert.equal(
    (
      await get(
        path,
        post(
          { payload },
          { ...signature(offers, 1, "a"), ...signature(offers, 2, "b") },
        ),
      )
    ).status,
    402,
  );
  assert.equal(
    (
      await get(
        "/v1/audit",
        post({ payload }, signature(offers, 2, "wrong-route")),
      )
    ).status,
    402,
  );
  assert.equal(calls.length, 0);
  for (const [id, status] of [
    ["invalid", 402],
    ["failed", 402],
    ["offline", 503],
    ["offline", 402],
    ["same1", 200],
    ["same2", 402],
  ])
    assert.equal((await pay(id)).status, status);
  assert.equal(calls.filter((c) => c.path === "/settle").length, 4);
});
test("missing or invalid Solana fee payer without Base disables settlement while trial remains available", async (t) => {
  const { get, calls } = await fixture(t, "A".repeat(32), []);
  assert.equal((await get("/v1/audit", post({ payload }))).status, 503);
  assert.equal((await (await get("/api/health")).json()).status, "degraded");
  assert.equal(
    (await get("/api/try", post({ payload }, { origin }))).status,
    200,
  );
  assert.equal(calls.length, 0);
});

test("all benchmark pages expose unique SSR metadata, samples, JSON-LD and crawlable links", async (t) => {
  const { get } = await fixture(t);
  const read = async (path) => {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    return res.text();
  };
  const xml = await read("/sitemap.xml");
  const listing = await read("/benchmarks/");
  const llms = await read("/llms.txt");
  const full = await read("/llms-full.txt");
  const calc = await read("/calculator");
  assert.match(calc, /Token Tax Calculator/);
  assert.match(calc, /Gemini 2.5 Pro/);
  assert.match(await read("/token-tax.svg"), /<svg/);
  assert.equal(JSON.parse(await read("/health")).status, "ok");
  assert.match(await read("/"), /href="\/calculator"/);
  const paths = ["/", "/calculator", "/benchmarks/"];
  const titles = new Set(),
    descriptions = new Set();
  for (const slug of "github playwright notion linear slack postgres stripe supabase figma sentry cloudflare filesystem memory brave-search puppeteer google-drive jira hubspot docker kubernetes aws vercel datadog airtable".split(
    " ",
  )) {
    const path = "/benchmarks/" + slug + "-mcp-server";
    paths.push(path);
    const page = await read(path);
    assert.ok(listing.includes('href="' + path + '"'));
    assert.ok(page.includes('rel="canonical" href="' + origin + path + '"'));
    const title = page.match(/<title>([^<]+)<\/title>/)[1];
    titles.add(title);
    descriptions.add(page.match(/name="description" content="([^"]+)"/)[1]);
    const graph = JSON.parse(
      page.match(/type="application\/ld\+json">([^<]+)<\/script>/)[1],
    )["@graph"];
    assert.deepEqual(
      graph.map((g) => g["@type"]),
      ["Dataset", "SoftwareApplication", "FAQPage"],
    );
    assert.equal(graph[0].url, origin + path);
    assert.equal(graph[2].mainEntity.length, 2);
    for (const word of [
      "curl -i",
      "/v1/audit",
      "/v1/diet",
      "?servers=" + slug,
      "?sample=" + slug,
      "ZeroFetch",
      "CalmDesk",
    ])
      assert.ok(page.includes(word), word);
  }
  assert.equal(titles.size, 24);
  assert.equal(descriptions.size, 24);
  for (const path of paths) {
    assert.ok(xml.includes("<loc>" + origin + path + "</loc>"));
    for (const guide of [llms, full]) assert.ok(guide.includes(origin + path));
  }
  assert.equal((await get("/benchmarks/unknown")).status, 404);
  const samples = JSON.parse(await read("/api/benchmark-samples"));
  assert.equal(Object.keys(samples).length, 24);
  assert.equal(
    (
      await get(
        "/api/try",
        post({ payload: { tools: Object.values(samples).flat() } }, { origin }),
      )
    ).status,
    200,
  );
});

test("internal stats reject proxy access, filter bots and persist only successful actions", async (t) => {
  const { get, restart, logs } = await fixture(t);
  const path = "/api/internal-stats";
  const headers = { "user-agent": "Mozilla/5.0 Safari/605.1.15", origin };
  for (const header of [
    "x-forwarded-for",
    "forwarded",
    "x-forwarded-proto",
    "via",
    "x-real-ip",
    "origin",
  ]) {
    assert.equal(
      (await get(path, { headers: { [header]: "127.0.0.1" } })).status,
      403,
    );
  }
  for (const agent of ["PayAPI Market", "Googlebot", "curl/8"]) {
    const agentHeaders = { ...headers, "user-agent": agent };
    await get("/calculator", { headers: agentHeaders });
    await get("/api/calculator-use", { method: "POST", headers: agentHeaders });
    await get("/api/try", post({ slug: "github" }, agentHeaders));
  }
  await get("/", { headers, method: "HEAD" });
  await get("/", { headers: { ...headers, "sec-purpose": "prefetch" } });
  await get("/calculator?servers=confidential", { headers });
  await get("/benchmarks/", { headers });
  await get("/benchmarks/github-mcp-server", { headers });
  await get("/token-tax.svg", { headers });
  assert.equal(
    (await get("/api/calculator-use", { method: "POST", headers })).status,
    204,
  );
  assert.equal(
    (
      await get("/api/calculator-use", {
        method: "POST",
        headers: { ...headers, origin: "https://example.com" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await get("/api/try", post({ slug: "vercel" }, headers))).status,
    200,
  );
  await get("/api/try", post({ slug: "missing" }, headers));
  await restart();
  const response = await get(path);
  assert.equal(response.status, 200);
  const result = await response.json();
  for (const key of ["24h", "7d", "total"])
    assert.deepEqual(result[key], {
      pageViews: 3,
      benchmarkViews: 2,
      liveTries: 1,
      calculatorUses: 1,
    });
  assert.doesNotMatch(logs.join(""), /Safari|confidential/);
});

test("internal stats HTTP denies a non-loopback socket even with a loopback Host", async (t) => {
  const { get, simulatePeerOnce } = await fixture(t);
  simulatePeerOnce("192.0.2.10");
  const res = await get("/api/internal-stats", {
    headers: { connection: "close" },
  });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "Forbidden" });
});
