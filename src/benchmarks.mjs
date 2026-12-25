import { profileFor, sample } from "./catalog.mjs";
import { diet } from "./diet.mjs";

// Keep the original catalog and its 30 public URLs stable. These groups
// also define the comparison links shown on the new reference pages.
const groups = [
  ["github", "playwright", "puppeteer", "vercel"],
  ["notion", "linear", "slack", "jira"],
  ["postgres", "supabase", "airtable", "memory"],
  ["stripe", "hubspot", "figma", "google-drive"],
  ["sentry", "datadog", "cloudflare", "brave-search"],
  ["docker", "kubernetes", "aws", "filesystem"],
];
// Related public implementations document operations. Tool counts are
// scenario inputs, independent of the current releases of these projects.
const references = {
  github: "github.com/github/github-mcp-server",
  playwright: "github.com/microsoft/playwright-mcp",
  puppeteer: "github.com/modelcontextprotocol/servers-archived",
  vercel: "vercel.com/docs/agent-resources/vercel-mcp/tools",
  notion: "github.com/makenotion/notion-mcp-server",
  linear: "linear.app/docs/mcp",
  slack: "github.com/korotovsky/slack-mcp-server",
  jira: "github.com/sooperset/mcp-atlassian",
  postgres: "github.com/crystaldba/postgres-mcp",
  supabase: "github.com/supabase/mcp",
  airtable: "github.com/domdomegg/airtable-mcp-server",
  memory: "github.com/modelcontextprotocol/servers#reference-servers",
  stripe: "docs.stripe.com/mcp",
  hubspot:
    "developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-hubspot-mcp-server",
  figma: "developers.figma.com/docs/figma-mcp-server/tools-and-prompts/",
  "google-drive": "github.com/modelcontextprotocol/servers-archived",
  sentry: "github.com/getsentry/sentry-mcp",
  datadog: "docs.datadoghq.com/mcp_server/",
  cloudflare: "github.com/cloudflare/mcp-server-cloudflare",
  "brave-search": "github.com/brave/brave-search-mcp-server",
  docker: "github.com/QuantGeekDev/docker-mcp",
  kubernetes: "github.com/containers/kubernetes-mcp-server",
  aws: "github.com/awslabs/mcp",
  filesystem:
    "github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
};
const vercel = {
  slug: "vercel",
  name: "Vercel",
  category: "Cloud",
  typicalToolCount: 12,
  sampleTools: [
    sample("list_deployments projectId List deployments for a project"),
    sample("get_runtime_logs deploymentId Read runtime logs for a deployment"),
  ],
  bloatDrivers: ["Repeated team identifiers and deployment log filters"],
  dietTips: ["Load log queries only during deployment troubleshooting"],
};
export const benchmarks = groups.flatMap((group) =>
  group.map((slug) => {
    const p = slug === "vercel" ? vercel : profileFor(slug);
    const { beforeTokens, afterTokens } = diet(p.sampleTools, "safe");
    const scale = (n) =>
      Math.round((n * p.typicalToolCount) / p.sampleTools.length);
    const raw = scale(beforeTokens),
      trim = scale(afterTokens);
    return {
      ...p,
      reference: "https://" + references[slug],
      name: slug === "aws" ? "AWS Docs / CLI" : p.name,
      raw,
      trim,
      bytes: Buffer.byteLength(JSON.stringify(p.sampleTools)),
      beforeTokens,
      afterTokens,
      path: "/benchmarks/" + slug + "-mcp-server",
      related: group.filter((other) => other !== slug),
    };
  }),
);
export const bySlug = new Map(benchmarks.map((p) => [p.slug, p]));
