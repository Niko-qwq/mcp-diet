export const models = [
  ["claude-sonnet", "Claude Sonnet 4", 3],
  ["claude-opus", "Claude Opus 4", 15],
  ["gpt-5", "GPT-5", 1.25],
  ["o3", "o3", 2],
  ["gemini-2.5-pro", "Gemini 2.5 Pro", 1.25],
];

export function settings(query, profiles) {
  const params = new URLSearchParams(query);
  const chosen = new Set(
    (params.get("servers") ?? "github,playwright,notion").split(","),
  );
  function number(name, fallback, max) {
    const value = params.get(name);
    return /^\d+$/.test(value)
      ? Math.min(max, Math.max(1, Number(value)))
      : fallback;
  }
  return {
    selected: profiles.filter((p) => chosen.has(p.slug)),
    model: models.find((m) => m[0] === params.get("model")) ?? models[0],
    turns: number("turns", 100, 10000),
    team: number("team", 1, 10000),
  };
}

export function estimate({ selected, model, turns, team }) {
  const sum = (key) => selected.reduce((n, p) => n + p[key], 0);
  const raw = sum("raw"),
    trim = sum("trim");
  const period = (days) =>
    [raw, trim, raw - trim].map((tokens) => {
      const count = tokens * days * turns * team;
      return { count, cost: (count * model[2]) / 1e6 };
    });
  return {
    raw,
    trim,
    pct: raw ? (100 * (raw - trim)) / raw : 0,
    month: period(30),
    year: period(365),
  };
}
