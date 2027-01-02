// What a finished Carnival Saber run reports (blade-runs.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunLog, readReport, reportFor } from '../src/js/blade-runs.js';

const play = (log, combos) => combos.forEach(([kind, combo]) => log.hit(kind, combo));

test('a training reports the players who finished it', () => {
  const log = new RunLog('training', 3000);
  log.team(3); log.team(2);
  play(log, [['orb', 1], ['crate', 2], ['crate', 3], ['orb', 1]]);
  const run = log.end({ now: 63_000, score: 40, hits: 4, misses: 1, perPlayer: [3, 1] });
  assert.deepEqual(run, { mode: 'training', seconds: 60, players: 2, score: 40, hits: 4, misses: 1, bestCombo: 3, crates: 2, least: 1 });
  assert.deepEqual(reportFor(run, 3, true), { ...run, mine: 3, phone: true });
});

test('Endless reports how long, and the most players there were', () => {
  const log = new RunLog('endless', 0);
  log.team(2); log.team(4); log.team(1);
  log.hit('orb', 1);
  const run = log.end({ now: 300_500, score: 10, hits: 1, misses: 0, perPlayer: [1] });
  assert.equal(run.seconds, 300);
  assert.equal(run.players, 4);
  assert.equal(run.least, 0);
});

test('nothing sliced, or stopped in the countdown: nothing to report', () => {
  assert.equal(new RunLog('endless', 5000).end({ now: 2000, score: 0, hits: 0, misses: 0, perPlayer: [0] }), null);
  assert.equal(new RunLog('training', 0).end({ now: 60_000, score: 0, hits: 0, misses: 9, perPlayer: [0] }), null);
});

test('the phone takes only a whole report', () => {
  const run = reportFor({ mode: 'training', seconds: 60, players: 1, score: 10, hits: 1, misses: 0, bestCombo: 1, crates: 0, least: 1 }, 1, true);
  assert.deepEqual(readReport({ type: 'run', ...run, extra: 'x' }), run);
  for (const bad of [null, { type: 'run' }, { ...run, hits: 1.5 }, { ...run, mine: '1' }, { ...run, mode: 'free' }, { ...run, score: -1 }]) assert.equal(readReport(bad), null);
});
