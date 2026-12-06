#!/usr/bin/env node
// Advent of Strudel CLI: status | start N | read N | check N P [file] | listen N P | link N P
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../lib/node.mjs';
import { events, compare, describe, strudelLink, playbackCode } from '../lib/check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pad = (n) => String(n).padStart(2, '0');
const dayDir = (n) => path.join(ROOT, 'days', `day${pad(n)}`);
const myDir = (n) => path.join(ROOT, 'my', `day${pad(n)}`);
const PROGRESS = path.join(ROOT, 'my', 'progress.json');

const loadProgress = () => (fs.existsSync(PROGRESS) ? JSON.parse(fs.readFileSync(PROGRESS, 'utf8')) : {});
const saveProgress = (p) => {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2) + '\n');
};
const stars = (p, n) => p[pad(n)]?.length ?? 0;

// The 50th star lights by itself once the other 49 are in (as in Advent of Code).
const FINAL_DAY = 25;
const OTHER_STARS = 49;
const hasFinal = (p) => (p[pad(FINAL_DAY)] ?? []).includes('2');
const otherStars = (p) => Object.values(p).reduce((t, s) => t + s.length, 0) - (hasFinal(p) ? 1 : 0);
function grantFinalStar(p) {
  if (hasFinal(p) || otherStars(p) < OTHER_STARS) return false;
  const k = pad(FINAL_DAY);
  p[k] = [...new Set([...(p[k] ?? []), '2'])].sort();
  return true;
}

function loadDay(n) {
  const dir = dayDir(n);
  if (!fs.existsSync(path.join(dir, 'day.json'))) die(`Day ${n} isn't written yet. Run "npm run aos" to see the calendar.`);
  const day = JSON.parse(fs.readFileSync(path.join(dir, 'day.json'), 'utf8'));
  const targetsFile = path.join(dir, 'targets.json');
  day.targets = fs.existsSync(targetsFile) ? JSON.parse(fs.readFileSync(targetsFile, 'utf8')) : {};
  return { dir, day };
}

function die(msg) { console.error(msg); process.exit(1); }

const [cmd = 'status', a, b, c] = process.argv.slice(2);
const n = Number(a);
const part = String(b ?? '1');

switch (cmd) {
  case 'status': {
    const p = loadProgress();
    let total = 0;
    console.log('\n  🥨  Advent of Strudel\n');
    for (let row = 0; row < 5; row++) {
      let line = '  ';
      for (let col = 0; col < 5; col++) {
        const d = row * 5 + col + 1;
        const written = fs.existsSync(path.join(dayDir(d), 'day.json'));
        const s = stars(p, d);
        total += s;
        const mark = s === 2 ? '★★' : s === 1 ? '★☆' : written ? '☆☆' : '··';
        line += `${pad(d)} ${mark}   `;
      }
      console.log(line);
    }
    console.log(`\n  ${total} / 50 stars.  ☆ = open, · = not written yet.\n  Next: npm run aos -- start <day>\n`);
    break;
  }

  case 'start': {
    const { dir, day } = loadDay(n);
    const mine = myDir(n);
    fs.mkdirSync(mine, { recursive: true });
    for (const P of Object.keys(day.parts)) {
      const dest = path.join(mine, `part${P}.strudel`);
      if (!fs.existsSync(dest)) fs.copyFileSync(path.join(dir, `part${P}.strudel`), dest);
    }
    console.log(`Day ${n}: ${day.title}\n`);
    console.log(`  Puzzle:   days/day${pad(n)}/README.md   (or: npm run aos -- read ${n})`);
    console.log(`  Your code: my/day${pad(n)}/part1.strudel`);
    console.log(`  Hear the target: npm run aos -- listen ${n} 1`);
    console.log(`  Check:    npm run aos -- check ${n} 1`);
    break;
  }

  case 'read': {
    const { dir } = loadDay(n);
    console.log(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'));
    const p2 = path.join(dir, 'part2.md');
    if (fs.existsSync(p2)) {
      if (stars(loadProgress(), n) >= 1) console.log(fs.readFileSync(p2, 'utf8'));
      else console.log('--- Part Two unlocks when you earn the first star. ---');
    }
    const epilogue = path.join(dir, 'epilogue.md');
    if (fs.existsSync(epilogue)) {
      const p = loadProgress();
      if (hasFinal(p)) console.log(fs.readFileSync(epilogue, 'utf8'));
      else console.log(`--- The fiftieth star can't be earned here. It lights by itself when the other ${OTHER_STARS} are in. You have ${otherStars(p)}. ---`);
    }
    break;
  }

  case 'listen': {
    const { day } = loadDay(n);
    const target = day.targets[part];
    if (!target) die(`No target for day ${n} part ${part}. Run "npm run build" first.`);
    if (part === '2' && stars(loadProgress(), n) < 1) die('Earn the first star before peeking at Part Two.');
    console.log(`Open this in your browser and press play (ctrl+enter):\n\n${strudelLink(playbackCode(target.events, target.cycles, day.parts[part].playback))}\n`);
    break;
  }

  case 'link': {
    const file = c ?? path.join(myDir(n), `part${part}.strudel`);
    console.log(strudelLink(fs.readFileSync(file, 'utf8')));
    break;
  }

  case 'check': {
    const { day } = loadDay(n);
    const spec = day.parts[part];
    const target = day.targets[part];
    if (!spec || !target) die(`No Part ${part} for day ${n}.`);
    if (part === '2' && stars(loadProgress(), n) < 1) die('Earn the first star before checking Part Two.');
    const file = c ?? path.join(myDir(n), `part${part}.strudel`);
    if (!fs.existsSync(file)) die(`No file at ${path.relative(ROOT, file)}. Run "npm run aos -- start ${n}" first.`);
    const code = fs.readFileSync(file, 'utf8');

    let actual;
    try {
      actual = events(await evaluate(code), { cycles: target.cycles, keys: spec.keys });
    } catch (err) {
      die(`Your code didn't run: ${err.message}`);
    }
    const { ok, missing, extra } = compare(target.events, actual);
    if (ok) {
      const p = loadProgress();
      const k = pad(n);
      p[k] = [...new Set([...(p[k] ?? []), part])].sort();
      const fifty = grantFinalStar(p);
      saveProgress(p);
      console.log(`\n  ★  That's the right sound! Day ${n}, Part ${part} complete.\n`);
      if (fifty) console.log(`  ★  That was the 49th. The fiftieth star has lit by itself: npm run aos -- read ${FINAL_DAY}\n`);
      if (part === '1' && day.parts['2']) console.log(`  Part Two is unlocked: npm run aos -- read ${n}\n`);
      console.log(`  Share it: ${strudelLink(code)}\n`);
      break;
    }
    console.log(`\n  ✗  Not quite. Checked ${target.cycles} cycle(s) of ${spec.keys.join(', ')}.\n`);
    console.log(`  Your pattern made ${actual.length} event(s); the target has ${target.events.length}.`);
    const show = (label, list) => {
      if (!list.length) return;
      console.log(`\n  ${label} (${list.length}):`);
      for (const e of list.slice(0, 8)) console.log(`    ${describe(e)}`);
      if (list.length > 8) console.log(`    … and ${list.length - 8} more`);
    };
    show('Missing from yours', missing);
    show('Extra in yours', extra);
    console.log(`\n  Times are in cycles: 1/4 → 1/2 means the second quarter of the first cycle.`);
    console.log(`  Hear the target: npm run aos -- listen ${n} ${part}\n`);
    process.exitCode = 1;
    break;
  }

  default:
    die('Commands: status | start N | read N | check N P [file] | listen N P | link N P [file]');
}
