import { settings, estimate } from "./tax.js";
const el = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("en-US");
const usd = (n) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n > 0 && n < 0.01 ? 5 : 2,
  });

async function copy(button, text) {
  const original = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    window.prompt("Copy this text", text);
  }
  setTimeout(() => (button.textContent = original), 1500);
}

for (const b of document.querySelectorAll("[data-copy]")) {
  b.onclick = () => copy(b, el(b.dataset.copy).textContent);
}
function start() {
  const choices = [...document.querySelectorAll(".choices input")];
  const profiles = choices.map((c) => ({
    slug: c.value,
    raw: Number(c.dataset.raw),
    trim: Number(c.dataset.trim),
  }));
  const initial = settings(location.search, profiles);
  choices.forEach(
    (c, i) => (c.checked = initial.selected.includes(profiles[i])),
  );
  const controls = ["model", "turns", "team"];
  el("model").value = initial.model[0];
  el("turns").value = initial.turns;
  el("team").value = initial.team;
  let counted = false;
  function interaction() {
    if (counted) return;
    counted = true;
    fetch("/api/calculator-use", {
      method: "POST",
      keepalive: true,
      referrerPolicy: "no-referrer",
    }).catch(() => {});
  }
  function render() {
    const params = new URLSearchParams();
    const servers = choices.filter((c) => c.checked).map((c) => c.value);
    params.set("servers", servers.join(","));
    for (const id of controls) params.set(id, el(id).value);
    const state = settings(params, profiles);
    const { raw, trim, pct, month, year } = estimate(state);
    for (const id of ["turns", "team"]) params.set(id, state[id]);
    history.replaceState(
      null,
      "",
      "?" + params.toString().replaceAll("%2C", ",") + location.hash,
    );
    el("selected").textContent = `${servers.length} / ${profiles.length}`;
    el("audit-link").href = servers.length
      ? "/?stack=" + servers.join(",") + "#analyzer"
      : "/#analyzer";
    const row = (label, values) =>
      `<tr><th scope="row">${label}</th>${values.map((v) => `<td>${usd(v.cost)}<small>${fmt(v.count)} tokens</small></td>`).join("")}</tr>`;
    el("mobile-total").textContent = `${usd(month[0].cost)} / mo · Save ${pct.toFixed(1)}% ↑`;
    el("results").innerHTML = `<div class="eyebrow">Monthly context tax</div>
   <strong class="total">${usd(month[0].cost)}</strong>
   <div class="saving">Est. savings ${usd(month[2].cost)} / month · ${pct.toFixed(1)}%</div>
   <p class="scale">Original <b>${fmt(raw)} tokens / turn</b></p><div class="track"><div style="width:${raw ? 100 : 0}%"></div></div>
   <p class="scale">Safe trim <b>${fmt(trim)} tokens / turn</b></p><div class="track"><div style="width:${raw ? (100 * trim) / raw : 0}%"></div></div>
   <table><thead><tr><th>USD</th><th>30 days</th><th>365 days</th></tr></thead>
   <tbody>${["Original", "Trimmed", "Saved"].map((name, i) => row(name, [month[i], year[i]])).join("")}</tbody></table>`;
  }
  for (const c of [...choices, ...controls.map(el)]) {
    c.oninput = () => {
      interaction();
      if (c.type === "number" && c.value !== "")
        c.value = Math.min(10000, Math.max(1, Math.floor(c.valueAsNumber)));
      render();
    };
    if (c.type === "number")
      c.onblur = () => {
        if (!c.value) {
          c.value = c.defaultValue;
          render();
        }
      };
  }
  for (const id of ["all", "none"])
    el(id).onclick = () => {
      interaction();
      choices.forEach((c) => (c.checked = id === "all"));
      render();
    };
  el("share").onclick = () => {
    interaction();
    copy(el("share"), location.href);
  };
  render();
}
if (el("results")) start();
