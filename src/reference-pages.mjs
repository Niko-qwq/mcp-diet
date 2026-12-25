import { benchmarks, bySlug } from "./benchmarks.mjs";
import { models } from "../public/tax.js";
import { origin, footer, escapeHTML as h } from "./seo-pages.mjs";

const fmt = (n) => n.toLocaleString("en-US");
const method = `Public schema reference estimates use two illustrative JSON tools per server. We estimate tokens for each compact tool before and after MCP-Diet safe mode, then multiply each average by the assumed tool count and round. Counts model a possible configuration. They are neither version-specific inventories nor customer data. Tokenizers, enabled tools and prompt caching change actual costs.`;
const source = `<a href="https://modelcontextprotocol.io/specification/2025-06-18/server/tools">MCP tools/list schema</a>`;
const application = {
  "@type": "SoftwareApplication",
  name: "MCP-Diet",
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Web",
  url: origin,
};
function page(path, title, description, entities, content) {
  const url = origin + path;
  const graph = { "@context": "https://schema.org", "@graph": entities };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)}</title><meta name="description" content="${h(description)}">
<link rel="canonical" href="${url}"><meta property="og:url" content="${url}">
<meta property="og:type" content="website"><meta property="og:title" content="${h(title)}">
<meta property="og:description" content="${h(description)}"><meta property="og:image" content="${origin}/token-tax.svg">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/reference.css">
<script type="application/ld+json">${JSON.stringify(graph).replaceAll("<", "\\u003c")}</script>
<script type="module" src="/reference.js"></script></head><body>
<header class="topbar"><div class="shell topbar-inner"><a href="/" class="brand"><span class="brand-badge">MD</span>MCP-Diet</a>
<nav class="nav"><a href="/calculator">Calculator</a><a href="/benchmarks/">Benchmarks</a><a href="/#api">x402 API</a></nav></div></header>
<main class="shell reference">${content}</main>${footer}</body></html>`;
}
const ranked = [...benchmarks].sort((a, b) => b.raw - a.raw);
function index() {
  const title = "MCP token usage benchmarks for 24 servers | MCP-Diet";
  const description =
    "Compare estimated input tokens per turn, tool counts and safe-mode savings across 24 MCP servers. Inspect sample schemas and price your stack.";
  return page(
    "/benchmarks/",
    title,
    description,
    [
      {
        "@type": "Dataset",
        name: title,
        description,
        url: origin + "/benchmarks/",
      },
    ],
    `
 <p class="eyebrow">Reference library / 24 servers</p><h1>MCP token usage benchmarks</h1>
 <p class="lead">Compare the context cost of sending a full tool list on each turn. Select a server to inspect the calculation and try its sample JSON.</p>
 <div class="actions"><a class="btn-primary" href="/calculator">Calculate team costs →</a><a href="#method">How we estimate</a></div>
 <div class="table-wrap panel-box"><table class="data-table">
 <thead><tr><th>Server</th><th>Tools</th><th>Tokens / turn</th><th>Safe trim</th><th>Saved</th></tr></thead>
 <tbody>${ranked
   .map(
     (
       p,
     ) => `<tr><th scope="row"><a href="${p.path}">${h(p.name)}</a></th><td>${p.typicalToolCount}</td>
 <td><div class="usage"><span style="width:${(100 * p.raw) / ranked[0].raw}%"></span></div>${fmt(p.raw)}</td><td>${fmt(p.trim)}</td><td class="green">${fmt(p.raw - p.trim)}</td></tr>`,
   )
   .join("")}</tbody></table></div>
 <h2 id="method">How we estimate MCP token tax</h2><p>${method} See the ${source}.</p>`,
  );
}
function detail(p) {
  const {
    name,
    path,
    raw,
    trim,
    typicalToolCount: count,
    slug,
    sampleTools,
  } = p;
  const title = `${name} MCP server token usage & context cost | MCP-Diet`;
  const description = `Estimate ${raw} input tokens per turn for ${count} ${name} MCP tools. Compare safe trim with the original JSON, try a sample audit and get x402 curl commands.`;
  const faq = [
    [
      `How much context does ${name} MCP use?`,
      `At ${count} tools, this scenario adds about ${fmt(raw)} tokens per turn. At $3 per million uncached input tokens, 100,000 turns cost $${(raw * 0.3).toFixed(2)} before trimming and $${(trim * 0.3).toFixed(2)} after.`,
    ],
    [
      `How can I reduce ${name} MCP tool bloat?`,
      `${p.dietTips[0]}. Review long parameter descriptions, repeated enums and redundant examples. Safe mode leaves enum values intact. Check tool selection and schema dialect before deploying changes.`,
    ],
  ];
  const dataset = {
    "@type": "Dataset",
    name: title,
    description,
    url: origin + path,
    citation: p.reference,
    measurementTechnique: method,
    variableMeasured: [
      ["Assumed tools", count],
      ["Tokens per turn", raw],
      ["Safe-mode tokens per turn", trim],
    ].map(([name, value]) => ({ "@type": "PropertyValue", name, value })),
  };
  const questions = {
    "@type": "FAQPage",
    mainEntity: faq.map(([name, text]) => ({
      "@type": "Question",
      name,
      acceptedAnswer: { "@type": "Answer", text },
    })),
  };
  const curl = (route) =>
    `curl -i ${origin}/v1/${route} -H 'Content-Type: application/json' --data '${JSON.stringify({ mode: "safe", payload: sampleTools })}'`;
  return page(
    path,
    title,
    description,
    [dataset, application, questions],
    `
 <p class="eyebrow"><a href="/benchmarks/">Benchmarks</a> / ${h(p.category)}</p>
 <h1>${h(name)} MCP server token usage</h1>
 <p class="lead">Public schema reference estimate · ${count} assumed tools · one uncached turn</p>
 <div class="facts">${[
   ["Original tokens", raw],
   ["After safe trim", trim],
   ["Tokens saved", raw - trim],
 ]
   .map(
     ([label, n]) =>
       `<div class="panel-box">${label}<strong>${fmt(n)}</strong></div>`,
   )
   .join("")}</div>
 <div class="actions"><a class="btn-primary" href="/calculator?servers=${slug}">Calculate team costs →</a><a href="/?sample=${slug}#analyzer">Live Try with ${h(name)} JSON</a></div>
 <h2>Where the tokens go</h2><p>${h(p.bloatDrivers[0])} can increase the size of a ${h(name)} tool list. The examples below model <code>${h(sampleTools[0].name)}</code> and <code>${h(sampleTools[1].name)}</code>. Safe mode removes matching property titles, schema declarations and introductory boilerplate in these examples.</p>
 <p>The compact JSON array is ${p.bytes} UTF-8 bytes. The two tool definitions total an estimated ${p.beforeTokens} tokens before trimming and ${p.afterTokens} after. Multiply each by ${count} ÷ 2 to project the full list.</p>
 <p>${method} See the ${source} and <a href="${p.reference}">${h(name)} integration reference</a>. Example fields are simplified for comparison.</p>
 <details><summary>Inspect the two example tools</summary><pre>${h(JSON.stringify(sampleTools, null, 2))}</pre></details>
 <h2>Audit or trim via x402</h2><p>Run either command to inspect the HTTP 402 challenge for free. To pay, use an x402 client with USDC on Base or Solana. Check <a href="/.well-known/x402">discovery</a> for current terms.</p>
 ${["audit", "diet"].map((route) => `<div class="snippet-bar"><code>POST /v1/${route}</code><button class="btn-mini" data-copy="${route}">Copy curl</button></div><pre id="${route}">${h(curl(route))}</pre>`).join("")}
 <h2>Frequently asked questions</h2>${faq.map(([q, a]) => `<h3>${h(q)}</h3><p>${h(a)}</p>`).join("")}
 <h2>Related benchmarks</h2><div class="actions">${p.related.map((s) => `<a href="${bySlug.get(s).path}">${h(bySlug.get(s).name)} MCP</a>`).join("")}</div>`,
  );
}
function calculator() {
  const title = "MCP Token Tax Calculator | Monthly and annual context cost";
  const description =
    "Price the input tokens of 24 MCP servers with Claude, GPT-5, o3 or Gemini. Compare monthly and yearly team costs before and after safe schema trimming.";
  return page(
    "/calculator",
    title,
    description,
    [{ ...application, name: title, url: origin + "/calculator", description }],
    `
 <p class="eyebrow">Context budget / USD</p><h1>MCP Token Tax Calculator</h1>
 <p class="lead">Estimate what your team spends on tool definitions when clients send them on every turn. <a href="#method">Assumptions</a></p>
 <noscript>Enable JavaScript for custom totals or <a href="/benchmarks/">read the server estimates</a>.</noscript>
 <div class="workspace"><section>
 <a id="mobile-total" href="#results"></a>
 <div class="controls"><label>Model · USD / 1M input<select id="model">${models.map(([id, name, price]) => `<option value="${id}">${name} · $${price}</option>`).join("")}</select></label>
 <label>Turns / day / user<input id="turns" type="number" min="1" max="10000" value="100"></label>
 <label>Team size<input id="team" type="number" min="1" max="10000" value="1"></label></div>
 <div class="pick"><h2>Servers <small id="selected"></small></h2><button class="btn-mini" id="all">Select all</button><button class="btn-mini" id="none">Clear</button></div>
 <div class="choices">${ranked.map((p) => `<label><input type="checkbox" value="${p.slug}" data-raw="${p.raw}" data-trim="${p.trim}"><span>${h(p.name)}</span><small title="Estimated tokens per turn">${fmt(p.raw)}</small></label>`).join("")}</div>
 </section>
 <aside class="panel-box report"><div aria-live="polite" id="results"></div>
 <div class="actions"><a class="btn-primary" id="audit-link" href="/#analyzer">Live Try · Audit &amp; Trim →</a><button class="btn-ghost" id="share">Copy link</button></div>
 <small>Live Try loads two sample tools per selection. Replace them with your own tools/list for a closer estimate.</small></aside></div>
 <h2 id="method">How we estimate context cost</h2><p>${method} <a href="/benchmarks/">Inspect all 24 benchmarks</a>.</p>
 <p>Tokens per turn × turns per person per day × team size × 30 or 365 days × input price ÷ 1,000,000. Reference rates exclude cached input, output, tool responses and discounts. Gemini assumes up to 200k input tokens per request. Model availability and rates can change.</p>
 <p>Rate references · <a href="https://www.anthropic.com/news/claude-4">Claude 4</a> · <a href="https://platform.openai.com/docs/models/gpt-5">GPT-5</a> · <a href="https://platform.openai.com/docs/models/o3">o3</a> · <a href="https://cloud.google.com/model-garden/pricing">Gemini</a></p>`,
  );
}
export const pages = new Map([
  ["/calculator", calculator()],
  ["/benchmarks/", index()],
  ...benchmarks.map((p) => [p.path, detail(p)]),
]);
export function llms(full) {
  return `# MCP-Diet
