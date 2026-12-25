import { createServer } from "node:http";
import { isIP } from "node:net";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  analyze,
  checkDepth,
  Failure,
  MAX_BYTES,
  parseJSON,
} from "./analyzer.mjs";
import { diet } from "./diet.mjs";
import { profileFor, summaries } from "./catalog.mjs";
import { origin, robots, serverPage, sitemap } from "./seo-pages.mjs";
import { pages, llms } from "./reference-pages.mjs";
import { benchmarks, bySlug } from "./benchmarks.mjs";
import { traffic, isVisitor, directLocal } from "./traffic.mjs";
import { payments } from "./x402.mjs";
import { discovery, routes } from "./discovery.mjs";

const samples = Object.fromEntries(
  benchmarks.map((p) => [p.slug, p.sampleTools]),
);
const guides = new Map([
  ["/llms.txt", llms(false)],
  ["/llms-full.txt", llms(true)],
]);

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Failure(413, "Input exceeds 1 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function parseBody(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Failure(400, "Invalid UTF-8");
  }
  const data = parseJSON(text);
  checkDepth(data);
  return data;
}
function requireOrigin(req, allowed) {
  const { origin: source, referer } = req.headers;
  try {
    if (
      (source || referer) &&
      (source === undefined || source === allowed) &&
      (referer === undefined || new URL(referer).origin === allowed)
    )
      return;
  } catch {}
  throw new Failure(403, "Same-origin request required");
}
function limiter(trustProxy) {
  const clients = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, hits] of clients)
      if (hits.at(-1) <= now - 3600000) clients.delete(ip);
  }, 300000);
  sweep.unref();
  function take(req, res) {
    let ip = req.socket.remoteAddress;
    const forwarded = req.headers["x-forwarded-for"]?.split(",").at(-1).trim();
    if (
      trustProxy &&
      ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip) &&
      isIP(forwarded)
    )
      ip = forwarded;
    const now = Date.now();
    const hits = (clients.get(ip) ?? []).filter((t) => t > now - 3600000);
    if (hits.length >= 30) {
      res.setHeader("Retry-After", Math.ceil((hits[0] + 3600000 - now) / 1000));
      throw new Failure(429, "Trial limit is 30 requests per hour");
    }
    if (!hits.length && clients.size >= 50000)
      throw new Failure(503, "Trial capacity reached");
    hits.push(now);
    clients.set(ip, hits);
  }
  return { take, close: () => clearInterval(sweep) };
}
const types = new Map(
  Object.entries({
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    svg: "image/svg+xml",
    png: "image/png",
    ico: "image/x-icon",
    webp: "image/webp",
    woff2: "font/woff2",
    jpg: "image/jpeg",
    webmanifest: "application/manifest+json",
  }),
);
export function createApp({
  siteOrigin = origin,
  trustProxy = false,
  logger = console.log,
  ...paymentOptions
} = {}) {
  const pay = payments(paymentOptions);
  const limit = limiter(trustProxy);
  const db = paymentOptions.database;
  const stats = traffic(
    db && db !== ":memory:" ? db + ".traffic.sqlite" : ":memory:",
  );
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      const started = Date.now();
      let metric = "unknown";
      res.on("finish", () =>
        logger(
          JSON.stringify({
            route: metric,
            status: res.statusCode,
            ms: Date.now() - started,
          }),
        ),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "same-origin");
      function send(status, value, type) {
        res.writeHead(status, {
          "Content-Type": (type ?? "application/json") + "; charset=utf-8",
        });
        res.end(type ? value : JSON.stringify(value));
      }
      try {
        const path = req.url.split("?")[0];
        const read = req.method === "GET" || req.method === "HEAD";
        if (path === "/api/internal-stats") {
          metric = path;
          if (!directLocal(req)) throw new Failure(403, "Forbidden");
          if (!read) throw new Failure(405, "GET required");
          return send(200, stats.snapshot());
        }
        function count(event) {
          if (isVisitor(req.headers)) stats.record(event);
        }
        if (path === "/api/calculator-use") {
          metric = path;
          if (req.method !== "POST") throw new Failure(405, "POST required");
          requireOrigin(req, siteOrigin);
          if (
            req.headers["transfer-encoding"] ||
            Number(req.headers["content-length"] ?? 0) !== 0
          )
            throw new Failure(400, "Empty body required");
          count("calculatorUses");
          res.writeHead(204);
          return res.end();
        }
        if (read) {
          function page(html, benchmark = false) {
            if (req.method === "GET")
              count(benchmark ? "benchmarkViews" : "pageViews");
            return send(200, html, "text/html");
          }
          if (pages.has(path)) {
            metric = path;
            return page(pages.get(path), path.startsWith("/benchmarks/"));
          }
          if (guides.has(path))
            return send(200, guides.get(path), "text/plain");
          if (path === "/api/benchmark-samples") return send(200, samples);
          if (path === "/api/catalog") {
            metric = path;
            return send(200, { servers: summaries });
          }
          const match = path.match(/^\/(api\/catalog|servers)\/([a-z0-9-]+)$/);
          if (match) {
            const profile =
              profileFor(match[2]) ??
              (match[1] === "api/catalog" && bySlug.get(match[2]));
            if (!profile) throw new Failure(404, "Unknown server");
            metric = path;
            if (match[1] === "servers") return page(serverPage(profile), true);
            return send(200, profile);
          }
          if (path === "/robots.txt") return send(200, robots, "text/plain");
          if (path === "/sitemap.xml")
            return send(200, sitemap, "application/xml");
          const doc = discovery(path, pay);
          if (doc) {
            metric = path;
            return send(200, doc);
          }
          const file = path === "/" ? "/index.html" : path;
          const mime = types.get(file.split(".").at(-1));
          if (mime && /^\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file)) {
            metric = "static";
            const bytes = await readFile(
              new URL("../public" + file, import.meta.url),
            );
            if (file === "/index.html") return page(bytes);
            return send(200, bytes, mime);
          }
        }
        const trial = path === "/api/try";
        const route = routes.find((r) => r.path === path);
        if (!trial && !route) throw new Failure(404, "Not found");
        metric = path;
        if (req.method !== "POST") throw new Failure(405, "POST required");
        if (trial) {
          requireOrigin(req, siteOrigin);
          limit.take(req, res);
        }
        if (Number(req.headers["content-length"]) > MAX_BYTES)
          throw new Failure(413, "Input exceeds 1 MiB");
        const bytes = await readBody(req);
        if (
          route &&
          req.headers["payment-signature"] === undefined &&
          req.headers["x-payment"] === undefined
        ) {
          return send(402, await pay.authorize(req, res, route, origin + path));
        }
        const body = parseBody(bytes);
        let payload = body?.payload ?? body;
        if (trial && body?.slug !== undefined) {
          const profile = profileFor(body.slug) ?? bySlug.get(body.slug);
          if (!profile) throw new Failure(404, "Unknown server");
          payload = profile.sampleTools;
        }
        // Validate inputs and compute before settlement to avoid charging for a bad request.
        const audit = analyze(payload);
        const result =
          path === "/v1/audit"
            ? audit
            : { audit, diet: diet(payload, body?.mode) };
        if (route) {
          const challenge = await pay.authorize(req, res, route, origin + path);
          if (challenge) return send(402, challenge);
        }
        if (trial) count("liveTries");
        send(200, result);
      } catch (error) {
        req.resume();
        const status =
          error instanceof Failure
            ? error.status
            : error.code === "ENOENT"
              ? 404
              : 500;
        send(status, {
          error:
            error instanceof Failure
              ? error.message
              : status === 404
                ? "Not found"
                : "Internal server error",
        });
      }
    },
  );
  server.on("close", () => {
    stats.close();
    limit.close();
    pay.close();
  });
  server.ready = pay.ready;
  return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {
    HOST = "127.0.0.1",
    PORT = "18120",
    DATABASE = "mcp-diet.sqlite",
    FACILITATOR,
    PAY_TO,
    SITE_ORIGIN,
    TRUST_PROXY,
  } = process.env;
  const server = createApp({
    database: DATABASE,
    facilitator: FACILITATOR,
    payTo: PAY_TO,
    siteOrigin: SITE_ORIGIN,
    trustProxy: TRUST_PROXY === "1",
  });
  server.listen(Number(PORT), HOST);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => server.close());
}
