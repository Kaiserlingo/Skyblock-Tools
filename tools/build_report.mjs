// Täglicher Markt-Report für Discord: rechnet mit genau dem Code der Website und schickt das Ergebnis an einen Webhook.
//   node tools/build_report.mjs              holt alle Daten, baut den Report und schickt ihn (Webhook in DISCORD_WEBHOOK)
//   node tools/build_report.mjs --dry        nur ausgeben, nichts schicken
// Quellen: Hypixel-Bazaar (live), Branch "data" (market.json, bazaar_stats.json), data/recipes.json.
// Bazaar- und Craft-Flips entstehen mit js/bazaar/compute.js + crafts.js für jede Strategie (Sicher, Ausgewogen, Riskant) –
// dieselben Zahlen, die die Website mit Standard-Budget zeigt. Je Strategie ein Button, der den Flipper mit ihr öffnet.
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {get, HYPIXEL, DATA} from './lib/http.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://kaiserlingo.github.io/Skyblock-Tools/';
const DRY = process.argv.includes('--dry') || !process.env.DISCORD_WEBHOOK;
const DAY = 864e5;
const TOP = 3;   // Einträge je Liste

/* ---------- Website-Code laden (Browser-Skripte in einer Sandbox, ohne DOM) ---------- */
const doc = {documentElement: {dataset: {}}, querySelector: () => null};
const ctx = vm.createContext({console, Intl, Math, JSON, Date, Object, Array, Number, String, isFinite, Infinity, window: {}, document: doc, setTimeout, clearTimeout});
for (const f of ['js/core/config.js', 'js/core/format.js', 'js/bazaar/state.js', 'js/bazaar/items.js', 'js/bazaar/history.js', 'js/bazaar/compute.js', 'js/bazaar/crafts.js'])
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, {filename: f});
const W = (code, vars = {}) => { Object.assign(ctx, vars); return vm.runInContext(code, ctx); };

/* ---------- Daten holen ---------- */
console.log('Daten holen …');
const [bz, itemsApi, market, stats] = await Promise.all([
  get(HYPIXEL + 'skyblock/bazaar', {success: true}),
  get(HYPIXEL + 'resources/skyblock/items', {success: true}),
  get(DATA + 'market.json'),
  get(DATA + 'bazaar_stats.json').catch(e => (console.warn(e.message), null)),
]);
const recipes = JSON.parse(readFileSync(join(ROOT, 'data', 'recipes.json'), 'utf8'));

/* ---------- Flips wie auf der Website rechnen, je Strategie ---------- */
const names = {}, npc = {}, tiers = {};
for (const it of itemsApi.items || []){
  names[it.id] = String(it.name || '').replace(/§./g, '');
  if (it.npc_sell_price) npc[it.id] = it.npc_sell_price;
  if (it.tier) tiers[it.id] = it.tier;
}
W(`applyItems(__items); S.products = __bz.products; S.stats = __stats; RECIPES = __rec;`,
  {__items: {names, npc, tiers}, __bz: bz, __stats: stats, __rec: recipes});
const STRATS = [['safe', '🟢', 0x3ba55d], ['balanced', '🟡', 0xe0a526], ['risky', '🔴', 0xd9534f]];
const strategies = STRATS.map(([key, icon, color]) => {
  W(`S.set = Object.assign({}, DEFAULTS, PRESETS[__k], {preset: __k});
     S.rows = []; S.byId = {};
     for (const id in S.products){ const r = compute(id, S.products[id]); S.rows.push(r); S.byId[id] = r; }
     for (const r of S.rows) assess(r);
     S.crafts = computeCrafts();`, {__k: key});
  // Link, der den Flipper mit genau dieser Strategie öffnet (Teilen-Format der Website, js/core/shell.js)
  const o = W(`(() => { const o = {}; for (const k of ['preset', 'budget', ...PRESET_KEYS]) o[k] = S.set[k]; return o; })()`);
  const code = Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return {key, icon, color, label: W('PRESETS[__k].label'), desc: W('PRESETS[__k].desc'), url: SITE + '#bazaar/flips~' + code,
    flips: W('filteredFlips(true)').sort((a, b) => b.pphTyp - a.pphTyp).slice(0, TOP),
    crafts: W('filteredCrafts(true)').sort((a, b) => b.pph - a.pph).slice(0, TOP)};
});
const budget = W('DEFAULTS.budget');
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

