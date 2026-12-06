import type { AnalysisResult } from "../graph/types.js";

export interface ReportModule {
  path: string;
  in: number;
  out: number;
  deps: [string, number][];
}

export interface ReportSymbol {
  q: string;
  file: string;
  line: number;
  kind: string;
  cls: string;
  in: number;
  reach: number;
}

export function collectReportData(result: AnalysisResult): {
  stats: Record<string, number | null>;
  modules: ReportModule[];
  symbols: ReportSymbol[];
} {
  const modules: ReportModule[] = [];
  for (const [from, targets] of result.moduleDeps) {
    let out = 0;
    for (const count of targets.values()) out += count;
    const deps = [...targets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    modules.push({ path: from, in: 0, out, deps });
  }
  for (const [, targets] of result.moduleDeps) {
    for (const [to, count] of targets) {
      const mod = modules.find((m) => m.path === to);
      if (mod) mod.in += count;
    }
  }
  modules.sort((a, b) => b.in + b.out - (a.in + a.out));

  const symbols: ReportSymbol[] = [...result.ranked.values()]
    .filter((r) => r.classification !== "external")
    .map((r) => ({
      q: r.symbol.qualifiedName,
      file: r.symbol.file,
      line: r.symbol.startLine,
      kind: r.symbol.kind,
      cls: r.classification,
      in: r.directInbound,
      reach: r.entryPointReachCount,
    }))
    .sort((a, b) => b.in - a.in);

  const counts: Record<string, number> = {};
  for (const s of symbols) counts[s.cls] = (counts[s.cls] ?? 0) + 1;

  return {
    stats: {
      modules: new Set(symbols.map((s) => s.file)).size,
      symbols: symbols.length,
      callSites: result.edges.length,
      resolution: result.resolutionRate === null ? null : Math.round(result.resolutionRate * 1000) / 10,
      entryPoints: counts["entry-point"] ?? 0,
      loadBearing: counts["load-bearing"] ?? 0,
      deadCode: counts["dead-code-suspect"] ?? 0,
    },
    modules,
    symbols,
  };
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderReport(rootLabel: string, data: ReturnType<typeof collectReportData>): string {
  const payload = JSON.stringify(data);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cartographer — ${esc(rootLabel)}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #0d1117; color: #c9d1d9; font: 14px/1.5 -apple-system, "Segoe UI", sans-serif; }
  header { padding: 20px 28px; border-bottom: 1px solid #21262d; display: flex; align-items: baseline; gap: 14px; }
  header h1 { font-size: 18px; margin: 0; color: #58a6ff; }
  header .path { color: #8b949e; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cards { display: flex; flex-wrap: wrap; gap: 12px; padding: 18px 28px; }
  .card { background: #161b22; border: 1px solid #21262d; border-radius: 8px; padding: 12px 18px; min-width: 130px; }
  .card .num { font-size: 24px; font-weight: 700; color: #e6edf3; }
  .card .lbl { font-size: 11px; color: #8b949e; text-transform: uppercase; letter-spacing: 0.5px; }
  main { display: flex; flex-wrap: wrap; gap: 20px; padding: 0 28px 40px; }
  section { background: #161b22; border: 1px solid #21262d; border-radius: 8px; padding: 16px; }
  section h2 { font-size: 13px; margin: 0 0 12px; color: #8b949e; text-transform: uppercase; letter-spacing: 0.5px; }
  #map-section { flex: 1 1 640px; }
  #table-section { flex: 1 1 380px; }
  #search { width: 100%; background: #0d1117; border: 1px solid #30363d; color: #e6edf3; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; font: inherit; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; color: #8b949e; font-weight: 500; padding: 4px 8px; border-bottom: 1px solid #21262d; }
  td { padding: 4px 8px; border-bottom: 1px solid #21262d22; }
  td.mono, .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12px; }
  tr:hover td { background: #1c2129; }
  .badge { display: inline-block; border-radius: 10px; padding: 0 8px; font-size: 11px; }
  .b-entry-point { background: #1f6feb33; color: #58a6ff; }
  .b-load-bearing { background: #f0883e33; color: #f0883e; }
  .b-core { background: #23863633; color: #3fb950; }
  .b-peripheral { background: #30363d; color: #8b949e; }
  .b-dead-code-suspect { background: #f8514933; color: #f85149; }
  text { fill: #8b949e; font-size: 10px; }
  .dot { cursor: pointer; }
  .legend { display: flex; gap: 10px; margin-top: 8px; flex-wrap: wrap; }
  .legend span { font-size: 11px; color: #8b949e; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 4px; }
  #tooltip { position: fixed; pointer-events: none; background: #30363d; border: 1px solid #444c56; border-radius: 6px; padding: 6px 10px; font-size: 12px; display: none; z-index: 10; max-width: 480px; }
  .hint { color: #8b949e; font-size: 12px; margin-top: 6px; }
  footer { padding: 0 28px 24px; color: #484f58; font-size: 12px; }
</style>
</head>
<body>
<header><h1>Cartographer</h1><span class="path">${esc(rootLabel)}</span></header>
<div class="cards" id="cards"></div>
<main>
  <section id="map-section">
    <h2>Module map — fan-out (x) vs fan-in (y), bubble size = cross-file calls</h2>
    <svg id="map" width="100%" height="420" viewBox="0 0 800 420"></svg>
    <div class="legend">
      <span><i style="background:#58a6ff"></i>hub (high fan-in)</span>
      <span><i style="background:#f0883e"></i>orchestrator (high fan-out)</span>
      <span><i style="background:#3fb950"></i>balanced</span>
    </div>
    <div class="hint">Click a bubble to filter the symbol table. Hover for dependencies.</div>
  </section>
  <section id="table-section">
    <h2>Symbols</h2>
    <input id="search" placeholder="filter symbols (e.g. dispatch, dead)…">
    <div style="max-height: 560px; overflow-y: auto;">
      <table id="symtable"><thead><tr><th>symbol</th><th>class</th><th>in</th><th>ep</th></tr></thead><tbody></tbody></table>
    </div>
  </section>
</main>
<footer>Generated by carto report · static call graph · "dead-code suspects" are heuristics, not proof</footer>
<div id="tooltip"></div>
<script>
const DATA = ${payload};
const CLS_COLORS = { "entry-point": "#58a6ff", "load-bearing": "#f0883e", "core": "#3fb950", "peripheral": "#6e7681", "dead-code-suspect": "#f85149" };
const cards = document.getElementById("cards");
for (const [lbl, key] of [["modules", "modules"], ["symbols", "symbols"], ["call sites", "callSites"], ["resolution %", "resolution"], ["entry points", "entryPoints"], ["load-bearing", "loadBearing"], ["dead-code suspects", "deadCode"]]) {
  cards.insertAdjacentHTML("beforeend", '<div class="card"><div class="num">' + (DATA.stats[key] ?? "n/a") + '</div><div class="lbl">' + lbl + '</div></div>');
}

const svg = document.getElementById("map");
const tooltip = document.getElementById("tooltip");
const mods = DATA.modules.slice(0, 60);
const maxIn = Math.max(1, ...mods.map(m => m.in));
const maxOut = Math.max(1, ...mods.map(m => m.out));
const W = 800, H = 420, PAD = 40;
const px = v => PAD + (v / maxOut) * (W - PAD - 20);
const py = v => H - PAD - (v / maxIn) * (H - PAD - 30);

const axisX = document.createElementNS("http://www.w3.org/2000/svg", "line");
axisX.setAttribute("x1", PAD); axisX.setAttribute("y1", H - PAD); axisX.setAttribute("x2", W - 20); axisX.setAttribute("y2", H - PAD);
axisX.setAttribute("stroke", "#30363d"); svg.appendChild(axisX);
const axisY = document.createElementNS("http://www.w3.org/2000/svg", "line");
axisY.setAttribute("x1", PAD); axisY.setAttribute("y1", 20); axisY.setAttribute("x2", PAD); axisY.setAttribute("y2", H - PAD);
axisY.setAttribute("stroke", "#30363d"); svg.appendChild(axisY);

for (const m of mods) {
  const cx = px(m.out), cy = py(m.in);
  const r = 4 + Math.min(12, Math.sqrt(m.in + m.out) * 1.6);
  const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  c.setAttribute("cx", cx); c.setAttribute("cy", cy); c.setAttribute("r", r);
  c.setAttribute("fill", m.in >= m.out * 2 ? "#58a6ff" : m.out >= m.in * 2 ? "#f0883e" : "#3fb950");
  c.setAttribute("fill-opacity", "0.75");
  c.setAttribute("class", "dot");
  c.dataset.module = m.path;
  c.addEventListener("mousemove", (e) => {
    tooltip.style.display = "block";
    tooltip.style.left = (e.clientX + 14) + "px";
    tooltip.style.top = (e.clientY + 14) + "px";
    tooltip.innerHTML = "<b>" + m.path + "</b><br>fan-in: " + m.in + " · fan-out: " + m.out +
      (m.deps.length ? "<br>" + m.deps.slice(0, 4).map(d => d[0] + " (" + d[1] + ")").join(", ") : "");
  });
  c.addEventListener("mouseleave", () => { tooltip.style.display = "none"; });
  c.addEventListener("click", () => {
    const input = document.getElementById("search");
    input.value = "file:" + m.path;
    renderRows();
  });
  svg.appendChild(c);
  const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
  const short = m.path.split("/").pop();
  label.setAttribute("x", cx); label.setAttribute("y", cy - r - 4);
  label.setAttribute("text-anchor", "middle");
  label.textContent = short;
  svg.appendChild(label);
}

const tbody = document.querySelector("#symtable tbody");
const MAX_ROWS = 400;
function renderRows() {
  const raw = document.getElementById("search").value.toLowerCase();
  let filter = raw, fileFilter = null;
  if (raw.startsWith("file:")) fileFilter = raw.slice(5), filter = "";
  const rows = [];
  for (const s of DATA.symbols) {
    if (rows.length >= MAX_ROWS) break;
    if (fileFilter && s.file !== fileFilter) continue;
    if (filter && !(s.q.toLowerCase().includes(filter) || s.file.toLowerCase().includes(filter) || s.cls.includes(filter))) continue;
    rows.push(s);
  }
  tbody.innerHTML = rows.map(s =>
    "<tr><td class='mono'>" + s.q + "<br><span style='color:#6e7681'>" + s.file + ":" + s.line + "</span></td>" +
    "<td><span class='badge b-" + s.cls + "'>" + s.cls + "</span></td>" +
    "<td>" + s.in + "</td><td>" + (s.reach || "") + "</td></tr>"
  ).join("") || "<tr><td colspan=4>no matches</td></tr>";
}
document.getElementById("search").addEventListener("input", renderRows);
renderRows();
</script>
</body>
</html>`;
}
