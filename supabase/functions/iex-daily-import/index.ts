// Daily IEX price import for RE-Grid-Insight.
// Downloads the IEX Market Snapshot page (15-minute blocks) for DAM, GDAM and RTM and saves the prices
// into the shared library (bucket "history", market/iex_dam.csv.gz, iex_gdam.csv.gz, iex_rtm.csv.gz),
// exactly like the Admin's manual upload: a date imported again replaces that date's prices.
// Called every day at 06:00 IST by pg_cron. Body (optional): {"dates":["YYYY-MM-DD"], "markets":["dam","gdam","rtm"]}
// Dates may go back to 1 April 2022 (62 per call). {"audit":true} lists stored days without 96 blocks.
// Without dates it imports yesterday (IST), plus any of the 3 days before it that are still missing.

const BASE = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PAGES: Record<string, string> = { dam: "day-ahead-market", gdam: "green-day-ahead-market", rtm: "real-time-market" };
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-IN,en;q=0.9" };

const isDay = (d: unknown) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
const addDay = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const todayIST = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const dmy = (d: string) => d.slice(8, 10) + "-" + d.slice(5, 7) + "-" + d.slice(0, 4);
const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function toRanges(dates: string[]) {
  const out: string[][] = [];
  for (const d of dates) { const l = out[out.length - 1]; if (l && Date.parse(d) - Date.parse(l[1]) === 864e5) l[1] = d; else out.push([d, d]); }
  return out;
}

// IEX page for one market and one delivery day -> [[date, block, price, volume]] (96 rows) or an error
async function fetchIex(market: string, day: string): Promise<string[][]> {
  const url = `https://www.iexindia.com/market-data/${PAGES[market]}/market-snapshot?interval=ONE_FOURTH_HOUR&dp=SELECT_RANGE&showGraph=false&toDate=${dmy(day)}&fromDate=${dmy(day)}`;
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`IEX answered ${r.status}`);
  const html = await r.text();
  const out = new Map<number, string[]>();
  let date = "";
  for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
    const cells = [...tr.split(/<\/tr>/i)[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]));
    if (!cells.length) continue;
    const dc = cells.find((c) => /^\d{2}-\d{2}-\d{4}$/.test(c));
    if (dc) date = dc.slice(6) + "-" + dc.slice(3, 5) + "-" + dc.slice(0, 2);
    const ti = cells.findIndex((c) => /^\d{2}:\d{2}\s*-\s*\d{2}:\d{2}$/.test(c));
    if (ti < 0 || date !== day) continue;
    const [hh, mm] = cells[ti].split(":").map((x) => parseInt(x));
    const block = hh * 4 + Math.round(mm / 15) + 1;
    // after the time block: Purchase Bid, Sell Bid, MCV, Final Scheduled Volume, MCP
    // (GDAM: Purchase Bid, then Sell Bid, MCV and Final Scheduled Volume each as Total/Hydro/Wind/Other RE/DRE, then MCP)
    const nums = cells.slice(ti + 1).map((c) => parseFloat(c.replace(/,/g, "")));
    if (nums.length < 5 || !nums.every(Number.isFinite)) continue;
    const price = nums[nums.length - 1], mcv = nums.length >= 17 ? nums[6] : nums[2];
    if (block < 1 || block > 96 || price < 0 || price > 100000) continue;
    out.set(block, [day, String(block), String(+price.toFixed(2)), String(+mcv.toFixed(2))]);
  }
  if (out.size !== 96) throw new Error(out.size ? `only ${out.size} of 96 blocks found` : "no prices published for this date yet");
  return [...out.values()];
}

