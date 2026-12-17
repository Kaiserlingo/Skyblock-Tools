// Erfundene Antworten für den Trockenlauf des Markt-Reports (tests/test_report.mjs): Bazaar aus tests/fixtures/market.json.
import {readFileSync} from 'node:fs';
const market = JSON.parse(readFileSync(new URL('../fixtures/market.json', import.meta.url), 'utf8'));
const products = {}, items = [];
for (const [id, o] of Object.entries(market.items)){
  if (!o.bp || !o.sp) continue;
  products[id] = {product_id: id, quick_status: {buyPrice: o.bp, sellPrice: o.sp, buyMovingWeek: o.bw, sellMovingWeek: o.sw},
    sell_summary: [{amount: 100, pricePerUnit: o.sp, orders: 3}], buy_summary: [{amount: 100, pricePerUnit: o.bp, orders: 3}]};
  items.push({id, name: o.n || id});
}
const R = {
  'skyblock/bazaar': {success: true, lastUpdated: Date.now(), products},
  'resources/skyblock/items': {success: true, items},
  '/data/market.json': market,
  '/data/prices.json': {items: {PET_GOLDEN_DRAGON: {b: 600e6, n: 40, name: '[Lvl 100] Golden Dragon', s: [700e6, Date.now(), 1]}}},
  '/data/bazaar_stats.json': {items: {}},
  'PET_GOLDEN_DRAGON/history/week': [{avg: 650e6}, {avg: 640e6}, {avg: 660e6}],
};
globalThis.fetch = async (url) => {
  const u = String(url); let body;
  for (const k in R) if (u.includes(k)) body = R[k];
  if (body === undefined) return {ok: false, status: 404, json: async () => null};
  return {ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body))};
};
