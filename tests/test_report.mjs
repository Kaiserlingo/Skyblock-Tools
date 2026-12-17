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
const p = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
const e = p.embeds[0], f = Object.fromEntries(e.fields.map(x => [x.name, x.value]));
let ok = 0, bad = 0;
const check = (name, cond) => { if (cond) ok++; else { bad++; console.log('FEHLER', name); } };
check('ein Embed mit Titel', p.embeds.length === 1 && e.title.includes('Markt-Report'));
check('Abschnitte', ['💰 Top Bazaar-Flips', '🔨 Top Craft-Flips (nur Bazaar)', '📊 Markt (SkyBlock-Preisindex)', '🏛️ Mayor', '🐉 Golden Dragon'].every(k => k in f));
check('Discord-Grenzen', e.fields.every(x => x.value.length <= 1024 && x.value.length > 0) && JSON.stringify(e).length < 6000);
check('Mayor aus market.json', f['🏛️ Mayor'].includes('Marina'));
check('Golden Dragon unter Wochenschnitt', f['🐉 Golden Dragon'].includes('600\u00a0M') && f['🐉 Golden Dragon'].includes('unter dem Wochenschnitt'));
check('nichts geschickt', out.includes('nichts geschickt'));
console.log(`bestanden: ${ok}, Fehler: ${bad}`);
process.exit(bad ? 1 : 0);
