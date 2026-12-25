import { catalog } from "./catalog.mjs";
import { benchmarks } from "./benchmarks.mjs";
export const origin = "https://aai.wwxx.uk";
export const escapeHTML = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const items = (list) =>
  list.map((item) => "<li>" + escapeHTML(item) + "</li>").join("");
export const footer = `<footer class="footer"><div class="shell footer-inner"><a href="/">MCP-Diet</a><a href="/calculator">Calculator</a><a href="/benchmarks/">Token benchmarks</a><a href="https://zero.wwxx.uk">ZeroFetch</a><a href="https://zero.wwxx.uk/calmdesk/">CalmDesk</a></div></footer>`;
export function serverPage(profile) {
  const {
    name,
    slug,
    category,
    typicalToolCount,
    estimatedTokens,
    monthlyCostAt3Per1M,
    bloatDrivers,
    dietTips,
    sampleTools,
  } = profile;
  const url = origin + "/servers/" + encodeURIComponent(slug);
  const title =
    name + " MCP token cost, schema size and trimming tips | MCP-Diet";
  const description =
    "Estimate the input cost of " +
    typicalToolCount +
    " " +
    name +
    " MCP tools at " +
    estimatedTokens +
    " tokens per turn. Try sample schemas and review optimization tips.";
  const ld = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: title,
    description,
    url,
    about: {
      "@type": "SoftwareApplication",
      name: "MCP-Diet",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      url: origin,
    },
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHTML(title)}</title><meta name="description" content="${escapeHTML(description)}">
<link rel="canonical" href="${escapeHTML(url)}"><link rel="stylesheet" href="/styles.css">
<script type="application/ld+json">${JSON.stringify(ld).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026")}</script></head>
<body><main><article><header><a href="/">MCP-Diet</a><h1>${escapeHTML(name)} MCP token cost</h1>
<p>Reference benchmark profile · ${escapeHTML(category)}</p></header>
<dl><dt>Typical tool count</dt><dd>${escapeHTML(typicalToolCount)}</dd>
<dt>Estimated input tokens per turn</dt><dd>${escapeHTML(estimatedTokens)}</dd>
<dt>Monthly cost at $3 per million input tokens</dt><dd>$${escapeHTML(Number(monthlyCostAt3Per1M).toFixed(2))}</dd></dl>
<p>This scenario scales the average size of the illustrative tools below to the assumed tool count. It assumes 100,000 uncached turns per month. Actual inventories and tokenizer results vary by version and configuration.</p>
<h2>What adds tokens</h2><ul>${items(bloatDrivers)}</ul><h2>Ways to trim</h2><ul>${items(dietTips)}</ul>
<h2>Example tools</h2><a href="/?sample=${escapeHTML(encodeURIComponent(slug))}">Analyze the ${escapeHTML(name)} sample</a>
<pre><code>${escapeHTML(JSON.stringify(sampleTools, null, 2))}</code></pre></article></main>${footer}</body></html>`;
}
export const sitemap =
  '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  [
    "/",
    "/calculator",
    "/benchmarks/",
    ...benchmarks.map((p) => p.path),
    ...catalog.map((p) => "/servers/" + p.slug),
  ]
    .map((path) => "<url><loc>" + escapeHTML(origin + path) + "</loc></url>")
    .join("") +
  "</urlset>";
export const robots =
  "User-agent: *\nAllow: /\nDisallow: /api/internal-stats\nSitemap: " +
  origin +
  "/sitemap.xml\n";
