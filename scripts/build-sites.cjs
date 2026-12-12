const {readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, cpSync} = require("node:fs");
// sorted YYYY-MM-DD dates -> [[first, last], ...] runs of consecutive days
function toRanges(dates) {
  const out = [];
  for (const d of dates) {
    const last = out[out.length - 1];
    if (last && Date.parse(d) - Date.parse(last[1]) === 864e5) last[1] = d; else out.push([d, d]);
  }
  return out;
}
// Data problems of one stored plant file: dates with no schedule / no actual, dates missing between the first
// and last date, and dates with fewer than 96 blocks. Simple CSV split is enough here (numbers only in these columns).
function plantIssues(txt, dates) {
  const lines = txt.split("\n").filter(Boolean), head = lines.shift().split(",").map(h => h.trim());
  const iS = head.findIndex(h => /^(gs station|schedule)\b/i.test(h)), iA = head.findIndex(h => /^actual/i.test(h));
  const per = new Map();
  for (const l of lines) {
    const c = l.split(","), d = c[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const o = per.get(d) || {n: 0, s: 0, a: 0};
    o.n++; if (iS >= 0 && (c[iS] || "").trim() !== "") o.s++; if (iA >= 0 && (c[iA] || "").trim() !== "") o.a++;
    per.set(d, o);
  }
  const noS = [], noA = [], part = [];
  for (const d of dates) { const o = per.get(d); if (!o) continue; if (iS >= 0 && o.s < o.n / 2) noS.push(d); if (iA >= 0 && o.a < o.n / 2) noA.push(d); if (o.n < 96) part.push(d); }
  const miss = [];
  if (dates.length) for (let t = Date.parse(dates[0]); t <= Date.parse(dates[dates.length - 1]); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); if (!per.has(d)) miss.push(d); }
  const since = dates.find(d => { const o = per.get(d); return o && (iS < 0 || o.s >= o.n / 2) && (iA < 0 || o.a >= o.n / 2); });
  const r = {};
  if (noS.length) r.nosched = {n: noS.length, ranges: toRanges(noS)};
  if (noA.length) r.noact = {n: noA.length, ranges: toRanges(noA)};
  if (miss.length) r.missing = {n: miss.length, ranges: toRanges(miss)};
  if (part.length) r.partial = {n: part.length, ranges: toRanges(part)};
  // since: first date with both schedule and actual (for a QCA: when it started operating as QCA)
  return {issues: Object.keys(r).length ? r : undefined, since};
}
// The ISTS pooling stations (lines, ICTs, evacuation capacity) as JSON, read from the map page, for the Ask bot
function poolingStations() {
  const t = require("node:fs").readFileSync(path.join(__dirname, "..", "data", "ists-pooling-stations.html"), "utf8");
  const i = t.indexOf('[{"name":"'); if (i < 0) return [];
  let d = 0, str = false, esc = false, j = i;
  for (; j < t.length; j++) { const c = t[j];
    if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true; else if (c === "[" || c === "{") d++; else if (c === "]" || c === "}") { d--; if (!d) break; } }
  return JSON.parse(t.slice(i, j + 1)).map(({x, y, ...k}) => k);
}
// India RE CTU-connected capacity (the capacity map's data) as JSON for the Ask bot
function csvRows(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.length > 1);
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] || ""])));
}
function reCapacity() {
  const f = n => csvRows(require("node:fs").readFileSync(path.join(__dirname, "..", "data", n), "utf8"));
  return {units: f("india_capacity.csv"), plants: f("india_plants.csv"), regions: f("india_regions.csv")};
}
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = name => readFileSync(path.join(root, name), "utf8");
const html = read("index.html");
const weather = read("weather.js");

function between(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error("Missing source section: " + start);
  return source.slice(from, to);
}

