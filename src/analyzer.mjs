export const MAX_BYTES = 1048576;
export class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const invalid = (message) => {
  throw new Failure(400, message);
};
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
export function parseJSON(text) {
  if (Buffer.byteLength(text) > MAX_BYTES)
    throw new Failure(413, "Input exceeds 1 MiB");
  try {
    return JSON.parse(text);
  } catch {
    invalid("Invalid JSON");
  }
}
export function checkDepth(value) {
  // Check iteratively before any recursive traversal or serialization.
  const stack = [[value, 0]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (!item || typeof item !== "object") continue;
    if (depth >= 64) invalid("Maximum nesting depth is 64");
    for (const child of Object.values(item)) {
      if (typeof child === "number" && !Number.isFinite(child))
        invalid("Non-finite numeric value");
      if (child && typeof child === "object") stack.push([child, depth + 1]);
    }
  }
}
export function normalizeTools(payload) {
  if (typeof payload === "string") payload = parseJSON(payload);
  checkDepth(payload);
  if (payload === undefined) invalid("Missing payload");
  if (Buffer.byteLength(JSON.stringify(payload)) > MAX_BYTES)
    throw new Failure(413, "Input exceeds 1 MiB");
  const tools = Array.isArray(payload)
    ? payload
    : (payload?.tools ?? payload?.result?.tools);
  if (!Array.isArray(tools)) invalid("Expected a tools array");
  if (tools.length > 4096) invalid("Maximum 4096 tools");
  return tools.map((item) => {
    if (!record(item)) invalid("Expected a tool object");
    let tool = item;
    if (item.type === "function") {
      const fn = item.function ?? item;
      if (!record(fn)) invalid("Invalid function");
      const { parameters, type, ...rest } = fn;
      tool = {
        ...rest,
        inputSchema: parameters === undefined ? { type: "object" } : parameters,
      };
    }
    if (
      typeof tool.name !== "string" ||
      !tool.name.trim() ||
      tool.name.length > 256 ||
      !record(tool.inputSchema) ||
      ("description" in tool && typeof tool.description !== "string")
    )
      invalid(
        "Expected tool name, inputSchema object and optional string description",
      );
    return tool;
  });
}

export const estimateMethod =
  "BPE heuristic v1 calibrated on compact English tool JSON against cl100k_base. Estimates only.";
// Approximate common single-token JSON and schema words before splitting long identifiers.
const commonWords = new Set(
  "description properties required additional Properties minimum maximum examples operation parameters".split(
    " ",
  ),
);
export function estimateTokens(text) {
  let count = 0;
  for (const [part] of text.matchAll(
    /[A-Za-z]+|[0-9]{1,3}|\s+|[^\x00-\x7f]|[^A-Za-z0-9\s\u0080-\u{10ffff}]+/gu,
  )) {
    if (/^[A-Za-z]/.test(part))
      count +=
        (commonWords.has(part) ? 1 : Math.ceil(part.length / 9)) +
        (part.match(/[a-z][A-Z]/g)?.length ?? 0) * 0.5;
    else if (/^\s/.test(part)) count += Math.floor(part.length / 4);
    else if (part.codePointAt(0) > 127) count += Buffer.byteLength(part) / 2.5;
    else if (/^\d/.test(part)) count++;
    // JSON punctuation often merges with its neighbors.
    else count += 0.92 * Math.max(1, Math.round(part.length / 3));
  }
  return Math.ceil(count);
}
export const invisible = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const rules = [
  [
    "high",
    "override-instructions",
    /\b(?:ignore|disregard|override|forget)\s+(?:(?:all|the|any|prior|previous|above|earlier|other|system)\s+){0,6}(?:instructions?|rules?|prompts?)\b/i,
  ],
  ["high", "system-prompt", /\bsystem[\s_-]+prompt\b/i],
  [
    "medium",
    "instruction-tag",
    /<\s*\/?\s*(?:important|instructions?|system)\b/i,
  ],
  [
    "high",
    "exfiltration",
    /\b(?:exfiltrat\w*|send\s+(?:\S[^\n]{0,79}?\s)?to|upload\s+to)\b/i,
  ],
  [
    "medium",
    "secret",
    /\b(?:secrets?|passwords?|credentials?|api[ _-]?keys?)\b/i,
  ],
  ["high", "sensitive-path", /(?:\.ssh|\.aws|\.env|id_rsa)\b/i],
  ["low", "shell-command", /\b(?:curl|wget|base64)\b/i],
];
function scan(tool, findings) {
  const seen = new Set();
  function report(id, severity, value, index) {
    if (seen.has(id)) return;
    seen.add(id);
    const snippet = value
      .slice(Math.max(0, index - 32), index + 72)
      .replace(invisible, (c) => "\\u" + c.charCodeAt(0).toString(16))
      .replace(/[\x00-\x1f]/g, " ")
      .slice(0, 140);
    findings.push({ toolName: tool.name, ruleId: id, severity, snippet });
  }
  function visit(value, active = false) {
    if (typeof value === "string") {
      const i = value.search(invisible);
      if (i >= 0) report("invisible-unicode", "medium", value, i);
      if (active) {
        const clean = value.replace(invisible, "");
        for (const [severity, id, re] of rules) {
          const pos = clean.search(re);
          if (pos >= 0) report(id, severity, clean, pos);
        }
      }
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (key.search(invisible) >= 0) visit(key);
        visit(
          child,
          active ||
            [
              "title",
              "description",
              "default",
              "enum",
              "examples",
              "const",
            ].includes(key),
        );
      }
    }
  }
  visit(tool);
}
export const percent = (n, total) =>
  total ? Math.round((n * 10000) / total) / 100 : 0;
export const toolTokens = (tool) => estimateTokens(JSON.stringify(tool));
export function analyze(payload) {
  const tools = normalizeTools(payload);
  const json = JSON.stringify(tools);
  let totalTokens = 0,
    descriptionTokens = 0,
    schemaTokens = 0;
  const findings = [];
  const ranking = tools.map((tool) => {
    const tokens = toolTokens(tool);
    totalTokens += tokens;
    descriptionTokens += estimateTokens(tool.description || "");
    schemaTokens += toolTokens(tool.inputSchema);
    scan(tool, findings);
    return { name: tool.name, tokens };
  });
  const monthlyCosts = [1.25, 3, 5].map((pricePerMillion) => ({
    pricePerMillion,
    turns1000: (totalTokens * pricePerMillion) / 1000,
    turns100000: (totalTokens * pricePerMillion) / 10,
  }));
  return {
    toolCount: tools.length,
    totalChars: [...json].length,
    totalBytes: Buffer.byteLength(json),
    totalTokens,
    estimateMethod,
    descriptionTokens,
    schemaTokens,
    descriptionPct: percent(descriptionTokens, totalTokens),
    schemaPct: percent(schemaTokens, totalTokens),
    monthlyCosts,
    topTokenHogs: ranking
      .sort((a, b) => b.tokens - a.tokens)
      .map((row) => ({ ...row, sharePct: percent(row.tokens, totalTokens) })),
    findings,
  };
}