/* ---------- Discord-Nachrichten ---------- */
const date = new Intl.DateTimeFormat('de-AT', {timeZone: 'Europe/Vienna', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric'}).format(new Date());
const cut = (s, n = 1024) => s.length > n ? s.slice(0, n - 1) + '…' : s;
const list = (a, none = '- nichts gefunden') => cut(a.length ? a.join('\n') : none);

const market_fields = [];
market_fields.push({name: '📊 Marktlage', value: list([
  `- Preisindex: 24 h **${pct(chg(spi, 1))}** · 7 Tage **${pct(chg(spi, 7))}**`,
  ...(secs.length ? [`- Stärkster Sektor (7 Tage): ${secLabel(secs[0][0])} **${pct(secs[0][1])}**`,
                     `- Schwächster Sektor (7 Tage): ${secLabel(secs.at(-1)[0])} **${pct(secs.at(-1)[1])}**`] : [])])});
market_fields.push({name: '🚀 Gewinner 24 h', value: list(up.map(([id, o]) => `- ${link(id, nm(id))}\n  - **${pct(o.c1 * 100)}** · ${fmt(o.p)}`)), inline: true});
market_fields.push({name: '📉 Verlierer 24 h', value: list(down.map(([id, o]) => `- ${link(id, nm(id))}\n  - **${pct(o.c1 * 100)}** · ${fmt(o.p)}`)), inline: true});
if (mayor){
  const v = [`- **${mayor.name}**${mayor.minister ? ` · Minister ${mayor.minister}` : ''}`];
  if (mayor.perks && mayor.perks.length) v.push(`- Perks: ${mayor.perks.join(', ')}`);
  if (daysLeft != null) v.push(`- Noch ${W('NF1').format(daysLeft)} Tage im Amt`);
  if (fx && fx.top && fx.top.length){
    v.push(`- Steigt unter ${mayor.name} meist stärker als der Markt:`);
    for (const r of fx.top.slice(0, 3)) v.push(`  - ${link(r[0], nm(r[0]))} **${pct(r[1] * 100)}**`);
  }
  market_fields.push({name: '🏛️ Mayor', value: list(v)});
}
const embeds = [{title: `📈 Markt-Report · ${date}`, url: SITE, color: 0x2e9e6e, fields: market_fields}];
for (const st of strategies){
  embeds.push({
    title: `${st.icon} Strategie ${st.label}`, url: st.url, color: st.color,
    fields: [
      {name: '💰 Bazaar-Flips', value: list(st.flips.map(r =>
        `- ${link(r.id, r.name)} · **${fmt(r.pphTyp)}/h**\n  - Buy-Order ${fmt(r.buyAt)} → Sell-Offer ${fmt(r.sellAt)}\n  - Marge ${pct(r.marginPct)}`))},
      {name: '🔨 Craft-Flips (nur Bazaar)', value: list(st.crafts.map(c =>
        `- ${link(c.id, c.name)} · **${fmt(c.pph)}/h**\n  - Kosten ${fmt(c.cost)} → Verkauf ${fmt(c.revenue)} (${pct(c.marginPct)})\n  - Zutaten: ${cut(c.ingredients, 70)}`))},
    ],
  });
}
embeds.at(-1).footer = {text: `Budget ${fmt(budget)} Coins · Daten: Hypixel, SkyCofl · SkyBlock Tools`};
embeds.at(-1).timestamp = new Date().toISOString();
const buttons = [{type: 1, components: strategies.map(st => ({type: 2, style: 5, label: `${st.label} öffnen`, emoji: {name: st.icon}, url: st.url}))}];

// Discord: höchstens 10 Embeds und 6000 Zeichen pro Nachricht – bei Bedarf auf mehrere Nachrichten verteilen
const size = e => (e.title || '').length + (e.footer ? e.footer.text.length : 0) + e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0);
const messages = [];
for (const e of embeds){
  const m = messages.at(-1);
  if (m && m.embeds.length < 10 && m.embeds.reduce((n, x) => n + size(x), 0) + size(e) <= 5800) m.embeds.push(e);
  else messages.push({username: 'SkyBlock Tools', embeds: [e]});
}
messages.at(-1).components = buttons;

console.log(JSON.stringify(messages, null, 2));
if (DRY){
  console.log(process.env.DISCORD_WEBHOOK ? 'Trockenlauf: nichts geschickt.' : 'Kein Webhook (DISCORD_WEBHOOK) gesetzt: nichts geschickt.');
  if (!process.env.DISCORD_WEBHOOK && process.env.GITHUB_ACTIONS) console.log('::warning::Secret DISCORD_WEBHOOK fehlt – der Report wurde nur hier im Log ausgegeben.');
} else {
  const hook = process.env.DISCORD_WEBHOOK.trim();
  const send = async m => {
    // Buttons brauchen ?with_components=true; lehnt Discord sie ab, kommt die Nachricht ohne Buttons
    let r = await fetch(hook + (m.components ? (hook.includes('?') ? '&' : '?') + 'with_components=true' : ''), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(m)});
    if (!r.ok && m.components){
      console.warn('Buttons abgelehnt (' + r.status + ': ' + await r.text() + ') – schicke ohne Buttons.');
      const {components, ...rest} = m;
      r = await fetch(hook, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(rest)});
    }
    if (!r.ok){ console.error('Discord antwortet ' + r.status + ': ' + await r.text()); process.exit(1); }
  };
  for (const m of messages){ await send(m); await new Promise(r => setTimeout(r, 1000)); }
  console.log(`An Discord geschickt (${messages.length} Nachricht${messages.length > 1 ? 'en' : ''}).`);
}