const sites = [
  {id:"forecast", title:"Weather & Forecasting", tabs:[1,2,3,14], url:"https://re-grid-forecast.onrender.com"},
  {id:"maps", title:"Grid Map & RE Location", tabs:[7,8], url:"https://re-grid-maps.onrender.com"},
  {id:"bess", title:"BESS operations", tabs:[], url:"https://re-grid-bess-operations.onrender.com"},
  {id:"dsm", title:"DSM & Data Processing", tabs:[5,4,12,11,10,9,6,13], url:"https://re-grid-dsm.onrender.com",
   groups:[{name:"DSM calculation", detail:"Your own data, before RPC publishes", tabs:[5,4]},
           {name:"DSM analysis on published data", detail:"NRPC, WRPC & SRPC data already loaded", tabs:[12,11,10,9,6]},
           {name:"STU DSM calculation", detail:"State-grid plants: UP, Rajasthan & Gujarat rules", tabs:[13]}]},
];
// main address of the sign-in portal, which serves every site under /dsm/, /forecast/, /maps/ and /bess/
const PORTAL = "https://re-grid-dsm.in";
const introductions = {
  forecast: "Check 15-minute weather forecasts or refine generation estimates with your plant data.",
  maps: "Find transmission pooling stations and explore India's renewable energy plants.",
  dsm: "Calculate DSM on your own data before RPC publishes, analyse published NRPC, WRPC and SRPC data that is already loaded, or calculate DSM for state-grid (STU) plants.",
};
const tools = {
  1: ["Weather data", "Compare solar and wind forecasts"],
  2: ["Solar forecast correction", "Estimate and adjust solar generation"],
  3: ["Wind forecast correction", "Estimate and adjust wind generation"],
  4: ["Standalone BESS & block calculator", "Upload a BESS DSM file or check one block"],
  5: ["QCA DSM engine", "Upload your schedule, actual or RPC file; see DSM and RCA"],
  6: ["Published data library", "Stored NR, WR & SR plants (view and download)"],
  7: ["ISTS pooling stations", "Explore grid connection points"],
  8: ["India renewable plants", "Browse solar and wind plants by region"],
  9: ["QCA comparison", "Compare DSM cost and scheduling of QCAs"],
  10: ["Plant comparison", "Compare plants and DSM methods, TRAS down"],
  11: ["Plant analysis & RCA", "Pick a published plant and see why it paid DSM"],
  12: ["My plants", "Your saved plants: analyse all of them at once"],
  13: ["STU DSM calculation", "State-grid plants: UP, Rajasthan and Gujarat DSM rules"],
  14: ["Solar ideal generation", "Ideal generation from irradiation, budget PR and curtailment"],
};
// tabs shown only to the Admin (signed in with the administrator account)
const ADMIN_TABS = [14];
const workflow = between(html, '<div id="steps"', '<div id="p1">');
const forecast = between(html, '<div id="p1">', '<div id="p7"');
const maps = between(html, '<div id="p7"', '<div id="p4"');
const dsm = between(html, '<div id="p4"', '\n</div>\n<div id="tipbox"');
const shared = between(html, '// ===== Shared helpers:', '// ===== Weather data -> forecast tabs');
const sharedDsm = shared.slice(0, shared.indexOf("function diffChart"));
const chartAndExcel = between(html, '<script src="vendor/chart', '<style>');
const chart = chartAndExcel.slice(0, chartAndExcel.indexOf('<script src="vendor/xlsx'));
const head = between(html, '<style>', '<link rel="stylesheet" href="task-home.css">');
const prelude = between(html, 'const dl=', '["1","2","3","4","5","6","7","8","9","10","11","12"].forEach');
const baseWeather = between(weather, '// name, Open-Meteo', 'let results=') +
  between(weather, 'async function geocode', 'function llOK');
const dsmTime = between(html, 'const hhmm=', '\n\nfunction sample');
const inline = code => '<script>\n' + code + '\n</script>\n';
const escape = text => text.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);

