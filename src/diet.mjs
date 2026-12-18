import {
  Failure,
  normalizeTools,
  invisible,
  percent,
  toolTokens,
} from "./analyzer.mjs";

function description(text, limit, aggressive) {
  let value = text.replace(/[ \t\r\n]+/g, " ").trim();
  if (aggressive) value = value.replace(invisible, "").trim();
  const core = value.replace(
    /^(?:this tool allows you to |use this tool when )/i,
    "",
  );
  if (core) value = core;
  if (aggressive && value.length > limit) {
    const sentence = value.match(/^.*?(?:[.!?](?=\s)|[。！？])/u)?.[0] ?? value;
    value =
      sentence.length <= limit
        ? sentence
        : sentence
            .slice(0, limit - 1)
            .replace(/[\ud800-\udbff]$/, "")
            .replace(/\s+\S{1,16}$/u, "")
            .trimEnd() + "…";
  }
  return value;
}
function cleanDescription(obj, limit, aggressive) {
  if (typeof obj.description !== "string") return;
  obj.description = description(obj.description, limit, aggressive);
  if (!obj.description) delete obj.description;
}
// Only recurse through schema keywords. Defaults, enums, and property maps
// may contain literal data named "description", "title", or "examples".
function trimSchema(schema, name, aggressive) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return;
  delete schema.$schema;
  delete schema.examples;
  if (name !== undefined && schema.title === name) delete schema.title;
  if (Array.isArray(schema.required) && !schema.required.length)
    delete schema.required;
  if (schema.properties && Object.keys(schema.properties).length === 0)
    delete schema.properties;
  cleanDescription(schema, 60, aggressive);
  for (const key of [
    "properties",
    "patternProperties",
    "$defs",
    "definitions",
    "dependentSchemas",
    "dependencies",
  ]) {
    for (const [field, child] of Object.entries(schema[key] ?? {}))
      trimSchema(child, field, aggressive);
  }
  for (const key of [
    "allOf",
    "oneOf",
    "anyOf",
    "prefixItems",
    "items",
    "additionalItems",
    "additionalProperties",
    "contains",
    "not",
    "if",
    "then",
    "else",
    "propertyNames",
    "unevaluatedItems",
    "unevaluatedProperties",
    "contentSchema",
  ]) {
    const child = schema[key];
    if (Array.isArray(child))
      child.forEach((v) => trimSchema(v, undefined, aggressive));
    else trimSchema(child, undefined, aggressive);
  }
}
export function diet(payload, mode = "safe") {
  if (!["safe", "aggressive"].includes(mode))
    throw new Failure(400, "Expected safe or aggressive mode");
  const aggressive = mode === "aggressive";
  const tools = normalizeTools(payload);
  const trimmedTools = structuredClone(tools);
  let beforeTokens = 0,
    afterTokens = 0;
  const perToolDiff = trimmedTools.map((tool, i) => {
    cleanDescription(tool, 120, aggressive);
    trimSchema(tool.inputSchema, undefined, aggressive);
    const before = toolTokens(tools[i]),
      after = toolTokens(tool);
    beforeTokens += before;
    afterTokens += after;
    return {
      name: tool.name,
      beforeTokens: before,
      afterTokens: after,
      tokensSaved: before - after,
      savingsPct: percent(before - after, before),
    };
  });
  return {
    mode,
    trimmedTools,
    beforeTokens,
    afterTokens,
    tokensSaved: beforeTokens - afterTokens,
    savingsPct: percent(beforeTokens - afterTokens, beforeTokens),
    perToolDiff,
    warnings: aggressive
      ? [
          "Descriptions may lose context. Review before use. Trimming does not neutralize prompt injection.",
        ]
      : [],
  };
}
