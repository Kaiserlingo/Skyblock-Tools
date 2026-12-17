// Täglicher Markt-Report für Discord: rechnet mit genau dem Code der Website und schickt das Ergebnis an einen Webhook.
//   node tools/build_report.mjs              holt alle Daten, baut den Report und schickt ihn (Webhook in DISCORD_WEBHOOK)
//   node tools/build_report.mjs --dry        nur ausgeben, nichts schicken
// Quellen: Hypixel-Bazaar (live), Branch "data" (market.json, prices.json, bazaar_stats.json), data/recipes.json, SkyCofl (Golden-Dragon-Verlauf).
// Bazaar- und Craft-Flips entstehen mit js/bazaar/compute.js + crafts.js in der Strategie „Ausgewogen“ –
// dieselben Zahlen, die die Website mit Standard-Einstellungen zeigt.
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {get, HYPIXEL, COFL, DATA} from './lib/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://kaiserlingo.github.io/Skyblock-Tools/';
const DRY = process.argv.includes('--dry') || !process.env.DISCORD_WEBHOOK;
const DAY = 864e5;
const TOP = 5;

/* ---------- Website-Code laden (Browser-Skripte in einer Sandbox, ohne DOM) ---------- */
const doc = {documentElement: {dataset: {}}, querySelector: () => null};
const ctx = vm.createContext({console, Intl, Math, JSON, Date, Object, Array, Number, String, isFinite, Infinity, window: {}, document: doc, setTimeout, clearTimeout});
for (const f of ['js/core/config.js', 'js/core/format.js', 'js/bazaar/state.js', 'js/bazaar/items.js', 'js/bazaar/history.js', 'js/bazaar/compute.js', 'js/bazaar/crafts.js'])
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, {filename: f});
const W = (code, vars = {}) => { Object.assign(ctx, vars); return vm.runInContext(code, ctx); };

/* ---------- Daten holen ---------- */
console.log('Daten holen …');
const [bz, itemsApi, market, prices, stats] = await Promise.all([
  get(HYPIXEL + 'skyblock/bazaar', {success: true}),
  get(HYPIXEL + 'resources/skyblock/items', {success: true}),
  get(DATA + 'market.json'),
  get(DATA + 'prices.json').catch(e => (console.warn(e.message), null)),
  get(DATA + 'bazaar_stats.json').catch(e => (console.warn(e.message), null)),
]);
const recipes = JSON.parse(readFileSync(join(ROOT, 'data', 'recipes.json'), 'utf8'));

/* ---------- Flips wie auf der Website rechnen ---------- */
const names = {}, npc = {}, tiers = {};
for (const it of itemsApi.items || []){
  names[it.id] = String(it.name || '').replace(/§./g, '');
  if (it.npc_sell_price) npc[it.id] = it.npc_sell_price;
  if (it.tier) tiers[it.id] = it.tier;
}
W(`applyItems(__items); S.products = __bz.products; S.stats = __stats; RECIPES = __rec;
   Object.assign(S.set, PRESETS.balanced, {preset: 'balanced'});
   S.rows = []; S.byId = {};
   for (const id in S.products){ const r = compute(id, S.products[id]); S.rows.push(r); S.byId[id] = r; }
   for (const r of S.rows) assess(r);
   S.crafts = computeCrafts();`, {__items: {names, npc, tiers}, __bz: bz, __stats: stats, __rec: recipes});
const flips = W('filteredFlips(true)').sort((a, b) => b.pphTyp - a.pphTyp).slice(0, TOP);
const crafts = W('filteredCrafts(true)').sort((a, b) => b.pph - a.pph).slice(0, TOP);
const budget = W('S.set.budget');
const fmt = n => ctx.fmt(n), pct = n => ctx.pct(n), pretty = id => ctx.pretty(id);
const link = (id, label) => `[${label || pretty(id)}](${SITE}#markt/item/${encodeURIComponent(id)})`;

/* ---------- Marktlage aus market.json ---------- */
const spi = market.index.spi, L = spi.length - 1;
const chg = (v, d) => v[L] && v[L - d] ? (v[L] / v[L - d] - 1) * 100 : null;
const items = market.items;
const nm = id => pretty(id);   // Namen wie auf der Website (Hypixel-Namen, sonst aus der ID)
const movers = Object.entries(items).filter(([, o]) => o.liq && o.c1 != null).sort((a, b) => b[1].c1 - a[1].c1);
const up = movers.slice(0, 3), down = movers.slice(-3).reverse();
const secLabel = k => (market.sectors[k] && market.sectors[k].label) || k;
const secs = Object.entries(market.index.sec || {}).map(([k, v]) => [k, (v[L] && v[L - 7]) ? (v[L] / v[L - 7] - 1) * 100 : null]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);

/* ---------- Mayor ---------- */
const now = Date.now();
const term = (market.terms || []).find(t => t.start <= now && now < t.end);
const mayor = market.election && market.election.mayor;
const fx = mayor && market.mayorFx && market.mayorFx[mayor.name];
const daysLeft = term ? Math.max(0, (term.end - now) / DAY) : null;

