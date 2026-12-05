// Strudel in Node: evaluate REPL-style code and return its Pattern.
// Modules load lazily inside quiet(): they log a banner and a "not in browser" warning.
let core, transpiler, scopeReady;

const quiet = async (fn) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try { return await fn(); } finally { console.log = log; console.warn = warn; }
};

const ready = () => (scopeReady ??= quiet(async () => {
  core = await import('@strudel/core');
  const mini = await import('@strudel/mini');
  const tonal = await import('@strudel/tonal');
  ({ transpiler } = await import('@strudel/transpiler'));
  await core.evalScope(core, mini, tonal);
}));

/** Evaluate Strudel REPL code (double quotes = mini-notation) and return its Pattern. */
export async function evaluate(code) {
  await ready();
  const { pattern } = await quiet(() => core.evaluate(code, transpiler));
  if (!pattern || typeof pattern.queryArc !== 'function') {
    throw new Error('The code did not end in a pattern. The last expression is what plays.');
  }
  return pattern;
}
