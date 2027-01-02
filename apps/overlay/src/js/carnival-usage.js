/**
 * Gameplay analytics for the Tandem Carnival games: which game, for how long and on what kind
 * of device (housetandem.com/privacy). This is the JavaScript of the carnival games' src/platform/usage.ts; what is kept,
 * and why it can't say who you are, is in Tandemonium's worker/carnival.js.
 *
 * In the EU, the rest of the EEA, the UK and Switzerland the lobby asks first, and nothing is
 * sent before a yes. The answer is the one every House Tandem game shares: it belongs to the
 * account, and a guest's stays on this device and joins the account when they sign in. Elsewhere
 * the lobby has a switch. A browser that asks sites not to track (Global Privacy Control) is off.
 */
export const CONSENT_VERSION = "2026-11-22";
const KEY = "ht.consent";
const SEND_MS = 60_000;
const isAnswer = (v) => !!v && typeof v.id === "string" && ["accept", "decline"].includes(v.choice) && v.version === CONSENT_VERSION;
export function storedAnswer(storage = localStorage) {
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? "null");
    return isAnswer(v) ? v : undefined;
  }
  catch {
    return undefined;
  }
}
/** One visit's numbers. Time counts while the page is in view. */
export class Visit {
  id = crypto.randomUUID();
  games = 0;
  finished = 0;
  people = 0;
  playing = false;
  ms = 0;
  since = null;
  /** In view or not, now. */
  view(visible, now) {
    if (this.since !== null)
      this.ms += Math.max(0, now - this.since);
    this.since = visible ? now : null;
  }
  /** The game as it stands. True when one has just started or finished. */
  see(phase, people) {
    const was = this.playing;
    this.playing = phase === "playing";
    if (this.playing)
      this.people = Math.max(this.people, people);
    if (!was && this.playing)
      this.games++;
    if (was && phase === "over")
      this.finished++;
    return was !== this.playing;
  }
  body(now) {
    this.view(this.since !== null, now);
    return { id: this.id, seconds: Math.round(this.ms / 1000), games: this.games, finished: this.finished, people: this.people };
  }
}
const el = (tag, props, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props))
    e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
export function startUsage(o) {
  const visit = new Visit();
  const optedOut = navigator.globalPrivacyControl === true;
  const device = matchMedia("(pointer: coarse)").matches ? "phone" : "computer";
  let say = null;
  const post = (op, body, last = false) => {
    const answer = storedAnswer();
    return fetch(`${o.url}/${op}`, { method: "POST", headers: { "content-type": "text/plain" }, keepalive: last, body: JSON.stringify({ ...o.auth(), ...(answer && { answer }), ...body }) });
  };
  const send = (last = false) => {
    if (say === "on")
      post("visit", { game: o.game, place: o.place, device, ...visit.body(Date.now()) }, last).catch(() => { });
  };
  function answer(choice) {
    const a = { id: crypto.randomUUID(), choice, version: CONSENT_VERSION };
    try {
      localStorage.setItem(KEY, JSON.stringify(a));
    }
    catch {
      // private mode: asked again next time
    }
    say = choice === "accept" ? "on" : "off";
    post("answer", { answer: a }).then(() => send(), () => { });
    show();
  }
  function show() {
    const box = o.box;
    if (!box)
      return;
    box.hidden = say === null;
    box.classList.toggle("usage-ask", say === "ask");
    const button = (text, choice) => {
      const b = el("button", { type: "button", class: "chip-btn" }, text);
      b.addEventListener("click", () => answer(choice));
      return b;
    };
    if (say === "ask") {
      box.replaceChildren(el("p", {}, "May we record how this game is played? Which game, for how long and on what kind of device, to make it better. The game is the same if you say no."), el("div", {}, button("Yes, that's fine", "accept"), button("No, thanks", "decline")));
    }
    else if (say)
      box.replaceChildren(say === "on" ? "Gameplay analytics: on" : "Gameplay analytics: off", button(say === "on" ? "Turn off" : "Turn on", say === "on" ? "decline" : "accept"));
  }
  /** What may be recorded, as the account service sees it now. `fresh`: someone signed in or out. */
  async function start(fresh = false) {
    if (optedOut)
      return;
    try {
      const res = await post("status", {});
      if (!res.ok)
        return;
      const r = (await res.json());
      if ((fresh || say === null) && (r.say === "ask" || r.say === "on" || r.say === "off"))
        say = r.say;
    }
    catch {
      return; // not reachable: nothing is asked and nothing is sent
    }
    show();
    send();
  }
  visit.view(!document.hidden, Date.now());
  document.addEventListener("visibilitychange", () => {
    visit.view(!document.hidden, Date.now());
    if (document.hidden)
      send(true);
  });
  addEventListener("pagehide", () => send(true));
  setInterval(() => !document.hidden && send(), SEND_MS);
  void start();
  return {
    /** Call with every new state of the game. */
    see(phase, people) {
      if (visit.see(phase, people))
        send();
    },
    /** Someone signed in or out on this page: their account's answer counts now. */
    recheck: () => start(true),
  };
}