/* ---------- Golden Dragon (Auction House) ---------- */
let gd = null;
const gp = prices && prices.items && prices.items.PET_GOLDEN_DRAGON;
if (gp && gp.b){
  gd = {b: gp.b, n: gp.n, name: gp.name, last: gp.s ? gp.s[0] : null, med: null};
  try{
    const h = await get(COFL + 'item/price/PET_GOLDEN_DRAGON/history/week', {tries: 3});
    const v = (Array.isArray(h) ? h : []).map(o => +o.avg).filter(x => x > 0).sort((a, b) => a - b);
    if (v.length) gd.med = v[Math.floor(v.length / 2)];
  }catch(e){ console.warn('Golden-Dragon-Verlauf: ' + e.message); }
}

/* ---------- Discord-Nachricht ---------- */
const date = new Intl.DateTimeFormat('de-AT', {timeZone: 'Europe/Vienna', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric'}).format(new Date());
const cut = (s, n = 1024) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const lines = a => a.length ? a.join('\n') : '–';
const fields = [];
fields.push({name: '💰 Top Bazaar-Flips', value: cut(lines(flips.map((r, i) =>
  `**${i + 1}. ${link(r.id, r.name)}** – ${fmt(r.pphTyp)}/h\n↳ Buy-Order ${fmt(r.buyAt)} → Sell-Offer ${fmt(r.sellAt)} · Marge ${pct(r.marginPct)}`)))});
fields.push({name: '🔨 Top Craft-Flips (nur Bazaar)', value: cut(lines(crafts.map((c, i) =>
  `**${i + 1}. ${link(c.id, c.name)}** – ${fmt(c.pph)}/h\n↳ Kosten ${fmt(c.cost)} → ${fmt(c.revenue)} · ${pct(c.marginPct)} · ${cut(c.ingredients, 80)}`)))});
fields.push({name: '📊 Markt (SkyBlock-Preisindex)', value: cut(
  `24 h: **${pct(chg(spi, 1))}** · 7 Tage: **${pct(chg(spi, 7))}**\n` +
  (secs.length ? `Stärkster Sektor (7 Tage): ${secLabel(secs[0][0])} ${pct(secs[0][1])}\nSchwächster: ${secLabel(secs.at(-1)[0])} ${pct(secs.at(-1)[1])}` : ''))});
fields.push({name: '🚀 Gewinner 24 h', value: cut(lines(up.map(([id, o]) => `${link(id, nm(id))} ${pct(o.c1 * 100)} (${fmt(o.p)})`))), inline: true});
fields.push({name: '📉 Verlierer 24 h', value: cut(lines(down.map(([id, o]) => `${link(id, nm(id))} ${pct(o.c1 * 100)} (${fmt(o.p)})`))), inline: true});
if (mayor){
  let v = `**${mayor.name}**${mayor.minister ? ` (Minister: ${mayor.minister})` : ''} – ${mayor.perks.join(', ')}`;
  if (daysLeft != null) v += `\nNoch ${W("NF1").format(daysLeft)} Tage im Amt`;
  if (fx && fx.top && fx.top.length) v += `\nSteigt unter ${mayor.name} meist stärker als der Markt: ` + fx.top.slice(0, 3).map(r => `${link(r[0], nm(r[0]))} (${pct(r[1] * 100)})`).join(', ');
  fields.push({name: '🏛️ Mayor', value: cut(v)});
}
if (gd){
  let v = `Lowest BIN: **${fmt(gd.b)}** (${gd.n} Angebote${gd.name ? ', günstigstes ' + gd.name : ''})`;
  if (gd.med) v += `\nØ Verkaufspreis der letzten 7 Tage: ${fmt(gd.med)} → jetzt ${pct((gd.b / gd.med - 1) * 100)}` + (gd.b < gd.med * 0.95 ? ' 🔥 **unter dem Wochenschnitt**' : '');
  if (gd.last) v += `\nLetzter Verkauf: ${fmt(gd.last)}`;
  fields.push({name: '🐉 Golden Dragon', value: cut(v)});
}
const payload = {
  username: 'SkyBlock Tools',
  embeds: [{
    title: `📈 Markt-Report · ${date}`,
    url: SITE,
    color: 0x2e9e6e,
    description: `Flips mit Strategie **Ausgewogen** und ${fmt(budget)} Coins Budget – wie auf der Website. Preise ändern sich laufend, vor dem Kaufen dort prüfen.`,
    fields,
    footer: {text: 'SkyBlock Tools · Daten: Hypixel, SkyCofl'},
    timestamp: new Date().toISOString(),
  }],
};

console.log(JSON.stringify(payload, null, 2));
if (flips.length + crafts.length === 0) console.warn('Keine Flips gefunden – Report wird trotzdem geschickt.');
if (DRY){
  console.log(process.env.DISCORD_WEBHOOK ? 'Trockenlauf: nichts geschickt.' : 'Kein Webhook (DISCORD_WEBHOOK) gesetzt: nichts geschickt.');
  if (!process.env.DISCORD_WEBHOOK && process.env.GITHUB_ACTIONS) console.log('::warning::Secret DISCORD_WEBHOOK fehlt – der Report wurde nur hier im Log ausgegeben.');
} else {
  const r = await fetch(process.env.DISCORD_WEBHOOK, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)});
  if (!r.ok){ console.error('Discord antwortet ' + r.status + ': ' + await r.text()); process.exit(1); }
  console.log('An Discord geschickt.');
}
