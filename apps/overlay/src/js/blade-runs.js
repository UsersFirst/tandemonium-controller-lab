// ============================================================
// BLADE-RUNS.JS — what a finished run reports
// ============================================================
//
// Carnival Saber has no server of its own. When a run ends, every signed-in player's page
// reports it to the House Tandem account service (Tandemonium's worker/carnival-saber.js),
// which checks it and answers with the achievements it earned. The screen tells each phone
// its player's numbers; the phone reports them with its own sign-in.

/** Counts one run. `at`: milliseconds, when the targets start to fly. */
export class RunLog {
  constructor(mode, at) { this.mode = mode; this.at = at; this.bestCombo = 0; this.crates = 0; this.people = 0; }
  hit(kind, combo) {
    this.bestCombo = Math.max(this.bestCombo, combo);
    if (kind === 'crate') this.crates++;
  }
  team(n) { this.people = Math.max(this.people, n); }

  /**
   * The run as it ended, or null for one with nothing in it.
   * @param {{ now: number, score: number, hits: number, misses: number, perPlayer: number[] }} o perPlayer: the hits of everyone playing at the end
   */
  end({ now, score, hits, misses, perPlayer }) {
    const seconds = Math.min(7200, Math.floor((now - this.at) / 1000));
    if (seconds < 1 || !hits) return null;
    const training = this.mode === 'training';
    // A training counts the players who finished it. Endless has no finish: the most there were.
    const players = Math.max(1, training ? perPlayer.length : this.people);
    return {
      mode: this.mode, seconds, players, score, hits, misses, bestCombo: this.bestCombo, crates: this.crates,
      least: training && perPlayer.length ? Math.min(...perPlayer) : 0,
    };
  }
}

/** One player's report. */
export const reportFor = (run, mine, phone) => ({ ...run, mine, least: Math.min(run.least, mine), phone });

const NUMBERS = ['seconds', 'players', 'score', 'hits', 'misses', 'bestCombo', 'crates', 'least', 'mine'];
/** On the phone: the report the screen sent, or null for something else. */
export function readReport(m) {
  if (!m || (m.mode !== 'training' && m.mode !== 'endless') || NUMBERS.some((k) => !Number.isInteger(m[k]) || m[k] < 0)) return null;
  return { mode: m.mode, ...Object.fromEntries(NUMBERS.map((k) => [k, m[k]])), phone: true };
}
