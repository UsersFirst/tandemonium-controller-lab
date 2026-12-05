// Build days/dayNN/targets.json from the reference solutions in reference/dayNN/.
// With --test: also prove each target is sound (reference passes, starter fails,
// alternate solutions pass, spoiler-free playback reproduces the target exactly).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../lib/node.mjs';
import { events, compare, playbackCode } from '../lib/check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testing = process.argv.includes('--test');
let failures = 0;
const fail = (msg) => { failures++; console.log(`  ✗ ${msg}`); };

const days = fs.readdirSync(path.join(ROOT, 'days')).filter((d) => /^day\d\d$/.test(d)).sort();
for (const d of days) {
  const dir = path.join(ROOT, 'days', d);
  const day = JSON.parse(fs.readFileSync(path.join(dir, 'day.json'), 'utf8'));
  const targets = {};
  for (const [P, spec] of Object.entries(day.parts)) {
    const refFile = path.join(ROOT, 'reference', d, `part${P}.strudel`);
    const cycles = spec.cycles ?? 4;
    const query = async (file) => events(await evaluate(fs.readFileSync(file, 'utf8')), { cycles, keys: spec.keys });
    const evts = await query(refFile);
    if (!evts.length) fail(`${d} part ${P}: reference makes no events`);
    targets[P] = { cycles, events: evts };

    if (!testing) continue;
    const label = `${d} part ${P}`;
    // Starter must not already pass.
    try {
      if (compare(evts, await query(path.join(dir, `part${P}.strudel`))).ok) fail(`${label}: starter already passes`);
    } catch { /* a starter that doesn't run is fine */ }
    // Every alternate solution must pass.
    const altDir = path.join(ROOT, 'reference', d);
    for (const f of fs.readdirSync(altDir).filter((f) => f.startsWith(`part${P}.alt`))) {
      if (!compare(evts, await query(path.join(altDir, f))).ok) fail(`${label}: alternate ${f} fails`);
    }
    // Playback must reproduce the target.
    const pb = events(await evaluate(playbackCode(evts, cycles, spec.playback)), { cycles, keys: spec.keys });
    if (!compare(evts, pb).ok) fail(`${label}: spoiler-free playback differs from target`);
    console.log(`  ✓ ${label}: ${evts.length} events over ${cycles} cycle(s)`);
  }
  fs.writeFileSync(path.join(dir, 'targets.json'), JSON.stringify(targets, null, 1) + '\n');
}
// The calendar the web page reads.
const index = days.map((d) => {
  const { title, concepts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'days', d, 'day.json'), 'utf8'));
  return { day: Number(d.slice(3)), title, concepts };
});
fs.writeFileSync(path.join(ROOT, 'days', 'index.json'), JSON.stringify(index, null, 1) + '\n');
if (!testing) console.log(`Built targets for ${days.length} day(s).`);
if (failures) { console.log(`\n${failures} failure(s).`); process.exit(1); }