function siteUrl(site) {
  const configured = process.env["RE_GRID_" + site.id.toUpperCase() + "_URL"];
  if (configured === "/" + site.id + "/") return configured;
  const url = new URL(configured || site.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid site URL: " + url);
  return escape(url.href);
}

function shellHeader(nav) {
  return `<header class="site-header"><div class="site-header-inner">
    <strong class="site-brand">RE Grid Insight</strong>
    <nav class="site-nav" aria-label="RE Grid Insight sites">${nav}</nav>
  </div></header>`;
}

for (const site of sites) {
  const out = path.join(root, "dist", site.id);
  rmSync(out, {recursive:true, force:true});
  mkdirSync(out, {recursive:true});
  const nav = sites.map(other => other === site
    ? '<strong aria-current="page">' + escape(other.title) + '</strong>'
    : '<a href="' + siteUrl(other) + '">' + escape(other.title) + '</a>').join("") +
    (process.env.RE_GRID_DSM_URL === "/dsm/" ? '<a href="/">My sites</a>' : '<a href="' + PORTAL + '/">Sign in</a>');
  // caution note on every page, with the Terms of Use & Disclaimer and the Privacy Notice (served by the sign-in portal)
  const legal = process.env.RE_GRID_DSM_URL === "/dsm/" ? "" : PORTAL;
  const caution = `<footer class="site-caution" role="note"><b>Caution:</b> data and results here are fetched online or read from published files and calculated by software, and can be incomplete or wrong. Check them yourself with the official sources before relying on them; RE Grid Insight is not responsible for decisions based on them. <a href="${legal}/terms" target="_blank" rel="noopener">Terms of Use &amp; Disclaimer</a> · <a href="${legal}/privacy" target="_blank" rel="noopener">Privacy Notice</a></footer>`;
  // portal copies only: tell the portal every 2 minutes that this signed-in user is active (Admin dashboard "online now")
  const seen = process.env.RE_GRID_DSM_URL === "/dsm/" ? inline(`(function(){let off=false;const ping=()=>{if(off||document.hidden)return;
fetch("/seen",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({site:${JSON.stringify(site.id)}})})
.then(r=>{if(r.status===401||r.status===404)off=true}).catch(()=>{})};ping();setInterval(ping,120000);document.addEventListener("visibilitychange",ping)})();`) : "";
  if (site.id === "bess") {
    const bessPage = read("bess-operations.html")
      .replace("</head>", '<link rel="stylesheet" href="site-ui.css"></head>')
      .replace("<body>", '<body><div class="grid-site">' + shellHeader(nav) + '</div>');

    copyFileSync(path.join(root, "site-ui.css"), path.join(out, "site-ui.css"));
    // insert before the LAST </body>: the page's scripts also contain "</body>" inside report templates
    const end = bessPage.lastIndexOf("</body>");
    writeFileSync(path.join(out, "index.html"), bessPage.slice(0, end) + '<div class="grid-site">' + caution + '</div>' + seen + bessPage.slice(end));
    mkdirSync(path.join(out, "vendor"), {recursive:true});
    for (const asset of ["vendor/chart.umd.min.js","vendor/xlsx.full.min.js","vendor/jspdf.umd.min.js","vendor/jspdf.plugin.autotable.min.js"])
      copyFileSync(path.join(root, asset), path.join(out, asset));
    console.log("Built dist/bess");
    continue;
  }
  const groups = site.groups || null;
  const tabCode = inline(`
const siteTabs = ${JSON.stringify(site.tabs)};
const siteGroups = ${JSON.stringify(groups)};
for (const id of siteTabs) {
  document.getElementById("t" + id).addEventListener("click", () => {
    for (const other of siteTabs) {
      document.getElementById("p" + other).classList.toggle("hide", other !== id);
      const tab = document.getElementById("t" + other);
      tab.classList.toggle("on", other === id);
      tab.setAttribute("aria-pressed", String(other === id));
    }
    if (siteGroups) showGroup(siteGroups.findIndex(gr => gr.tabs.includes(id)));
  });
}
// two main sections; each shows only its own tools
function showGroup(gi) {
  if (!siteGroups || gi < 0) return;
  document.querySelectorAll(".site-groups button").forEach((b, i) => { b.classList.toggle("on", i === gi); b.setAttribute("aria-pressed", String(i === gi)); });
  for (const id of siteTabs) document.getElementById("t" + id).classList.toggle("group-off", !siteGroups[gi].tabs.includes(id));
}
document.querySelectorAll(".site-groups button").forEach((b, i) => b.addEventListener("click", () => {
  const tabs = siteGroups[i].tabs, current = tabs.find(id => document.getElementById("t" + id).classList.contains("on"));
  document.getElementById("t" + (current || tabs[0])).click();
}));
`);
  let panels, scripts, libraries, assets;
  if (site.id === "forecast") {
    panels = forecast;
    libraries = chart;
    assets = ["vendor/chart.umd.min.js","vendor/xlsx.full.min.js","weather.js","mobile.html","task-home.css","solar-ideal.html"];
    scripts = '<script src="weather.js"></script>\n' + inline(prelude +
      between(html, '// ===== Forecast correction', '// ===== DSM calculator'));
  } else if (site.id === "maps") {
    panels = maps;
    libraries = "";
    assets = ["data/ists-pooling-stations.html"];
    scripts = between(html, '<script type="text/plain" id="re_d_plants">', '<script src="task-picker.js" defer>') +
      // the Ask bot (grid questions here: lines, ICTs, evacuation capacity of pooling stations)
      between(html, '<style id="kd-bot-css">', '<script id="kd-bot">') +
      between(html, '<script id="kd-bot">', '</script>') + '</script>\n';
  } else {
    panels = workflow + dsm;
    libraries = chartAndExcel;
    assets = ["standalone-bess-dsm.html","stu-dsm-calculator.html","vendor/chart.umd.min.js","vendor/xlsx.full.min.js","samples/nrpc-sample.xlsx","samples/wrpc-sample.zip","data/rpc-rules.json"];
    scripts = inline(baseWeather + prelude + dsmTime + "\n" + sharedDsm +
      between(html, '// ===== DSM calculator', '</script>\n<script>/* JSZip')) +
      between(html, '<script>/* JSZip', '<script type="text/plain" id="re_d_plants">');
  }
  const picker = ["dsm","forecast"].includes(site.id) ? '<script src="feature-picker.js" defer></script>' : "";
  if (picker) assets.push("feature-picker.js");
  for (const asset of ["site-ui.css", ...assets]) {
    const dest = path.join(out, asset);
    mkdirSync(path.dirname(dest), {recursive:true});
    copyFileSync(path.join(root, asset), dest);
  }
  if (site.id === "dsm" || site.id === "maps") {
    mkdirSync(path.join(out, "data"), {recursive: true});
    writeFileSync(path.join(out, "data", "pooling.json"), JSON.stringify(poolingStations()));
    writeFileSync(path.join(out, "data", "re_capacity.json"), JSON.stringify(reCapacity()));
  }
  // Stored NRPC / WRPC / SRPC history used by "Stored history" in the regional imports tab.
  if (site.id === "dsm") {
    cpSync(path.join(root, "data", "history"), path.join(out, "data", "history"), {recursive: true});
    // which dates each stored plant file has (for the Admin "Data uploaded" calendar)
    const zlib = require("node:zlib"), idx = JSON.parse(read("data/history/index.json")), cov = {updated: idx.updated || "", plants: []};
    for (const pl of idx.plants) {
      try {
        const txt = zlib.gunzipSync(readFileSync(path.join(root, "data", "history", pl.file))).toString("utf8");
        const dates = [...new Set(txt.split("\n").slice(1).map(l => l.slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
        cov.plants.push({region: pl.region, plant: pl.plant, ranges: toRanges(dates)});
        const pi = plantIssues(txt, dates); pl.issues = pi.issues; if (pi.since) pl.since = pi.since;
      } catch (e) { cov.plants.push({region: pl.region, plant: pl.plant, ranges: [], error: e.message}); }
    }
    writeFileSync(path.join(out, "data", "history", "coverage.json"), JSON.stringify(cov));
    // the app's copy of index.json also carries each plant's data problems (shown as a note when the plant is chosen)
    writeFileSync(path.join(out, "data", "history", "index.json"), JSON.stringify(idx));
  }
  if (site.id === "forecast") {
    const mobile = read("mobile.html")
      .replace('<script src="task-picker.js" defer></script>', picker)
      .replace('</head>', '<link rel="stylesheet" href="site-ui.css">\n</head>')
      .replace('<body data-mobile-lite>', '<body class="grid-site" data-site="forecast" data-mobile-lite>')
      .replace('<main id="task-workspace" class="wrap">', shellHeader(nav) + '<main id="task-workspace" class="wrap">')
      .replace('href="mobile.html"', 'href="index.html"')
      .replace('← All tools', '← All forecasting tools');
    writeFileSync(path.join(out, "mobile.html"), mobile);
  }
  const query = {weather:1,solar:2,wind:3,dsm:4,qca:5,imports:6,ists:7,plants:8,qcacmp:9,plantcmp:10,plantan:11,myplants:12,marketdata:10};
  const start = inline(`
const requestedTab = ${JSON.stringify(query)}[new URLSearchParams(location.search).get("task")];
document.getElementById("t" + (siteTabs.includes(requestedTab) ? requestedTab : siteTabs[0])).click();
`) + seen;
  const mobileLink = site.id === "forecast" ? '<a href="mobile.html">Mobile Lite</a>' : "";
  const siteTabsMarkup = site.tabs.map(id => {
    const [name, detail] = tools[id];
    return `<button type="button" id="t${id}" aria-controls="p${id}" aria-pressed="false"${ADMIN_TABS.includes(id) ? ' class="admin-only"' : ''}>
      <strong>${escape(name)}</strong><span>${escape(detail)}</span>
    </button>`;
  }).join("");
  writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(site.title)} · RE Grid Insight</title>
${libraries}${head}
<link rel="stylesheet" href="site-ui.css">
</head>
<body class="grid-site" data-site="${site.id}">
${shellHeader(nav)}
<main class="wrap">
<header class="site-hero">
  <h1>${escape(site.title)}</h1>
  <p>${escape(introductions[site.id])}</p>
  ${mobileLink}
</header>
${groups ? `<div class="site-groups" role="group" aria-label="Choose a section">${groups.map((gr, i) => `<button type="button" data-group="${i}" aria-pressed="false"><strong>${escape(gr.name)}</strong><span>${escape(gr.detail)}</span></button>`).join("")}</div>` : ""}
<div class="site-tools" role="group" aria-label="Choose a tool">${siteTabsMarkup}</div>
${panels}</main>
${caution}
<div id="tipbox"></div>
${tabCode}${scripts}${start}${picker}
</body></html>`);
  console.log("Built dist/" + site.id);
}

// ---------- Published copy: scramble (minify) the code that visitors' browsers receive ----------
// The readable source stays in the repository; only dist/ is minified. Data blocks (type="text/plain",
// JSON) and the vendor libraries are left as they are. A script that cannot be minified is kept as it is.
// Set NO_MINIFY=1 to build a readable copy for checking.
(async () => {
  if (process.env.NO_MINIFY === "1") return;
  const dist = path.join(root, "dist");
  const fs = require("node:fs"), vm = require("node:vm");
  const sb = {console}; sb.globalThis = sb; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "vendor", "terser.min.js"), "utf8"), sb);
  const T = sb.Terser, opts = {compress: {passes: 1}, mangle: true, format: {comments: false}};
  let ok = 0, kept = 0, saved = 0;
  const min = async (code, label) => {
    try { const r = await T.minify(code, opts); if (typeof r.code !== "string") throw new Error("no output"); ok++; return r.code; }
    catch (e) { kept++; console.warn(`Not minified (kept as it is): ${label}: ${e.message}`); return code; }
  };
  async function html(file) {
    const src = fs.readFileSync(file, "utf8");
    const parts = src.split(/(<script\b[^>]*>[\s\S]*?<\/script>)/i);
    for (let i = 0; i < parts.length; i++) {
      const s = parts[i];
      if (i % 2 === 0) { parts[i] = s.replace(/<!--(?!\[if)[\s\S]*?-->/g, ""); continue; }
      const m = s.match(/^(<script\b([^>]*)>)([\s\S]*?)(<\/script>)$/i);
      if (!m || /\bsrc\s*=/i.test(m[2]) || !m[3].trim()) continue;
      const type = (m[2].match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
      if (type && !/^(text\/javascript|module|application\/javascript)$/i.test(type)) continue;
      parts[i] = m[1] + await min(m[3], path.relative(dist, file) + " #" + ((i + 1) / 2)) + m[4];
    }
    const outText = parts.join("");
    saved += src.length - outText.length; fs.writeFileSync(file, outText);
  }
  const walk = d => fs.readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory()
    ? (["vendor", "data", "samples"].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  for (const f of walk(dist)) {
    if (/\.html$/i.test(f)) await html(f);
    else if (/\.js$/i.test(f) && !/\.min\.js$/i.test(f)) {
      const src = fs.readFileSync(f, "utf8"), o = await min(src, path.relative(dist, f));
      saved += src.length - o.length; fs.writeFileSync(f, o);
    }
  }
  console.log(`Minified ${ok} script(s)${kept ? `, ${kept} kept as they are` : ""}; ${Math.round(saved / 1024)} KB smaller.`);
})().catch(e => { console.warn("Minify step skipped: " + e.message); });
