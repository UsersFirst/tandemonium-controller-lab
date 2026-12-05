// Advent of Strudel checker: turn a Strudel pattern into plain events and compare them
// with a target. No imports, so the same file runs in Node (bin/aos.mjs) and in the
// browser (web/app.js): it only calls methods on the Pattern it is given.

const NOTE_RE = /^([a-g])([#sb]*)(-?\d+)?$/i;
const PITCH = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** Note name to MIDI number, as Strudel reads it: c3 = 48, octave 3 by default. */
export function noteToMidi(name) {
  const m = NOTE_RE.exec(name.trim());
  if (!m) return NaN;
  const shift = [...m[2]].reduce((n, c) => n + (c === 'b' ? -1 : 1), 0);
  const octave = m[3] === undefined ? 3 : Number(m[3]);
  return (octave + 1) * 12 + PITCH[m[1].toLowerCase()] + shift;
}

/** Normalize one value field so equivalent spellings compare equal (c3 == C3 == 48). */
function normField(key, v) {
  if (key === 'note' && typeof v === 'string') {
    const m = noteToMidi(v);
    return Number.isFinite(m) ? m : v.toLowerCase();
  }
  if (key === 's' && typeof v === 'string') return v.toLowerCase();
  if (typeof v === 'number') return Math.round(v * 1e6) / 1e6;
  return v;
}

/** "3/8" or "1" to a number. */
export const time = (s) => { const [n, d = '1'] = s.split('/'); return Number(n) / Number(d); };

/**
 * Query `cycles` cycles and return plain events, sorted, keeping only `keys`.
 * Continuous signals (no whole) are skipped: targets are discrete events.
 */
export function events(pattern, { cycles = 4, keys } = {}) {
  const out = [];
  for (const hap of pattern.queryArc(0, cycles)) {
    if (!hap.whole || !hap.hasOnset()) continue;
    const raw = typeof hap.value === 'object' && hap.value !== null ? hap.value : { value: hap.value };
    const value = {};
    for (const k of keys ?? Object.keys(raw).sort()) {
      if (raw[k] !== undefined) value[k] = normField(k, raw[k]);
    }
    out.push({ begin: hap.whole.begin.toFraction(), end: hap.whole.end.toFraction(), value });
  }
  return out.sort((a, b) => time(a.begin) - time(b.begin) || time(a.end) - time(b.end)
    || JSON.stringify(a.value).localeCompare(JSON.stringify(b.value)));
}

const key = (e) => `${e.begin}|${e.end}|${JSON.stringify(e.value)}`;

/** Multiset diff of two event lists. */
export function compare(expected, actual) {
  const pool = new Map();
  for (const e of actual) pool.set(key(e), [...(pool.get(key(e)) ?? []), e]);
  const missing = [];
  for (const e of expected) {
    const bucket = pool.get(key(e));
    if (bucket?.length) bucket.pop(); else missing.push(e);
  }
  const extra = [...pool.values()].flat();
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

export const describe = (e) => {
  const v = Object.entries(e.value).map(([k, x]) => `${k}:${x}`).join(' ');
  return `${e.begin} → ${e.end}  ${v}`;
};

/** Base64 of the UTF-8 bytes, URI-encoded: the same encoding as Strudel's code2hash. */
export function strudelLink(code) {
  const bytes = new TextEncoder().encode(code);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `https://strudel.cc/#${encodeURIComponent(btoa(bin))}`;
}

// JS object literal with single-quoted strings: double quotes would become mini-notation.
const literal = (obj) => `{ ${Object.entries(obj)
  .map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v.replace(/'/g, "\\'")}'` : v}`)
  .join(', ')} }`;

/**
 * Spoiler-free playback of a target: every event is placed by hand with
 * compress(), so it sounds exactly like the answer without showing the idiom.
 */
export function playbackCode(evts, cycles, extra = {}) {
  const lines = evts.map((e) =>
    `  pure(${literal({ ...extra, ...e.value })}).compress(${time(e.begin) / cycles}, ${time(e.end) / cycles})`);
  return `// Target playback: the events, placed one by one. Not the intended solution!\nstack(\n${lines.join(',\n')}\n).slow(${cycles})\n`;
}