// ---- shared library (Supabase Storage, bucket "history") ----
async function getFile(name: string): Promise<Uint8Array | null> {
  const r = await fetch(`${BASE}/storage/v1/object/history/${name}`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
  if (r.status === 400 || r.status === 404) return null;
  if (!r.ok) throw new Error(`library read failed (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}
async function putFile(name: string, body: Uint8Array | string, type: string) {
  const r = await fetch(`${BASE}/storage/v1/object/history/${name}`, {
    method: "POST",
    headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": type, "x-upsert": "true", "Cache-Control": "max-age=60" },
    body,
  });
  if (!r.ok) throw new Error(`library write failed (${r.status}): ${await r.text()}`);
}
const gunzip = async (b: Uint8Array) => new TextDecoder().decode(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
const gzip = async (s: string) => new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
const cellOut = (v: string) => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;

async function save(market: string, newRows: string[][]) {
  const kind = "iex_" + market, file = `market/${kind}.csv.gz`;
  const old = await getFile(file);
  let list = old ? (await gunzip(old)).split(/\r?\n/).slice(1).filter((l) => l.trim()).map((l) => l.split(",")) : [];
  const days = new Set(newRows.map((r) => r[0]));
  list = list.filter((r) => !days.has(r[0])).concat(newRows);
  list.sort((x, y) => x[0].localeCompare(y[0]) || (+x[1]) - (+y[1]));
  const csv = [["date", "block", "price", "volume"], ...list].map((r) => r.map((v) => cellOut(String(v ?? ""))).join(",")).join("\n") + "\n";
  await putFile(file, await gzip(csv), "application/gzip");
  const dates = [...new Set(list.map((r) => r[0]))].sort();
  const info = { rows: list.length, days: dates.length, first: dates[0] || "", last: dates[dates.length - 1] || "", ranges: toRanges(dates), at: new Date().toISOString(), auto: true };
  const rawIdx = await getFile("market/index.json");
  const idx = rawIdx ? JSON.parse(new TextDecoder().decode(rawIdx)) : { kinds: {} };
  idx.kinds = idx.kinds || {}; idx.kinds[kind] = info; idx.updated = new Date().toISOString();
  await putFile("market/index.json", JSON.stringify(idx), "application/json");
  return info;
}

async function haveDates(market: string): Promise<Set<string>> {
  const raw = await getFile("market/index.json");
  const s = new Set<string>();
  if (!raw) return s;
  const k = JSON.parse(new TextDecoder().decode(raw))?.kinds?.["iex_" + market];
  for (const [a, b] of k?.ranges || []) for (let d = a; d <= b; d = addDay(d, 1)) s.add(d);
  return s;
}

Deno.serve(async (req) => {
  // only the scheduled job (or the Admin, with the same token) may run an import
  const t = req.headers.get("x-import-token") || "";
  const chk = t ? await fetch(`${BASE}/rest/v1/rpc/regrid_iex_token_ok`, { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: JSON.stringify({ t }) }) : null;
  if (!chk || !chk.ok || (await chk.json()) !== true) return new Response("Not allowed.", { status: 403 });
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* no body */ }
  const markets = (Array.isArray(body.markets) ? body.markets : ["dam", "gdam", "rtm"]).filter((m: string) => PAGES[m]);
  const today = todayIST(), yesterday = addDay(today, -1);
  // IEX publishes 15-minute blocks from 1 April 2022; at most 62 days per call
  const asked = Array.isArray(body.dates) ? body.dates.filter((d: string) => isDay(d) && d <= today && d >= "2022-04-01").slice(0, 62) : null;
  const report: Record<string, unknown> = {};
  // audit: list the stored days that do not have exactly 96 blocks
  if (body.audit) {
    for (const m of markets) {
      const old = await getFile(`market/iex_${m}.csv.gz`);
      const n = new Map<string, number>();
      if (old) for (const l of (await gunzip(old)).split(/\r?\n/).slice(1)) if (l.trim()) { const d = l.split(",")[0]; n.set(d, (n.get(d) || 0) + 1); }
      report[m] = { days: n.size, notNinetySix: [...n].filter(([, c]) => c !== 96).map(([d, c]) => d + ":" + c) };
    }
    return new Response(JSON.stringify(report), { headers: { "Content-Type": "application/json" } });
  }
  for (const m of markets) {
    let days: string[];
    if (asked) days = asked;
    else { const have = await haveDates(m); days = [addDay(yesterday, -3), addDay(yesterday, -2), addDay(yesterday, -1)].filter((d) => !have.has(d)).concat([yesterday]); }
    const rows: string[][] = [], res: Record<string, string> = {};
    // up to 6 downloads at a time
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, days.length) }, async () => {
      while (next < days.length) {
        const d = days[next++];
        try { rows.push(...await fetchIex(m, d)); res[d] = "ok"; } catch (e) { res[d] = "skipped: " + (e as Error).message; }
      }
    }));
    let saved: unknown = null;
    if (rows.length) { try { saved = await save(m, rows); } catch (e) { saved = "save failed: " + (e as Error).message; } }
    report[m] = { days: res, saved };
  }
  console.log(JSON.stringify(report));
  return new Response(JSON.stringify(report), { headers: { "Content-Type": "application/json" } });
});
