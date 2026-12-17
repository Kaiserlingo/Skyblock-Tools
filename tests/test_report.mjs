// Trockenlauf des täglichen Discord-Reports (tools/build_report.mjs) mit erfundenen Daten, ohne Netz:
//   node tests/test_report.mjs
import {execFileSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let out;
try{
  out = execFileSync(process.execPath, ['--import', join(ROOT, 'tests', 'pipeline', 'mockreport.mjs'), join(ROOT, 'tools', 'build_report.mjs'), '--dry'],
    {env: {...process.env, DISCORD_WEBHOOK: ''}, stdio: 'pipe', timeout: 60e3}).toString();
}catch(e){ console.log(String(e.stdout || ''), String(e.stderr || '')); console.log('Report abgebrochen'); process.exit(1); }
const msgs = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1));
const embeds = msgs.flatMap(m => m.embeds), last = msgs.at(-1);
const f = Object.fromEntries(embeds[0].fields.map(x => [x.name, x.value]));
let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) ok++; else { bad++; console.log('FEHLER', name); } };
check('Markt-Embed ohne Einleitungssatz', embeds[0].title.includes('Markt-Report') && !embeds[0].description);
check('Abschnitte Marktlage', ['📊 Marktlage', '🚀 Gewinner 24 h', '📉 Verlierer 24 h', '🏛️ Mayor'].every(k => k in f));
check('kein Golden Dragon', !JSON.stringify(msgs).includes('Golden Dragon'));
check('drei Strategien', ['Sicher', 'Ausgewogen', 'Riskant'].every(l => embeds.some(e => e.title.includes('Strategie ' + l))));
check('Unterpunkte', embeds.every(e => e.fields.every(x => x.value.startsWith('- '))));
check('Discord-Grenzen', msgs.every(m => m.embeds.length <= 10 && JSON.stringify(m.embeds).length < 6000) && embeds.every(e => e.fields.every(x => x.value.length <= 1024)));
const btn = last.components && last.components[0].components;
check('drei Link-Buttons', btn && btn.length === 3 && btn.every(b => b.style === 5 && b.url.length <= 512));
// Buttons müssen die Website mit der Strategie öffnen (Teilen-Format aus js/core/shell.js)
const dec = u => JSON.parse(Buffer.from(u.split('~')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
check('Button-Links setzen die Strategie', btn && ['safe', 'balanced', 'risky'].every((k, i) => btn[i].url.includes('#bazaar/flips~') && dec(btn[i].url).preset === k && dec(btn[i].url).budget > 0));
check('Mayor aus market.json', f['🏛️ Mayor'].includes('Marina'));
check('nichts geschickt', out.includes('nichts geschickt'));
console.log(`bestanden: ${ok}, Fehler: ${bad}`);
process.exit(bad ? 1 : 0);
