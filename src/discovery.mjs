import { asset, baseAsset } from "./x402.mjs";
import { origin } from "./seo-pages.mjs";
const object = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
});
const tools = { type: "array", items: { type: "object" } };
const payload = {
  anyOf: [tools, object({ tools }), object({ result: object({ tools }) })],
};
const inputSchema = {
  anyOf: [
    payload,
    {
      ...object({ payload }),
      properties: { payload, mode: { enum: ["safe", "aggressive"] } },
    },
  ],
};
const audit = object({
  toolCount: { type: "integer" },
  totalTokens: { type: "integer" },
  findings: { type: "array" },
});
export const routes = [
  [
    "/v1/audit",
    "2000",
    "Estimate MCP token costs, rank tools and scan for poisoning",
  ],
  ["/v1/diet", "5000", "Audit and trim MCP tools in safe or aggressive mode"],
].map(([path, amount, description]) => {
  const outputSchema = path.endsWith("diet")
    ? object({
        audit,
        diet: object({ trimmedTools: tools, tokensSaved: { type: "integer" } }),
      })
    : audit;
  const input = {
    type: "http",
    method: "POST",
    bodyType: "json",
    body: { payload: [{ name: "example", inputSchema: { type: "object" } }] },
  };
  const schema = object({
    input: object({
      type: { const: "http" },
      method: { const: "POST" },
      bodyType: { const: "json" },
      body: inputSchema,
    }),
  });
  return {
    path,
    method: "POST",
    amount,
    description,
    inputSchema,
    outputSchema,
    bazaar: { schema, info: { input } },
  };
});
export function discovery(path, pay) {
  const health = pay.health();
  if (path === "/api/health" || path === "/health")
    return { status: health.healthy ? "ok" : "degraded", facilitator: health };
  if (
    !["/.well-known/x402", "/.well-known/x402.json", "/openapi.json"].includes(
      path,
    )
  )
    return;
  function accepts(route, version = 2) {
    return pay.accepts(route, version, origin + route.path);
  }
  const versions = [2, 1].filter((v) => accepts(routes[0], v).length);
  const networks = versions.flatMap((v) =>
    accepts(routes[0], v).map((o) => o.network),
  );
  if (["/.well-known/x402", "/.well-known/x402.json"].includes(path)) {
    return {
      x402Version: 2,
      versions: [...versions].reverse(),
      payTo: pay.payTo,
      asset,
      basePayTo: pay.basePayTo,
      baseAsset,
      decimals: 6,
      networks,
      resources: routes.map(({ bazaar, ...route }) => ({
        ...route,
        type: "http",
        x402Version: 2,
        resource: origin + route.path,
        priceUSD: Number(route.amount) / 1e6,
        accepts: accepts(route),
        extensions: { bazaar },
      })),
    };
  }
  const key = (name) => ({ type: "apiKey", in: "header", name });
  const content = (schema) => ({ "application/json": { schema } });
  const header = { schema: { type: "string" } };
  const paths = {};
  for (const route of routes) {
    paths[route.path] = {
      post: {
        summary: route.description,
        "x-payment": { networks, accepts: accepts(route) },
        security: [{ v2: [] }, { v1: [] }],
        requestBody: { required: true, content: content(inputSchema) },
        responses: {
          200: {
            description: "Paid result",
            content: content(route.outputSchema),
            headers: {
              "PAYMENT-RESPONSE": header,
              "X-PAYMENT-RESPONSE": header,
            },
          },
          402: {
            description: "Payment required or rejected",
            headers: { "PAYMENT-REQUIRED": header },
          },
          400: { description: "Invalid tool payload" },
          413: { description: "Body exceeds 1 MiB" },
          503: { description: "Payment service unavailable" },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    "x-payment": { networks },
    info: { title: "MCP-Diet", version: "1.0.0" },
    servers: [{ url: origin }],
    paths,
    components: {
      securitySchemes: { v1: key("X-PAYMENT"), v2: key("PAYMENT-SIGNATURE") },
    },
  };
}