> Estimate MCP context cost, scan tool schemas and reduce MCP tool bloat.

- [Live JSON audit and trim](${origin}/)
- [MCP Token Tax Calculator](${origin}/calculator)
- [Benchmarks](${origin}/benchmarks/)
- [x402 discovery](${origin}/.well-known/x402)
- [OpenAPI](${origin}/openapi.json)
- [Full guide](${origin}/llms-full.txt)

POST /v1/audit and POST /v1/diet require USDC via x402 (Base or Solana). An unsigned request returns HTTP 402. Never send secrets.
${method}

## Reference estimates
${ranked.map((p) => `- [${p.name}](${origin}${p.path}): ${p.typicalToolCount} tools, ${p.raw} → ${p.trim} tokens/turn${full ? `. ${p.bloatDrivers[0]}. ${p.dietTips[0]}. Reference: ${p.reference}. Sample JSON: ${JSON.stringify(p.sampleTools)}` : ""}`).join("\n")}
${
  full
    ? `
## API
Use Content-Type: application/json with {"payload":{"tools":[...]},"mode":"safe"} (1 MiB maximum). Audit returns token counts and findings. Diet returns the audit and trimmedTools in diet. Review results before deployment. Inspect PAYMENT-REQUIRED for v2 or the response body for v1. Pay only with explicit authorization.
## Calculator
Example: ${origin}/calculator?servers=github,playwright&model=claude-sonnet&turns=100&team=1
Multiply uncached input tokens per turn by daily turns per user, team size, days (30 or 365) and USD per million / 1000000. Rates: ${models.map(([, name, price]) => name + " $" + price).join(", ")} (Gemini up to 200k input tokens).
`
    : ""
}`;
}
